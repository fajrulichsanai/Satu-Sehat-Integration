import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MetaAdsDaily } from './entities/meta-ads-daily.entity';
import { MetaAdsPlacementDaily } from './entities/meta-ads-placement-daily.entity';
import { MetaAdsConnectionService } from './meta-ads-connection.service';
import { MetaGraphClient } from './meta-graph.client';
import {
  CHAT_ACTION,
  actionValue,
  jakartaDate,
  leadValue,
} from './meta-ads.utils';
import { MetaAdsCatalogService } from './meta-ads-catalog.service';

export { jakartaDate };

export const MAX_SYNC_DAYS = 90;

/** Menarik insight harian dari Meta ke tabel cache ApexRecord. */
@Injectable()
export class MetaAdsSyncService {
  private readonly logger = new Logger(MetaAdsSyncService.name);
  private readonly running = new Set<number>();

  constructor(
    private readonly connections: MetaAdsConnectionService,
    private readonly graph: MetaGraphClient,
    private readonly catalog: MetaAdsCatalogService,
    @InjectRepository(MetaAdsDaily)
    private readonly dailyRepo: Repository<MetaAdsDaily>,
    @InjectRepository(MetaAdsPlacementDaily)
    private readonly placementRepo: Repository<MetaAdsPlacementDaily>,
  ) {}

  /** Tiap malam 02:30 WIB: 3 hari terakhir (Meta masih merevisi atribusi). */
  @Cron('30 2 * * *', { timeZone: 'Asia/Jakarta' })
  async nightly(): Promise<void> {
    if (!this.graph.appConfig()) return;
    const list = await this.connections.findActive();
    for (const c of list) {
      try {
        await this.syncClinic(c.clinicId, 3);
      } catch (e) {
        this.logger.warn(
          `Sinkron Meta Ads klinik ${c.clinicId} gagal: ${(e as Error).message}`,
        );
      }
    }
  }

  async syncClinic(clinicId: number, days = 3) {
    const n = Math.min(Math.max(Math.floor(days) || 1, 1), MAX_SYNC_DAYS);
    if (this.running.has(clinicId)) {
      throw new BadRequestException(
        'Sinkron sedang berjalan, tunggu sebentar.',
      );
    }
    const app = this.connections.requireApp();
    const conn = await this.connections.findConnection(clinicId);
    if (!conn?.adAccountId) {
      throw new BadRequestException('Pilih akun iklan Meta terlebih dahulu.');
    }
    this.running.add(clinicId);
    try {
      const token = await this.connections.getToken(clinicId);
      const since = jakartaDate(-(n - 1));
      const until = jakartaDate(0);
      const common = {
        time_increment: 1,
        time_range: JSON.stringify({ since, until }),
        limit: 500,
        access_token: token,
        appsecret_proof: this.connections.proof(token, app),
      };
      const act = conn.adAccountId;

      const adRows = await this.graph.getAll<any>(
        `${act}/insights`,
        {
          ...common,
          level: 'ad',
          fields:
            'campaign_id,campaign_name,adset_name,ad_id,ad_name,spend,impressions,reach,clicks,inline_link_clicks,actions',
        },
        app.version,
      );
      const daily = adRows.map((r) =>
        this.dailyRepo.create({
          clinicId,
          adAccountId: act,
          date: r.date_start,
          campaignId: r.campaign_id,
          campaignName: r.campaign_name ?? null,
          adsetName: r.adset_name ?? null,
          adId: r.ad_id,
          adName: r.ad_name ?? null,
          spend: Number(r.spend) || 0,
          impressions: Number(r.impressions) || 0,
          reach: Number(r.reach) || 0,
          clicks: Number(r.clicks) || 0,
          linkClicks: Number(r.inline_link_clicks) || 0,
          chats: actionValue(r.actions, CHAT_ACTION),
          leads: leadValue(r.actions),
          syncedAt: new Date(),
        }),
      );

      const placeRows = await this.graph.getAll<any>(
        `${act}/insights`,
        {
          ...common,
          level: 'account',
          breakdowns: 'publisher_platform,platform_position',
          fields: 'spend,impressions,clicks,actions',
        },
        app.version,
      );
      const placements = placeRows.map((r) =>
        this.placementRepo.create({
          clinicId,
          adAccountId: act,
          date: r.date_start,
          platform: r.publisher_platform ?? 'unknown',
          position: r.platform_position ?? 'unknown',
          spend: Number(r.spend) || 0,
          impressions: Number(r.impressions) || 0,
          clicks: Number(r.clicks) || 0,
          chats: actionValue(r.actions, CHAT_ACTION),
          syncedAt: new Date(),
        }),
      );

      // Ganti isi rentang tanggal ini (iklan yang sudah tidak tampil pun
      // terhapus dari cache), lalu tulis ulang dalam satu transaksi.
      await this.dailyRepo.manager.transaction(async (m) => {
        await m
          .createQueryBuilder()
          .delete()
          .from(MetaAdsDaily)
          .where('clinic_id = :clinicId AND date BETWEEN :since AND :until', {
            clinicId,
            since,
            until,
          })
          .execute();
        await m
          .createQueryBuilder()
          .delete()
          .from(MetaAdsPlacementDaily)
          .where('clinic_id = :clinicId AND date BETWEEN :since AND :until', {
            clinicId,
            since,
            until,
          })
          .execute();
        for (let i = 0; i < daily.length; i += 200) {
          await m.save(MetaAdsDaily, daily.slice(i, i + 200));
        }
        for (let i = 0; i < placements.length; i += 200) {
          await m.save(MetaAdsPlacementDaily, placements.slice(i, i + 200));
        }
      });

      // Katalog iklan (nama + gambar untuk form pasien). Gagal di sini tidak
      // membatalkan sinkron insight yang sudah tersimpan.
      let ads: number | null = null;
      try {
        ads = await this.catalog.syncCatalog(
          clinicId,
          act,
          { access_token: token, appsecret_proof: common.appsecret_proof },
          app.version,
        );
      } catch (e) {
        this.logger.warn(
          `Katalog iklan klinik ${clinicId} gagal: ${(e as Error).message}`,
        );
      }

      await this.connections.markSyncResult(clinicId, null);
      return {
        since,
        until,
        adRows: daily.length,
        placementRows: placements.length,
        ads,
      };
    } catch (e) {
      await this.connections.markSyncResult(clinicId, e);
      throw e instanceof BadRequestException
        ? e
        : new BadRequestException(
            `Sinkron Meta Ads gagal: ${(e as Error).message}`,
          );
    } finally {
      this.running.delete(clinicId);
    }
  }

  /** Backfill tanpa menahan request (dipakai setelah memilih akun iklan). */
  syncInBackground(clinicId: number, days = MAX_SYNC_DAYS): void {
    this.syncClinic(clinicId, days).catch((e) =>
      this.logger.warn(
        `Backfill Meta Ads klinik ${clinicId}: ${(e as Error).message}`,
      ),
    );
  }
}
