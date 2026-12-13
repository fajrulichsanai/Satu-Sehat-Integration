import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

/** Aksi Meta yang dihitung sebagai "chat WhatsApp/Messenger dimulai". */
export const CHAT_ACTION =
  'onsite_conversion.messaging_conversation_started_7d';
/** Aksi lead (form/WA flow) — Meta memakai beberapa nama. */
const LEAD_ACTIONS = ['onsite_conversion.lead_grouped', 'lead'];

type Action = { action_type: string; value: string };

export function actionValue(
  actions: Action[] | undefined,
  type: string,
): number {
  const a = actions?.find((x) => x.action_type === type);
  return a ? Math.round(Number(a.value) || 0) : 0;
}

export function leadValue(actions: Action[] | undefined): number {
  for (const t of LEAD_ACTIONS) {
    const v = actionValue(actions, t);
    if (v) return v;
  }
  return 0;
}

/** "act_123" ⇄ "123": simpan dengan prefix act_. */
export function normalizeAdAccountId(id: string): string {
  const raw = String(id).trim();
  return raw.startsWith('act_') ? raw : `act_${raw}`;
}

// ── OAuth state ──────────────────────────────────────────────────────────
// state = base64url(json).hmac — mengikat callback ke klinik & user yang
// memulai login, dan kedaluwarsa dalam 15 menit (mencegah CSRF/penukaran).

export interface OAuthState {
  clinicId: number;
  userId: number;
  exp: number;
  nonce: string;
}

const b64url = (buf: Buffer) => buf.toString('base64url');

export function signState(
  data: Omit<OAuthState, 'exp' | 'nonce'>,
  secret: string,
  ttlMs = 15 * 60 * 1000,
  now = Date.now(),
): string {
  const payload: OAuthState = {
    ...data,
    exp: now + ttlMs,
    nonce: b64url(randomBytes(9)),
  };
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  const sig = b64url(createHmac('sha256', secret).update(body).digest());
  return `${body}.${sig}`;
}

export function verifyState(
  state: string,
  secret: string,
  now = Date.now(),
): OAuthState | null {
  const [body, sig] = String(state || '').split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', secret).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof data?.exp !== 'number' || data.exp < now) return null;
    return data as OAuthState;
  } catch {
    return null;
  }
}

// ── Rekomendasi ──────────────────────────────────────────────────────────

export type RecSeverity = 'success' | 'info' | 'warning';
export interface Recommendation {
  severity: RecSeverity;
  title: string;
  detail: string;
}

export interface RecInput {
  connected: boolean;
  spend: number;
  chats: number;
  impressions: number;
  clicks: number;
  frequency: number | null;
  adPatients: number;
  placements: { label: string; spend: number; chats: number }[];
  ads: { name: string; spend: number; chats: number }[];
  topSegment: { label: string; count: number } | null;
}

const rp = (n: number) => 'Rp' + Math.round(n).toLocaleString('id-ID');

/**
 * Aturan sederhana & bisa dijelaskan (bukan AI) — tiap saran menyebut angka
 * yang mendasarinya agar owner bisa memeriksanya sendiri.
 */
