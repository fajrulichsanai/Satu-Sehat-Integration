import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { MetaAdsAd } from './entities/meta-ads-ad.entity';
import { MetaAdsConnectionStatus } from './entities/meta-ads-connection.entity';
import { MetaAdsConnectionService } from './meta-ads-connection.service';
import { MetaGraphClient } from './meta-graph.client';
import {
  AD_CATALOG_FIELDS,
  AD_LIVE_STATUSES,
  AD_OPTION_WINDOW_DAYS,
  AdCatalogRow,
  GraphAd,
  adCatalogRow,
  jakartaDate,
  sortAdOptions,
} from './meta-ads.utils';

const MAX_OPTIONS = 60;
const IDS_PER_CALL = 50;

export interface MetaAdOption {
  adId: string;
  adName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adsetName: string | null;
  effectiveStatus: string | null;
  thumbnailUrl: string | null;
  /** Tanggal terakhir iklan tampil (YYYY-MM-DD), null bila belum pernah. */
  lastDate: string | null;
  /** Chat dari iklan ini dalam 30 hari terakhir. */
  chats: number;
}

interface GraphAuth {
  access_token: string;
  appsecret_proof: string;
}

/**
 * Katalog iklan Meta per klinik: disinkron bersama insight, dipakai form
 * pasien untuk memilih "iklan yang dilihat pasien".
 */
@Injectable()
export class MetaAdsCatalogService {
  private readonly logger = new Logger(MetaAdsCatalogService.name);

  constructor(
    @InjectRepository(MetaAdsAd)
    private readonly repo: Repository<MetaAdsAd>,
    @InjectDataSource() private readonly ds: DataSource,
    private readonly graph: MetaGraphClient,
    private readonly connections: MetaAdsConnectionService,
  ) {}

  /**
   * Tarik nama, kampanye & gambar iklan dari Meta ke `meta_ads_ads`:
   * semua iklan yang belum diarsipkan, ditambah iklan arsip yang masih
   * tampil dalam AD_OPTION_WINDOW_DAYS hari terakhir.
   */
  async syncCatalog(
    clinicId: number,
    act: string,
    auth: GraphAuth,
    version: string,
  ): Promise<number> {
    const live = await this.graph.getAll<GraphAd>(
      `${act}/ads`,
      {
        ...auth,
        fields: AD_CATALOG_FIELDS,
        effective_status: JSON.stringify(AD_LIVE_STATUSES),
        limit: 200,
      },
      version,
    );
    const rows = new Map<string, AdCatalogRow>();
    for (const ad of live) {
      const r = adCatalogRow(ad);
      if (r) rows.set(r.adId, r);
    }

    const recent: { ad_id: string }[] = await this.ds.query(
      `SELECT DISTINCT ad_id FROM meta_ads_daily
        WHERE clinic_id = ? AND ad_account_id = ? AND date >= ?`,
      [clinicId, act, jakartaDate(-AD_OPTION_WINDOW_DAYS)],
    );
    const missing = recent
      .map((r) => String(r.ad_id))
      .filter((id) => /^\d{5,25}$/.test(id) && !rows.has(id));
    for (let i = 0; i < missing.length; i += IDS_PER_CALL) {
      const ids = missing.slice(i, i + IDS_PER_CALL);
      try {
        const byId = await this.graph.get<Record<string, GraphAd>>(
          '',
          { ...auth, ids: ids.join(','), fields: AD_CATALOG_FIELDS },
          version,
        );
        for (const ad of Object.values(byId ?? {})) {
          const r = adCatalogRow(ad);
          if (r) rows.set(r.adId, r);
        }
      } catch (e) {
        // Iklan terhapus bisa menggagalkan satu batch; nama tetap tersedia
        // dari cache insight, jadi cukup dicatat.
        this.logger.warn(
          `Katalog iklan klinik ${clinicId}: ${(e as Error).message}`,
        );
      }
    }

    const list = [...rows.values()].map((r) => ({
      ...r,
      clinicId,
      adAccountId: act,
    }));
    for (let i = 0; i < list.length; i += 200) {
      await this.repo.upsert(list.slice(i, i + 200), {
        conflictPaths: ['clinicId', 'adId'],
        skipUpdateIfNoValuesChanged: true,
      });
    }
    return list.length;
  }

