/**
 * This site's access token for the public API: OAuth2 client-credentials
 * against Hydra at <gateway>/oauth2/token (decided 2026-12-17). Server-only:
 * the client secret lives in server runtime config and never reaches a browser.
 *
 * Cached per server instance (on Cloudflare, per isolate) until shortly before
 * it expires, so a busy page costs one token request per ~30 minutes, not one
 * per read. Concurrent callers share one in-flight request.
 */
interface TokenResponse {
  access_token: string
  expires_in: number
}

let cached: { token: string, expiresAt: number } | null = null
let inFlight: Promise<string> | null = null

/** Refresh this long before expiry, so a token never dies mid-request. */
const EARLY_REFRESH_MS = 60_000

export async function apiToken(): Promise<string> {
  if (cached && Date.now() < cached.expiresAt - EARLY_REFRESH_MS) return cached.token
  inFlight ??= fetchToken().finally(() => { inFlight = null })
  return inFlight
}

/** Drop the cached token — after a 401, e.g. when the site's secret was regenerated. */
export function forgetApiToken(): void {
  cached = null
}

async function fetchToken(): Promise<string> {
  const config = useRuntimeConfig()
  const basic = btoa(`${encodeURIComponent(config.apiClientId)}:${encodeURIComponent(config.apiClientSecret)}`)
  const res = await $fetch<TokenResponse>('/oauth2/token', {
    baseURL: config.apiBaseUrl,
    method: 'POST',
    headers: {
      'Authorization': `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      scope: 'public.read public.views',
    }).toString(),
  })
  cached = { token: res.access_token, expiresAt: Date.now() + res.expires_in * 1000 }
  return cached.token
}
