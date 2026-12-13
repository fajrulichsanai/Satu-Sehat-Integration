import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { MetaAdsConnectionService } from './meta-ads-connection.service';
import { MetaGraphClient } from './meta-graph.client';
import { MetaAdsConnectionStatus } from './entities/meta-ads-connection.entity';
import {
  ageBucket,
  buildRecommendations,
  placementLabel,
} from './meta-ads.utils';

/** Sumber informasi yang dihitung sebagai "pasien dari iklan Meta". */
export const META_AD_SOURCES = ['iklan_meta'];

const n = (v: unknown) => Number(v ?? 0) || 0;
const div = (a: number, b: number) => (b ? a / b : null);
const DAY_MS = 86_400_000;

function nextDay(d: string): string {
  return new Date(Date.parse(`${d}T00:00:00Z`) + DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/**
 * Laporan "Meta Ads Optimized": menggabungkan biaya & chat iklan (cache
 * Meta) dengan pasien baru, kunjungan, dan omzet di ApexRecord. Hanya angka
 * agregat — tidak ada nama/NIK/HP pasien di respons.
 */
@Injectable()
export class MetaAdsReportService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly connections: MetaAdsConnectionService,
    private readonly graph: MetaGraphClient,
  ) {}

  async getReport(clinicId: number, dateFrom: string, dateTo: string) {
    if (dateFrom > dateTo) {
      throw new BadRequestException(
        'Tanggal mulai harus sebelum tanggal akhir',
      );
    }
    const days = (Date.parse(dateTo) - Date.parse(dateFrom)) / DAY_MS + 1;
    if (days > 400) throw new BadRequestException('Periode maksimal 400 hari');

    const from = `${dateFrom} 00:00:00`;
    const toExcl = `${nextDay(dateTo)} 00:00:00`;
    const q = <T = any>(sql: string, params: unknown[]) =>
      this.ds.query(sql, params) as Promise<T[]>;

    const connection = await this.connections.status(clinicId);

    // ── Iklan (cache Meta) ────────────────────────────────────────────────
    const [adTot] = await q(
      `SELECT COALESCE(SUM(spend),0) spend, COALESCE(SUM(impressions),0) impressions,
              COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(link_clicks),0) link_clicks,
              COALESCE(SUM(chats),0) chats, COALESCE(SUM(leads),0) leads
         FROM meta_ads_daily WHERE clinic_id = ? AND date BETWEEN ? AND ?`,
      [clinicId, dateFrom, dateTo],
    );
    const adDaily = await q(
      `SELECT DATE_FORMAT(date,'%Y-%m-%d') d, SUM(spend) spend, SUM(chats) chats,
              SUM(impressions) impressions, SUM(clicks) clicks
         FROM meta_ads_daily WHERE clinic_id = ? AND date BETWEEN ? AND ?
        GROUP BY d ORDER BY d`,
      [clinicId, dateFrom, dateTo],
    );
    const byAdRows = await q(
      `SELECT campaign_id, MAX(campaign_name) campaign_name, ad_id, MAX(ad_name) ad_name,
              SUM(spend) spend, SUM(impressions) impressions, SUM(clicks) clicks,
              SUM(link_clicks) link_clicks, SUM(chats) chats, SUM(leads) leads,
              MIN(date) first_date, MAX(date) last_date
         FROM meta_ads_daily WHERE clinic_id = ? AND date BETWEEN ? AND ?
        GROUP BY campaign_id, ad_id ORDER BY spend DESC`,
      [clinicId, dateFrom, dateTo],
    );
    const placeRows = await q(
      `SELECT platform, position, SUM(spend) spend, SUM(impressions) impressions,
              SUM(clicks) clicks, SUM(chats) chats
         FROM meta_ads_placement_daily WHERE clinic_id = ? AND date BETWEEN ? AND ?
        GROUP BY platform, position ORDER BY spend DESC`,
      [clinicId, dateFrom, dateTo],
    );

    // ── Pasien & kunjungan (ApexRecord) ──────────────────────────────────
    const sources = await q(
      `SELECT COALESCE(sumber_informasi,'(kosong)') sumber, COUNT(*) c
         FROM patients WHERE clinic_id = ? AND created_at >= ? AND created_at < ?
        GROUP BY sumber ORDER BY c DESC`,
      [clinicId, from, toExcl],
    );
    const ph = META_AD_SOURCES.map(() => '?').join(',');
    const adPatientsSql = `SELECT id FROM patients
       WHERE clinic_id = ? AND created_at >= ? AND created_at < ? AND sumber_informasi IN (${ph})`;
    const adParams = [clinicId, from, toExcl, ...META_AD_SOURCES];

    const [funnel] = await q(
      `SELECT COUNT(*) patients,
              SUM(CASE WHEN COALESCE(v.visits,0) >= 1 THEN 1 ELSE 0 END) visited,
              SUM(CASE WHEN COALESCE(v.visits,0) >= 2 THEN 1 ELSE 0 END) returning_,
              COALESCE(SUM(b.revenue),0) revenue, COALESCE(SUM(b.collected),0) collected
         FROM (${adPatientsSql}) p
         LEFT JOIN (SELECT patient_id, COUNT(*) visits FROM encounters
                     WHERE clinic_id = ? AND status <> 'cancelled' GROUP BY patient_id) v
                ON v.patient_id = p.id
         LEFT JOIN (SELECT patient_id, SUM(grand_total) revenue, SUM(paid_amount) collected
                      FROM billings WHERE clinic_id = ? AND status NOT IN ('cancelled','refunded')
                     GROUP BY patient_id) b
                ON b.patient_id = p.id`,
      [...adParams, clinicId, clinicId],
    );

    // Pasien iklan per iklan yang dipilih admin (NULL = "tidak ingat").
    const perAdRows = await q(
      `SELECT p.meta_ad_id ad_id, COUNT(*) patients,
              SUM(CASE WHEN COALESCE(v.visits,0) >= 1 THEN 1 ELSE 0 END) visited,
              COALESCE(SUM(b.revenue),0) revenue
         FROM patients p
         LEFT JOIN (SELECT patient_id, COUNT(*) visits FROM encounters
                     WHERE clinic_id = ? AND status <> 'cancelled' GROUP BY patient_id) v
                ON v.patient_id = p.id
         LEFT JOIN (SELECT patient_id, SUM(grand_total) revenue
                      FROM billings WHERE clinic_id = ? AND status NOT IN ('cancelled','refunded')
                     GROUP BY patient_id) b
                ON b.patient_id = p.id
        WHERE p.clinic_id = ? AND p.created_at >= ? AND p.created_at < ?
          AND p.sumber_informasi IN (${ph})
        GROUP BY p.meta_ad_id`,
      [clinicId, clinicId, ...adParams],
    );

    const patientsDaily = await q(
      `SELECT DATE_FORMAT(created_at,'%Y-%m-%d') d, COUNT(*) total,
              SUM(CASE WHEN sumber_informasi IN (${ph}) THEN 1 ELSE 0 END) from_ads
         FROM patients WHERE clinic_id = ? AND created_at >= ? AND created_at < ?
        GROUP BY d`,
      [...META_AD_SOURCES, clinicId, from, toExcl],
    );
    const visitsDaily = await q(
      `SELECT DATE_FORMAT(created_at,'%Y-%m-%d') d, COUNT(*) visits
         FROM encounters WHERE clinic_id = ? AND status <> 'cancelled'
          AND created_at >= ? AND created_at < ? GROUP BY d`,
      [clinicId, from, toExcl],
    );

    // Profil: pasien dari iklan; bila belum ada, semua pasien baru periode ini.
    const adCount = n(funnel?.patients);
    const profileWhere = adCount
      ? `id IN (${adPatientsSql})`
      : `clinic_id = ? AND created_at >= ? AND created_at < ?`;
    const profileParams = adCount ? adParams : [clinicId, from, toExcl];
    const profileRows = await q(
      `SELECT gender, TIMESTAMPDIFF(YEAR, birth_date, created_at) age,
              NULLIF(TRIM(kecamatan),'') kecamatan
         FROM patients WHERE ${profileWhere}`,
      profileParams,
    );

    const treatments = (adOnly: boolean) =>
      q(
        `SELECT bi.name, MAX(t.kategori) kategori, SUM(bi.quantity) qty, SUM(bi.subtotal) revenue
           FROM billing_items bi
           JOIN billings b ON b.id = bi.billing_id
           LEFT JOIN tarifs t ON t.id = bi.tarif_id
          WHERE b.clinic_id = ? AND b.status NOT IN ('cancelled','refunded')
            AND ${adOnly ? `b.patient_id IN (${adPatientsSql})` : 'b.created_at >= ? AND b.created_at < ?'}
          GROUP BY bi.name ORDER BY revenue DESC LIMIT 10`,
        adOnly ? [clinicId, ...adParams] : [clinicId, from, toExcl],
      );
    const [topAll, topAds] = await Promise.all([
      treatments(false),
      adCount ? treatments(true) : Promise.resolve([]),
    ]);

    // ── Jangkauan & frekuensi periode (langsung dari Meta, opsional) ───────
    let reach: number | null = null;
    let frequency: number | null = null;
    if (connection.connected && connection.adAccountId && n(adTot?.spend) > 0) {
      try {
        const app = this.connections.requireApp();
        const token = await this.connections.getToken(clinicId);
        const r = await this.graph.get<{ data: any[] }>(
          `${connection.adAccountId}/insights`,
          {
            fields: 'reach,frequency',
            time_range: JSON.stringify({ since: dateFrom, until: dateTo }),
            access_token: token,
            appsecret_proof: this.connections.proof(token, app),
          },
          app.version,
        );
        if (r.data?.[0]) {
          reach = n(r.data[0].reach);
          frequency = n(r.data[0].frequency);
        }
      } catch {
        /* tampilkan tanpa jangkauan */
      }
    }

    // ── Susun ─────────────────────────────────────────────────────────────
    const spend = n(adTot?.spend);
    const chats = n(adTot?.chats);
    const impressions = n(adTot?.impressions);
    const clicks = n(adTot?.clicks);
    const revenue = n(funnel?.revenue);

    const byDate = new Map<string, any>();
    const row = (d: string) => {
      if (!byDate.has(d)) {
        byDate.set(d, {
          date: d,
          spend: 0,
          chats: 0,
          visits: 0,
          newPatients: 0,
          adPatients: 0,
        });
      }
      return byDate.get(d);
    };
    for (let d = dateFrom; d <= dateTo; d = nextDay(d)) row(d);
    adDaily.forEach((r) =>
      Object.assign(row(r.d), { spend: n(r.spend), chats: n(r.chats) }),
    );
    patientsDaily.forEach((r) =>
      Object.assign(row(r.d), {
        newPatients: n(r.total),
        adPatients: n(r.from_ads),
      }),
    );
    visitsDaily.forEach((r) => (row(r.d).visits = n(r.visits)));

    const perAd = new Map<string, any>();
    let unattributedPatients = 0;
    for (const r of perAdRows) {
      if (r.ad_id == null || r.ad_id === '') {
        unattributedPatients += n(r.patients);
      } else {
        perAd.set(String(r.ad_id), r);
      }
    }
    // Pasien dari iklan yang tidak tampil di periode ini (mis. lihat iklan
    // bulan lalu, baru datang sekarang) tetap muncul, dengan biaya 0.
    const shownIds = new Set(byAdRows.map((r) => String(r.ad_id)));
    const extraIds = [...perAd.keys()].filter((id) => !shownIds.has(id));
    if (extraIds.length) {
      const iph = extraIds.map(() => '?').join(',');
      const names = await q(
        `SELECT ad_id, MAX(ad_name) ad_name, MAX(campaign_id) campaign_id,
                MAX(campaign_name) campaign_name
           FROM (SELECT ad_id, ad_name, campaign_id, campaign_name
                   FROM meta_ads_ads WHERE clinic_id = ? AND ad_id IN (${iph})
                 UNION ALL
                 SELECT ad_id, ad_name, campaign_id, campaign_name
                   FROM meta_ads_daily WHERE clinic_id = ? AND ad_id IN (${iph})) x
          GROUP BY ad_id`,
        [clinicId, ...extraIds, clinicId, ...extraIds],
      );
      const nameById = new Map(names.map((r) => [String(r.ad_id), r]));
      for (const id of extraIds) {
        const nm = nameById.get(id);
        byAdRows.push({
          campaign_id: nm?.campaign_id ?? null,
          campaign_name: nm?.campaign_name ?? null,
          ad_id: id,
          ad_name: nm?.ad_name ?? null,
          spend: 0,
          impressions: 0,
          clicks: 0,
          chats: 0,
          leads: 0,
          first_date: null,
          last_date: null,
        });
      }
    }

    const byAd = byAdRows.map((r) => {
      const p = perAd.get(String(r.ad_id));
      const patients = n(p?.patients);
      return {
        campaignId: r.campaign_id,
        campaignName: r.campaign_name,
        adId: r.ad_id,
        adName: r.ad_name,
        spend: n(r.spend),
        impressions: n(r.impressions),
        clicks: n(r.clicks),
        chats: n(r.chats),
        leads: n(r.leads),
        ctr: div(n(r.clicks) * 100, n(r.impressions)),
        costPerChat: div(n(r.spend), n(r.chats)),
        patients,
        visited: n(p?.visited),
        revenue: n(p?.revenue),
        costPerPatient: div(n(r.spend), patients),
        firstDate: r.first_date,
        lastDate: r.last_date,
      };
    });

    const byPlacement = placeRows
      .map((r) => ({
        platform: r.platform,
        position: r.position,
        label: placementLabel(r.platform, r.position),
        spend: n(r.spend),
        impressions: n(r.impressions),
        clicks: n(r.clicks),
        chats: n(r.chats),
        costPerChat: div(n(r.spend), n(r.chats)),
      }))
      .filter((p) => p.spend > 0 || p.chats > 0);

    const count = (key: (r: any) => string) => {
      const m = new Map<string, number>();
      profileRows.forEach((r) => m.set(key(r), (m.get(key(r)) ?? 0) + 1));
      return [...m.entries()]
        .map(([label, c]) => ({ label, count: c }))
        .sort((a, b) => b.count - a.count);
    };
    const genderLabel = (g: string | null) =>
      g === 'female' ? 'Perempuan' : g === 'male' ? 'Laki-laki' : 'Tidak diisi';
    const segments = count(
      (r) =>
        `${genderLabel(r.gender)} ${ageBucket(r.age == null ? null : n(r.age))}`,
    ).filter((s) => !s.label.includes('Tidak diisi'));

    const mapTreat = (rows: any[]) =>
      rows.map((r) => ({
        name: r.name,
        kategori: r.kategori,
        count: n(r.qty),
        revenue: n(r.revenue),
      }));

    const recommendations = buildRecommendations({
      connected: !!connection.connected || spend > 0,
      spend,
      chats,
      impressions,
      clicks,
      frequency,
      adPatients: adCount,
      placements: byPlacement.map((p) => ({
        label: p.label,
        spend: p.spend,
        chats: p.chats,
      })),
      ads: byAd.map((a) => ({
        name: a.adName ?? a.adId,
        spend: a.spend,
        chats: a.chats,
      })),
      topSegment: adCount ? (segments[0] ?? null) : null,
    });
    if (adCount >= 3 && unattributedPatients * 2 > adCount) {
      recommendations.push({
        severity: 'info',
        title: 'Catat iklan yang dilihat pasien',
        detail: `${unattributedPatients} dari ${adCount} pasien iklan belum dipilih iklannya. Saat daftar pasien dengan sumber "Iklan Meta", tunjukkan gambar iklan dan tanyakan yang mana — supaya biaya per pasien tiap iklan terlihat.`,
      });
    }
    if (connection.status === MetaAdsConnectionStatus.EXPIRED) {
      recommendations.unshift({
        severity: 'warning',
        title: 'Koneksi Meta Ads kedaluwarsa',
        detail: 'Buka Pengaturan → Integrasi dan klik "Hubungkan ulang".',
      });
    }

    return {
      period: { dateFrom, dateTo, days },
      connection,
      ads: {
        spend,
        impressions,
        reach,
        frequency,
        clicks,
        linkClicks: n(adTot?.link_clicks),
        chats,
        leads: n(adTot?.leads),
        ctr: div(clicks * 100, impressions),
        cpm: div(spend * 1000, impressions),
        costPerChat: div(spend, chats),
      },
      funnel: {
        spend,
        chats,
        adPatients: adCount,
        attributedPatients: adCount - unattributedPatients,
        unattributedPatients,
        visited: n(funnel?.visited),
        returning: n(funnel?.returning_),
        revenue,
        collected: n(funnel?.collected),
      },
      kpi: {
        costPerChat: div(spend, chats),
        costPerPatient: div(spend, adCount),
        chatToPatientRate: div(adCount * 100, chats),
        roas: div(revenue, spend),
        revenuePerPatient: div(revenue, adCount),
      },
      daily: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
      byAd,
      byPlacement,
      sources: sources.map((s) => ({ sumber: s.sumber, count: n(s.c) })),
      profile: {
        basis: adCount ? 'iklan' : 'semua_pasien_baru',
        total: profileRows.length,
        gender: count((r) => genderLabel(r.gender)),
        age: count((r) => ageBucket(r.age == null ? null : n(r.age))),
        kecamatan: count((r) => r.kecamatan ?? 'Tidak diisi').slice(0, 10),
        topSegments: segments.slice(0, 5),
      },
      topTreatments: { all: mapTreat(topAll), fromAds: mapTreat(topAds) },
      recommendations,
    };
  }
}
