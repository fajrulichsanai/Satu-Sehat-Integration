import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac } from 'crypto';
import { Repository } from 'typeorm';
import { decrypt, encrypt } from '../../common/utils/crypto.util';
import {
  MetaAdsConnection,
  MetaAdsConnectionStatus,
} from './entities/meta-ads-connection.entity';
import {
  MetaAppConfig,
  MetaGraphClient,
  MetaGraphError,
} from './meta-graph.client';
import { normalizeAdAccountId, signState, verifyState } from './meta-ads.utils';

export interface AdAccountOption {
  id: string;
  name: string;
  currency: string;
  status: number;
  businessName: string | null;
}

/** Kunci enkripsi token — sama dengan kredensial SATUSEHAT & data pasien. */
function encKey(): string {
  const key = process.env.PATIENT_DATA_ENCRYPTION_KEY;
  if (!key) {
    throw new ServiceUnavailableException(
      'PATIENT_DATA_ENCRYPTION_KEY belum di-set di server',
    );
  }
  return key;
}

/**
 * Koneksi Meta Ads per klinik lewat "Login dengan Facebook": owner klinik
 * login, memberi izin baca iklan, lalu memilih akun iklan kliniknya.
 */
@Injectable()
export class MetaAdsConnectionService {
  constructor(
    @InjectRepository(MetaAdsConnection)
    private readonly repo: Repository<MetaAdsConnection>,
    private readonly graph: MetaGraphClient,
  ) {}

  requireApp(): MetaAppConfig {
    const app = this.graph.appConfig();
    if (!app) {
      throw new ServiceUnavailableException({
        success: false,
        error: {
          code: 'META_NOT_CONFIGURED',
          message:
            'Integrasi Meta belum dikonfigurasi di server (META_APP_ID, META_APP_SECRET, META_OAUTH_REDIRECT_URI).',
        },
      });
    }
    return app;
  }

  /** appsecret_proof: membuktikan panggilan berasal dari server pemilik app. */
  proof(token: string, app: MetaAppConfig): string {
    return createHmac('sha256', app.appSecret).update(token).digest('hex');
  }

  async status(clinicId: number) {
    const configured = !!this.graph.appConfig();
    const c = await this.repo.findOne({ where: { clinicId } });
    if (!c) return { configured, connected: false };
    return {
      configured,
      connected: c.status === MetaAdsConnectionStatus.ACTIVE,
      status: c.status,
      fbUserName: c.fbUserName,
      adAccountId: c.adAccountId,
      adAccountName: c.adAccountName,
      currency: c.currency,
      tokenExpiresAt: c.tokenExpiresAt,
      lastSyncedAt: c.lastSyncedAt,
      lastSyncError: c.lastSyncError,
    };
  }

