import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Error dari Graph API, dengan kode Meta (190 = token tidak berlaku). */
export class MetaGraphError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly subcode?: number,
    readonly status?: number,
  ) {
    super(message);
  }

  /** Token kedaluwarsa, dicabut, atau izin ditarik → perlu hubungkan ulang. */
  get isAuthError(): boolean {
    return this.code === 190 || this.code === 102 || this.status === 401;
  }
}

export interface MetaAppConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
  /** Configuration ID "Facebook Login for Business" (opsional). */
  loginConfigId?: string;
  version: string;
}

type Params = Record<string, string | number | undefined>;

const TIMEOUT_MS = 20_000;
const MAX_PAGES = 50;

/** Pembungkus tipis Graph API (fetch) — dipakai untuk OAuth & insight iklan. */
@Injectable()
export class MetaGraphClient {
  private readonly logger = new Logger(MetaGraphClient.name);

  constructor(private readonly config: ConfigService) {}

  /** Konfigurasi app Meta dari env; null bila belum diisi di server. */
  appConfig(): MetaAppConfig | null {
    const appId = this.config.get<string>('META_APP_ID');
    const appSecret = this.config.get<string>('META_APP_SECRET');
    const redirectUri = this.config.get<string>('META_OAUTH_REDIRECT_URI');
    if (!appId || !appSecret || !redirectUri) return null;
    return {
      appId,
      appSecret,
      redirectUri,
      loginConfigId:
        this.config.get<string>('META_LOGIN_CONFIG_ID') || undefined,
      version: this.config.get<string>('META_GRAPH_VERSION') || 'v21.0',
    };
  }

  baseUrl(version: string): string {
    return `https://graph.facebook.com/${version}`;
  }

  async get<T = any>(
    path: string,
    params: Params,
    version: string,
  ): Promise<T> {
    const url = new URL(`${this.baseUrl(version)}/${path.replace(/^\//, '')}`);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    }
    return this.request<T>(url.toString());
  }

  /** GET dengan mengikuti paging.next sampai habis (dibatasi MAX_PAGES). */
  async getAll<T = any>(
    path: string,
    params: Params,
    version: string,
  ): Promise<T[]> {
    const rows: T[] = [];
    let page = await this.get<{ data?: T[]; paging?: { next?: string } }>(
      path,
      params,
      version,
    );
    for (let i = 0; i < MAX_PAGES; i++) {
      rows.push(...(page.data ?? []));
      const next = page.paging?.next;
      if (!next) break;
      page = await this.request(next);
    }
    return rows;
  }

  private async request<T>(url: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(url, { signal: controller.signal });
    } catch (e) {
      throw new MetaGraphError(
        `Tidak bisa menghubungi Meta: ${(e as Error).message}`,
      );
    } finally {
      clearTimeout(timer);
    }
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || body?.error) {
      const err = body?.error ?? {};
      // Jangan pernah mencatat URL: berisi access_token.
      this.logger.warn(
        `Graph API error ${res.status} code=${err.code} sub=${err.error_subcode}: ${err.message}`,
      );
      throw new MetaGraphError(
        err.error_user_msg || err.message || `Graph API HTTP ${res.status}`,
        err.code,
        err.error_subcode,
        res.status,
      );
    }
    return body as T;
  }
}