  /**
   * Pilihan iklan untuk form pasien: iklan aktif + iklan yang tampil dalam
   * AD_OPTION_WINDOW_DAYS hari terakhir di akun iklan klinik saat ini.
   * `includeAdId` = iklan yang sudah tersimpan di data pasien (tetap
   * ditampilkan walau sudah lama tidak tampil).
   */
  async options(
    clinicId: number,
    includeAdId?: string,
  ): Promise<{ connected: boolean; options: MetaAdOption[] }> {
    const conn = await this.connections.findConnection(clinicId);
    const act = conn?.adAccountId ?? null;
    const include =
      includeAdId && /^\d{5,25}$/.test(includeAdId) ? includeAdId : null;
    const connected =
      !!act &&
      (conn?.status === MetaAdsConnectionStatus.ACTIVE ||
        conn?.status === MetaAdsConnectionStatus.EXPIRED);
    if (!act && !include) return { connected: false, options: [] };

    const since = jakartaDate(-AD_OPTION_WINDOW_DAYS);
    const chatsSince = jakartaDate(-29);
    const daily: any[] = act
      ? await this.ds.query(
          `SELECT ad_id, MAX(ad_name) ad_name, MAX(campaign_id) campaign_id,
                  MAX(campaign_name) campaign_name, MAX(adset_name) adset_name,
                  DATE_FORMAT(MAX(date),'%Y-%m-%d') last_date,
                  SUM(CASE WHEN date >= ? THEN chats ELSE 0 END) chats
             FROM meta_ads_daily
            WHERE clinic_id = ? AND ad_account_id = ? AND date >= ?
            GROUP BY ad_id`,
          [chatsSince, clinicId, act, since],
        )
      : [];
    const recentIds = daily.map((d) => String(d.ad_id));
    const where: string[] = [];
    const params: unknown[] = [clinicId];
    if (act) {
      where.push(
        `(ad_account_id = ? AND (effective_status = 'ACTIVE'${
          recentIds.length
            ? ` OR ad_id IN (${recentIds.map(() => '?').join(',')})`
            : ''
        }))`,
      );
      params.push(act, ...recentIds);
    }
    if (include) {
      where.push('ad_id = ?');
      params.push(include);
    }
    const catalog: any[] = await this.ds.query(
      `SELECT ad_id, ad_name, campaign_id, campaign_name, adset_name,
              effective_status, thumbnail_url
         FROM meta_ads_ads WHERE clinic_id = ? AND (${where.join(' OR ')})`,
      params,
    );

    const byId = new Map<string, MetaAdOption>();
    for (const c of catalog) {
      byId.set(String(c.ad_id), {
        adId: String(c.ad_id),
        adName: c.ad_name ?? null,
        campaignId: c.campaign_id ?? null,
        campaignName: c.campaign_name ?? null,
        adsetName: c.adset_name ?? null,
        effectiveStatus: c.effective_status ?? null,
        thumbnailUrl: c.thumbnail_url ?? null,
        lastDate: null,
        chats: 0,
      });
    }
    // Iklan yang ada di insight tapi belum masuk katalog tetap bisa dipilih.
    for (const d of daily) {
      const id = String(d.ad_id);
      const o = byId.get(id) ?? {
        adId: id,
        adName: d.ad_name ?? null,
        campaignId: d.campaign_id ?? null,
        campaignName: d.campaign_name ?? null,
        adsetName: d.adset_name ?? null,
        effectiveStatus: null,
        thumbnailUrl: null,
        lastDate: null,
        chats: 0,
      };
      o.lastDate = d.last_date ?? null;
      o.chats = Number(d.chats) || 0;
      byId.set(id, o);
    }

    const sorted = sortAdOptions([...byId.values()]);
    const options = sorted.slice(0, MAX_OPTIONS);
    if (include && !options.some((o) => o.adId === include)) {
      const kept = sorted.find((o) => o.adId === include);
      if (kept) options.push(kept);
    }
    return { connected, options };
  }
}
