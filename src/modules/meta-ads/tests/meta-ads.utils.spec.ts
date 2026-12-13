import {
  CHAT_ACTION,
  actionValue,
  adCatalogRow,
  sortAdOptions,
  ageBucket,
  buildRecommendations,
  leadValue,
  normalizeAdAccountId,
  placementLabel,
  signState,
  verifyState,
} from '../meta-ads.utils';
import { jakartaDate } from '../meta-ads-sync.service';

describe('meta-ads utils', () => {
  it('reads chat & lead actions from Meta insights', () => {
    const actions = [
      { action_type: CHAT_ACTION, value: '7' },
      { action_type: 'lead', value: '2' },
    ];
    expect(actionValue(actions, CHAT_ACTION)).toBe(7);
    expect(actionValue(undefined, CHAT_ACTION)).toBe(0);
    expect(leadValue(actions)).toBe(2);
    expect(
      leadValue([
        { action_type: 'onsite_conversion.lead_grouped', value: '3' },
      ]),
    ).toBe(3);
  });

  it('normalizes ad account ids', () => {
    expect(normalizeAdAccountId('123')).toBe('act_123');
    expect(normalizeAdAccountId('act_123')).toBe('act_123');
  });

  describe('OAuth state', () => {
    const secret = 's3cret';
    it('round-trips and binds clinic + user', () => {
      const s = signState({ clinicId: 5, userId: 9 }, secret);
      expect(verifyState(s, secret)).toMatchObject({ clinicId: 5, userId: 9 });
    });
    it('rejects tampered, wrong-secret and expired states', () => {
      const s = signState({ clinicId: 5, userId: 9 }, secret);
      const [body, sig] = s.split('.');
      const forged = Buffer.from(
        JSON.stringify({
          clinicId: 6,
          userId: 9,
          exp: Date.now() + 1e6,
          nonce: 'x',
        }),
      ).toString('base64url');
      expect(verifyState(`${forged}.${sig}`, secret)).toBeNull();
      expect(verifyState(`${body}.${sig}`, 'other')).toBeNull();
      expect(verifyState('garbage', secret)).toBeNull();
      const old = signState({ clinicId: 5, userId: 9 }, secret, 1000, 0);
      expect(verifyState(old, secret, 5000)).toBeNull();
    });
  });

  it('labels placements and age buckets', () => {
    expect(placementLabel('facebook', 'facebook_reels')).toBe('Facebook Reels');
    expect(placementLabel('instagram', 'feed')).toBe('Instagram Feed');
    expect(ageBucket(29)).toBe('25-34');
    expect(ageBucket(null)).toBe('Tidak diisi');
  });

  it('formats Jakarta dates', () => {
    // 2026-12-09 20:00 UTC = 2026-12-10 03:00 WIB
    const now = new Date('2026-12-09T20:00:00Z');
    expect(jakartaDate(0, now)).toBe('2026-12-10');
    expect(jakartaDate(-2, now)).toBe('2026-12-08');
  });

  describe('recommendations', () => {
    const base = {
      connected: true,
      spend: 213683,
      chats: 20,
      impressions: 22272,
      clicks: 214,
      frequency: 2.1,
      adPatients: 0,
      placements: [
        { label: 'Facebook Reels', spend: 108375, chats: 15 },
        { label: 'Facebook Feed', spend: 99789, chats: 5 },
      ],
      ads: [{ name: 'Senyum Baru', spend: 213683, chats: 20 }],
      topSegment: null,
    };

    it('asks to connect when not connected', () => {
      const r = buildRecommendations({ ...base, connected: false });
      expect(r[0].title).toMatch(/Hubungkan/);
    });

    it('flags a wasteful placement and missing patient attribution', () => {
      const titles = buildRecommendations(base).map((r) => r.title);
      expect(titles).toContain('Facebook Feed boros dibanding Facebook Reels');
      expect(titles).toContain('Pasien dari iklan belum tercatat');
    });

    it('flags ad fatigue and idle ads', () => {
      const titles = buildRecommendations({
        ...base,
        frequency: 3.2,
        ads: [...base.ads, { name: 'Behel', spend: 40000, chats: 0 }],
      }).map((r) => r.title);
      expect(titles).toContain('Audiens mulai jenuh');
      expect(titles).toContain('Iklan "Behel" belum menghasilkan chat');
    });

    it('reports good conversion', () => {
      const r = buildRecommendations({
        ...base,
        placements: [],
        frequency: 1.2,
        adPatients: 6,
      });
      expect(r.map((x) => x.title)).toContain('Konversi chat ke pasien bagus');
    });
  });
  describe('ad catalog', () => {
    it('maps a Graph ad, preferring the full image over the thumbnail', () => {
      expect(
        adCatalogRow({
          id: '120255155564820721',
          name: ' Behel – setelan Agustus ',
          effective_status: 'ACTIVE',
          campaign: { id: '120255078628050721', name: 'Campaign optimal' },
          adset: { name: 'Payakumbuh 17 km' },
          creative: {
            thumbnail_url: 'https://scontent.example/t.jpg',
            image_url: 'https://scontent.example/full.jpg',
          },
        }),
      ).toEqual({
        adId: '120255155564820721',
        adName: 'Behel – setelan Agustus',
        campaignId: '120255078628050721',
        campaignName: 'Campaign optimal',
        adsetName: 'Payakumbuh 17 km',
        effectiveStatus: 'ACTIVE',
        thumbnailUrl: 'https://scontent.example/full.jpg',
      });
    });

    it('falls back to the thumbnail and drops unsafe or missing values', () => {
      const r = adCatalogRow({
        id: '1234567',
        creative: {
          image_url: 'javascript:alert(1)',
          thumbnail_url: 'https://x/t.jpg',
        },
      });
      expect(r?.thumbnailUrl).toBe('https://x/t.jpg');
      expect(r?.adName).toBeNull();
      expect(r?.campaignId).toBeNull();
      expect(adCatalogRow({ id: 'act_1' })).toBeNull();
      expect(adCatalogRow(null)).toBeNull();
    });

    it('sorts options: active first, then most recent, then most chats', () => {
      const o = (adId: string, s: string | null, d: string | null, c = 0) => ({
        adId,
        effectiveStatus: s,
        lastDate: d,
        chats: c,
      });
      const sorted = sortAdOptions([
        o('1', 'PAUSED', '2026-12-12', 9),
        o('2', 'ACTIVE', '2026-12-01'),
        o('3', 'PAUSED', '2026-12-12', 20),
        o('4', null, null),
        o('5', 'ACTIVE', '2026-12-13'),
      ]);
      expect(sorted.map((x) => x.adId)).toEqual(['5', '2', '3', '1', '4']);
    });
  });
});