  authUrl(clinicId: number, userId: number): { url: string } {
    const app = this.requireApp();
    const url = new URL(`https://www.facebook.com/${app.version}/dialog/oauth`);
    url.searchParams.set('client_id', app.appId);
    url.searchParams.set('redirect_uri', app.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set(
      'state',
      signState({ clinicId, userId }, app.appSecret),
    );
    if (app.loginConfigId) {
      url.searchParams.set('config_id', app.loginConfigId);
    } else {
      url.searchParams.set('scope', 'ads_read,business_management');
    }
    return { url: url.toString() };
  }

  /** Tukar `code` dari Facebook → token jangka panjang, simpan terenkripsi. */
  async handleCallback(
    clinicId: number,
    userId: number,
    code: string,
    state: string,
  ) {
    const app = this.requireApp();
    const s = verifyState(state, app.appSecret);
    if (!s || s.clinicId !== clinicId || s.userId !== userId) {
      throw new BadRequestException(
        'Sesi login Facebook tidak valid atau sudah kedaluwarsa. Silakan ulangi.',
      );
    }

    let token: string;
    let expiresIn: number | undefined;
    try {
      const short = await this.graph.get<{
        access_token: string;
        expires_in?: number;
      }>(
        'oauth/access_token',
        {
          client_id: app.appId,
          client_secret: app.appSecret,
          redirect_uri: app.redirectUri,
          code,
        },
        app.version,
      );
      token = short.access_token;
      expiresIn = short.expires_in;
    } catch (e) {
      throw new BadRequestException(
        `Gagal menukar kode login Facebook: ${(e as Error).message}`,
      );
    }

    // Token user biasa → tukar ke token 60 hari. Token system user (Facebook
    // Login for Business) tidak bisa ditukar — pakai apa adanya.
    try {
      const long = await this.graph.get<{
        access_token: string;
        expires_in?: number;
      }>(
        'oauth/access_token',
        {
          grant_type: 'fb_exchange_token',
          client_id: app.appId,
          client_secret: app.appSecret,
          fb_exchange_token: token,
        },
        app.version,
      );
      if (long.access_token) {
        token = long.access_token;
        expiresIn = long.expires_in;
      }
    } catch {
      /* tetap pakai token awal */
    }

    const me = await this.graph
      .get<{
        id: string;
        name?: string;
      }>(
        'me',
        {
          fields: 'id,name',
          access_token: token,
          appsecret_proof: this.proof(token, app),
        },
        app.version,
      )
      .catch(() => ({ id: null, name: null }) as any);

    let c = await this.repo.findOne({ where: { clinicId } });
    if (!c) c = this.repo.create({ clinicId });
    c.accessTokenEnc = encrypt(token, encKey());
    c.tokenExpiresAt = expiresIn
      ? new Date(Date.now() + expiresIn * 1000)
      : null;
    c.fbUserId = me?.id ?? null;
    c.fbUserName = me?.name ?? null;
    c.connectedBy = userId;
    c.lastSyncError = null;
    // Akun iklan lama tetap dipakai bila masih bisa diakses token baru.
    const accounts = await this.listAdAccountsWithToken(token, app);
    const keep = c.adAccountId && accounts.find((a) => a.id === c.adAccountId);
    if (keep) {
      c.status = MetaAdsConnectionStatus.ACTIVE;
    } else if (accounts.length === 1) {
      c.adAccountId = accounts[0].id;
      c.adAccountName = accounts[0].name;
      c.currency = accounts[0].currency;
      c.status = MetaAdsConnectionStatus.ACTIVE;
    } else {
      c.adAccountId = null;
      c.adAccountName = null;
      c.status = MetaAdsConnectionStatus.PENDING;
    }
    await this.repo.save(c);
    return { ...(await this.status(clinicId)), adAccounts: accounts };
  }

  async listAdAccounts(clinicId: number): Promise<AdAccountOption[]> {
    const app = this.requireApp();
    const token = await this.getToken(clinicId);
    return this.listAdAccountsWithToken(token, app);
  }

  private async listAdAccountsWithToken(
    token: string,
    app: MetaAppConfig,
  ): Promise<AdAccountOption[]> {
    const rows = await this.graph.getAll<any>(
      'me/adaccounts',
      {
        fields: 'id,name,currency,account_status,business{name}',
        limit: 100,
        access_token: token,
        appsecret_proof: this.proof(token, app),
      },
      app.version,
    );
    return rows.map((r) => ({
      id: normalizeAdAccountId(r.id),
      name: r.name,
      currency: r.currency,
      status: r.account_status,
      businessName: r.business?.name ?? null,
    }));
  }

  async selectAdAccount(clinicId: number, adAccountId: string) {
    const id = normalizeAdAccountId(adAccountId);
    const c = await this.repo.findOne({ where: { clinicId } });
    if (!c) throw new NotFoundException('Meta Ads belum dihubungkan');
    const accounts = await this.listAdAccounts(clinicId);
    const acc = accounts.find((a) => a.id === id);
    if (!acc) {
      throw new BadRequestException(
        'Akun iklan tidak ditemukan pada akun Facebook yang terhubung.',
      );
    }
    const changed = c.adAccountId !== acc.id;
    c.adAccountId = acc.id;
    c.adAccountName = acc.name;
    c.currency = acc.currency;
    c.status = MetaAdsConnectionStatus.ACTIVE;
    await this.repo.save(c);
    return { changed, status: await this.status(clinicId) };
  }

  async disconnect(clinicId: number) {
    await this.repo.delete({ clinicId });
    return { connected: false };
  }

  /** Token terdekripsi; melempar bila belum terhubung. */
  async getToken(clinicId: number): Promise<string> {
    const c = await this.repo
      .createQueryBuilder('c')
      .addSelect('c.accessTokenEnc')
      .where('c.clinicId = :clinicId', { clinicId })
      .getOne();
    if (!c) throw new NotFoundException('Meta Ads belum dihubungkan');
    return decrypt(c.accessTokenEnc, encKey());
  }

  async findConnection(clinicId: number) {
    return this.repo.findOne({ where: { clinicId } });
  }

  async findActive(): Promise<MetaAdsConnection[]> {
    return this.repo.find({
      where: { status: MetaAdsConnectionStatus.ACTIVE },
    });
  }

  async markSyncResult(clinicId: number, error: unknown | null) {
    const patch: Partial<MetaAdsConnection> = error
      ? {
          lastSyncError: String((error as Error).message ?? error).slice(
            0,
            500,
          ),
        }
      : { lastSyncError: null, lastSyncedAt: new Date() };
    if (error instanceof MetaGraphError && error.isAuthError) {
      patch.status = MetaAdsConnectionStatus.EXPIRED;
      patch.lastSyncError =
        'Akses Meta kedaluwarsa atau dicabut. Hubungkan ulang Meta Ads.';
    }
    await this.repo.update({ clinicId }, patch);
  }
}
