import { randomBytes } from 'node:crypto';
import { SiteCredentialsUnavailableError } from '../domain/errors';
import type { SiteClientRegistry } from '../application/site-client-ports';

/** Everything a site client is allowed. Keep in sync with libs/database's seed/hydra.ts. */
export const SITE_CLIENT_SCOPE = 'public.read public.views';

const DEFAULT_TIMEOUT_MS = 5_000;

/**
 * Hydra ADMIN-api adapter for site clients (client-credentials grant). Not a
 * Nest provider: the app module constructs it from the admin URL.
 *
 * Error messages carry method, path and status only — never a request body, a
 * response body or a secret.
 */
export class HydraSiteClientRegistry implements SiteClientRegistry {
  private readonly adminUrl: string;
  private readonly timeoutMs: number;
  private readonly http: typeof fetch;

  constructor(opts: { adminUrl: string; timeoutMs?: number; fetch?: typeof fetch }) {
    this.adminUrl = opts.adminUrl.replace(/\/$/, '');
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.http = opts.fetch ?? fetch;
  }

  async create(clientId: string, siteName: string): Promise<{ clientSecret: string }> {
    const clientSecret = newSecret();
    const res = await this.call('POST', '/admin/clients', clientBody(clientId, siteName, clientSecret));
    if (res.status === 409) {
      throw new Error(`Hydra client ${clientId} already exists; createTenant must be given a fresh id.`);
    }
    this.expectOk(res, 'POST', '/admin/clients');
    return { clientSecret };
  }

  async rotateSecret(clientId: string, siteName: string): Promise<{ clientSecret: string }> {
    const clientSecret = newSecret();
    const clientPath = `/admin/clients/${encodeURIComponent(clientId)}`;
    this.expectOk(
      await this.call('PUT', clientPath, clientBody(clientId, siteName, clientSecret)),
      'PUT',
      '/admin/clients/{id}',
    );
    this.expectOk(
      await this.call('DELETE', `/admin/oauth2/tokens?client_id=${encodeURIComponent(clientId)}`),
      'DELETE',
      '/admin/oauth2/tokens',
    );
    return { clientSecret };
  }

  async delete(clientId: string): Promise<void> {
    const res = await this.call('DELETE', `/admin/clients/${encodeURIComponent(clientId)}`);
    if (res.status === 404) return;
    this.expectOk(res, 'DELETE', '/admin/clients/{id}');
  }

  private expectOk(res: Response, method: string, label: string): void {
    if (!res.ok) {
      throw new SiteCredentialsUnavailableError(`${method} ${label} → ${res.status}`);
    }
  }

  private async call(method: string, path: string, body?: unknown): Promise<Response> {
    try {
      return await this.http(`${this.adminUrl}${path}`, {
        method,
        headers: body === undefined
          ? { Accept: 'application/json' }
          : { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    }
    catch (error) {
      const cause = error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'unreachable';
      throw new SiteCredentialsUnavailableError(`${method} ${path.split('?')[0]} ${cause}`);
    }
  }
}

function newSecret(): string {
  return randomBytes(32).toString('base64url');
}

function clientBody(clientId: string, siteName: string, secret: string) {
  return {
    client_id: clientId,
    client_secret: secret,
    client_name: siteName,
    grant_types: ['client_credentials'],
    response_types: [],
    scope: SITE_CLIENT_SCOPE,
    token_endpoint_auth_method: 'client_secret_basic',
  };
}