export function buildRecommendations(i: RecInput): Recommendation[] {
  const out: Recommendation[] = [];
  if (!i.connected) {
    return [
      {
        severity: 'info',
        title: 'Hubungkan akun Meta Ads',
        detail:
          'Buka Pengaturan → Integrasi → Hubungkan Meta Ads agar biaya & chat iklan bisa dibandingkan dengan pasien yang datang.',
      },
    ];
  }
  if (i.spend <= 0) {
    return [
      {
        severity: 'info',
        title: 'Belum ada biaya iklan di periode ini',
        detail: 'Pilih periode lain atau klik "Sinkron sekarang".',
      },
    ];
  }

  const cpc = i.chats ? i.spend / i.chats : null;

  // Penempatan boros vs terbaik (min. 3 chat agar tidak menyimpulkan dari 1 data).
  const withCpc = i.placements
    .filter((p) => p.chats >= 3)
    .map((p) => ({ ...p, cpc: p.spend / p.chats }))
    .sort((a, b) => a.cpc - b.cpc);
  const best = withCpc[0];
  if (best) {
    for (const p of i.placements) {
      if (p.label === best.label || p.spend < i.spend * 0.15) continue;
      const pc = p.chats ? p.spend / p.chats : Infinity;
      if (pc >= best.cpc * 2) {
        out.push({
          severity: 'warning',
          title: `${p.label} boros dibanding ${best.label}`,
          detail: `${p.label}: ${p.chats ? rp(pc) + '/chat' : 'belum ada chat'} dari ${rp(p.spend)}. ${best.label}: ${rp(best.cpc)}/chat. Pertimbangkan memindahkan budget ke ${best.label}.`,
        });
      }
    }
  }

  // Iklan yang menghabiskan budget tanpa chat.
  if (cpc) {
    for (const a of i.ads) {
      if (a.chats === 0 && a.spend >= cpc * 2) {
        out.push({
          severity: 'warning',
          title: `Iklan "${a.name}" belum menghasilkan chat`,
          detail: `Sudah ${rp(a.spend)} (lebih dari 2× rata-rata biaya per chat ${rp(cpc)}). Ganti creative atau matikan.`,
        });
      }
    }
  }

  if (i.frequency != null && i.frequency >= 2.5) {
    out.push({
      severity: 'warning',
      title: 'Audiens mulai jenuh',
      detail: `Rata-rata orang sudah melihat iklan ${i.frequency.toFixed(1)}×. Siapkan creative baru atau perluas radius.`,
    });
  }

  if (i.impressions >= 2000) {
    const ctr = (i.clicks / i.impressions) * 100;
    if (ctr < 0.5) {
      out.push({
        severity: 'warning',
        title: 'Creative kurang menarik perhatian',
        detail: `CTR ${ctr.toFixed(2)}% (di bawah 0,5%). Coba judul/gambar baru dengan penawaran yang jelas di 3 detik pertama.`,
      });
    }
  }

  if (i.chats >= 10) {
    if (i.adPatients === 0) {
      out.push({
        severity: 'warning',
        title: 'Pasien dari iklan belum tercatat',
        detail: `Ada ${i.chats} chat dari iklan, tapi belum ada pasien baru dengan sumber "Iklan Facebook/Instagram". Pastikan admin mengisi sumber informasi saat mendaftarkan pasien.`,
      });
    } else {
      const conv = (i.adPatients / i.chats) * 100;
      if (conv < 15) {
        out.push({
          severity: 'info',
          title: 'Banyak chat belum jadi pasien',
          detail: `Hanya ${conv.toFixed(0)}% chat yang jadi pasien. Percepat balasan (idealnya < 5 menit) dan tawarkan jadwal konsultasi langsung di chat.`,
        });
      } else {
        out.push({
          severity: 'success',
          title: 'Konversi chat ke pasien bagus',
          detail: `${conv.toFixed(0)}% chat iklan menjadi pasien.`,
        });
      }
    }
  }

  if (i.topSegment && i.topSegment.count >= 3) {
    out.push({
      severity: 'info',
      title: `Pasien iklan terbanyak: ${i.topSegment.label}`,
      detail: `Gunakan segmen ini sebagai fokus pesan & foto creative berikutnya (${i.topSegment.count} pasien).`,
    });
  }

  if (!out.length) {
    out.push({
      severity: 'success',
      title: 'Iklan berjalan sehat',
      detail: cpc
        ? `Biaya per chat ${rp(cpc)}. Biarkan berjalan dan pantau mingguan.`
        : 'Belum ada catatan khusus.',
    });
  }
  return out;
}

/** Label manusiawi untuk penempatan Meta. */
export function placementLabel(platform: string, position: string): string {
  const P: Record<string, string> = {
    facebook: 'Facebook',
    instagram: 'Instagram',
    audience_network: 'Audience Network',
    messenger: 'Messenger',
    threads: 'Threads',
    whatsapp: 'WhatsApp',
  };
  const S: Record<string, string> = {
    feed: 'Feed',
    facebook_reels: 'Reels',
    instagram_reels: 'Reels',
    reels: 'Reels',
    facebook_stories: 'Story',
    instagram_stories: 'Story',
    story: 'Story',
    instagram_explore: 'Explore',
    instagram_explore_grid_home: 'Explore',
    marketplace: 'Marketplace',
    search: 'Search',
    instream_video: 'In-stream',
    an_classic: 'Native',
    rewarded_video: 'Rewarded video',
    facebook_notification: 'Notifikasi',
    threads_feed: 'Feed',
  };
  return `${P[platform] ?? platform} ${S[position] ?? position}`.trim();
}

