/**
 * Hydra ADMIN-api helper for the bootstrap seed: one OAuth2 client per site
 * (client-credentials grant), decided 2026-12-17. Standalone on purpose, like
 * ./keto.ts — libs/database must not import libs/tenant.
 *
 * The admin api (4445) is internal-only: it can create clients and mint tokens.
 */
const adminUrl = (process.env.HYDRA_ADMIN_URL ?? 'http://localhost:4445').replace(/\/$/, '');

/** Everything a site client is allowed. Keep in sync with libs/tenant's Hydra adapter. */
export const SITE_CLIENT_SCOPE = 'public.read public.views';

async function call(method: string, path: string, body?: unknown): Promise<Response> {
  try {
    return await fetch(`${adminUrl}${path}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
  }
  catch (error) {
    throw new Error(
      `Hydra admin api unreachable at ${adminUrl} (${(error as Error).message}). `
      + 'Is the stack up? Set HYDRA_ADMIN_URL when not running against localhost.',
    );
  }
}

/**
 * Create the site's client, or reset its secret to `secret` if it exists.
 * Idempotent: re-running with the same secret changes nothing observable;
 * with a new secret it is a rotation (existing tokens keep working until they
 * expire — revoke them in Hydra if the old secret leaked).
 */
export async function upsertSiteClient(clientId: string, secret: string, name: string): Promise<'created' | 'updated'> {
  const body = {
    client_id: clientId,
    client_secret: secret,
    client_name: name,
    grant_types: ['client_credentials'],
    response_types: [],
    scope: SITE_CLIENT_SCOPE,
    token_endpoint_auth_method: 'client_secret_basic',
  };
  const existing = await call('GET', `/admin/clients/${encodeURIComponent(clientId)}`);
  if (existing.status === 404) {
    const res = await call('POST', '/admin/clients', body);
    if (!res.ok) throw new Error(`Hydra create client ${clientId} → ${res.status}: ${await res.text()}`);
    return 'created';
  }
  if (!existing.ok) throw new Error(`Hydra get client ${clientId} → ${existing.status}`);
  const res = await call('PUT', `/admin/clients/${encodeURIComponent(clientId)}`, body);
  if (!res.ok) throw new Error(`Hydra update client ${clientId} → ${res.status}: ${await res.text()}`);
  return 'updated';
}
