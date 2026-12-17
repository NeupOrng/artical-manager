/**
 * The ONLY place the public API is called. Authenticated with this site's
 * Hydra access token (./apiToken.ts), which never crosses into client code.
 *
 * Pages must not call the API directly: a page-level useFetch runs in the
 * browser on client-side navigation, which would ship the key to every reader.
 * Pages call /api/* on this site; these helpers call the gateway.
 */
export async function publicApi<T>(
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const config = useRuntimeConfig()

  // `$fetch` widens its return to TypedInternalResponse, which tries to infer a
  // body type from the route string. That inference is for internal /api/*
  // routes; these calls go to the external gateway, so it resolves to something
  // unrelated to T and will not narrow. The generic here is the real contract —
  // callers pass the DTO from types/api.ts — so the assertion is asserting what
  // the caller already declared, not papering over an unknown.
  return await withToken(token => $fetch<T>(path, {
    baseURL: `${config.apiBaseUrl}/public/v1`,
    headers: { Authorization: `Bearer ${token}` },
    query,
  })) as T
}

/**
 * POST variant, for the one public write the sites make: recording a view.
 *
 * Same rule as above — the token never leaves the server, so the browser
 * posts to this site's own /api/* route and this forwards it.
 */
export async function publicApiPost<T>(
  path: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Promise<T> {
  const config = useRuntimeConfig()

  return await withToken(token => $fetch<T>(path, {
    method: 'POST',
    baseURL: `${config.apiBaseUrl}/public/v1`,
    // The token last, so no caller-supplied header can replace it.
    headers: { ...headers, Authorization: `Bearer ${token}` },
    body,
  })) as T
}

/**
 * Run a call with the cached token; on 401, fetch a fresh token and retry
 * ONCE. A 401 here means the cached token was revoked — the site's secret was
 * regenerated — and a new token either works or fails for real.
 */
async function withToken<R>(call: (token: string) => Promise<R>): Promise<R> {
  try {
    return await call(await apiToken())
  }
  catch (error) {
    if ((error as { statusCode?: number }).statusCode !== 401) throw error
    forgetApiToken()
    return await call(await apiToken())
  }
}