export function ageBucket(age: number | null): string {
  if (age == null || Number.isNaN(age)) return 'Tidak diisi';
  if (age < 13) return '<13';
  if (age < 18) return '13-17';
  if (age < 25) return '18-24';
  if (age < 35) return '25-34';
  if (age < 45) return '35-44';
  if (age < 55) return '45-54';
  return '55+';
}

/** Tanggal (YYYY-MM-DD) di zona Asia/Jakarta, digeser `offsetDays`. */
export function jakartaDate(offsetDays = 0, now = new Date()): string {
  const d = new Date(now.getTime() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(
    d,
  );
}

// ── Katalog iklan (pilihan "lihat iklan yang mana" di form pasien) ─────────

/** Status iklan yang ditarik dari `act_x/ads` (selain arsip/terhapus). */
export const AD_LIVE_STATUSES = [
  'ACTIVE',
  'PAUSED',
  'CAMPAIGN_PAUSED',
  'ADSET_PAUSED',
  'IN_PROCESS',
  'WITH_ISSUES',
  'PENDING_REVIEW',
  'PREAPPROVED',
  'PENDING_BILLING_INFO',
  'DISAPPROVED',
];

/** Iklan yang tampil dalam N hari terakhir tetap bisa dipilih. */
export const AD_OPTION_WINDOW_DAYS = 120;

/** Field Graph untuk satu iklan beserta kampanye & gambarnya. */
export const AD_CATALOG_FIELDS =
  'id,name,effective_status,campaign{id,name},adset{name},creative{thumbnail_url,image_url}';

export interface AdCatalogRow {
  adId: string;
  adName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adsetName: string | null;
  effectiveStatus: string | null;
  thumbnailUrl: string | null;
}

/** Iklan dari Graph (`act_x/ads` / `?ids=`) dengan AD_CATALOG_FIELDS. */
export interface GraphAd {
  id?: string | number;
  name?: string;
  effective_status?: string;
  campaign?: { id?: string; name?: string };
  adset?: { name?: string };
  creative?: { thumbnail_url?: string; image_url?: string };
}

/** Objek iklan dari Graph → baris katalog (gambar penuh bila ada). */
export function adCatalogRow(
  ad: GraphAd | null | undefined,
): AdCatalogRow | null {
  const adId = ad?.id != null ? String(ad.id) : '';
  if (!ad || !/^\d{5,25}$/.test(adId)) return null;
  const str = (v: unknown, max: number) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
  const url = (v: unknown) =>
    typeof v === 'string' && /^https:\/\//.test(v) ? v : null;
  return {
    adId,
    adName: str(ad.name, 255),
    campaignId: str(ad.campaign?.id, 40),
    campaignName: str(ad.campaign?.name, 255),
    adsetName: str(ad.adset?.name, 255),
    effectiveStatus: str(ad.effective_status, 40),
    thumbnailUrl:
      url(ad.creative?.image_url) ?? url(ad.creative?.thumbnail_url) ?? null,
  };
}

export interface AdOptionInput {
  adId: string;
  effectiveStatus: string | null;
  lastDate: string | null;
  chats: number;
}

/**
 * Urutan pilihan iklan: yang sedang aktif dulu, lalu yang terakhir tampil
 * paling baru, lalu yang paling banyak menghasilkan chat.
 */
export function sortAdOptions<T extends AdOptionInput>(rows: T[]): T[] {
  const active = (r: T) => (r.effectiveStatus === 'ACTIVE' ? 1 : 0);
  return [...rows].sort(
    (a, b) =>
      active(b) - active(a) ||
      (b.lastDate ?? '').localeCompare(a.lastDate ?? '') ||
      b.chats - a.chats ||
      a.adId.localeCompare(b.adId),
  );
}
