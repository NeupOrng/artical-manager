/**
 * Drops cached pages so a change reaches readers before their TTL expires.
 *
 * The contract in websites/CLAUDE.md: `POST /api/revalidate` with
 * `{ paths: ["/article/my-slug", "/"] }` and the shared secret in
 * `X-Revalidate-Secret`. Idempotent, and unreachable without the secret.
 *
 * WHY THIS EXISTS: `/article/**` is `isr: true` — cached until something
 * invalidates it. Without this route an edit to a published article never
 * reached readers at all, and a deactivated author's byline stayed linked on
 * every cached page.
 *
 * It purges Nitro's cache storage, which is what serves these pages when the
 * site runs as a Node server (every environment we run today, including the
 * containers in `task dev`). On a managed host whose own edge cache fronts ISR,
 * that platform's purge has to be called as well — see websites/CLAUDE.md.
 */
export default defineEventHandler(async (event) => {
  const secret = useRuntimeConfig().revalidateSecret;
  const provided = getRequestHeader(event, 'x-revalidate-secret');

  // Constant-ish comparison is not the point here: without a configured secret
  // the route must refuse everything rather than become an open cache-purge.
  if (!secret || provided !== secret) {
    console.warn('[revalidate] refused: missing or wrong secret');
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  }

  const body = await readBody<{ paths?: unknown }>(event);
  const paths = Array.isArray(body?.paths)
    ? body.paths.filter((p): p is string => typeof p === 'string' && p.startsWith('/')).slice(0, 200)
    : [];

  if (paths.length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'paths must be a non-empty array of absolute paths' });
  }

  const cache = useStorage('cache');
  const keys = await cache.getKeys();
  const purged: string[] = [];

  for (const path of paths) {
    // Nitro keys a cached route by its path with separators replaced; compare on
    // a normalised form so "/article/x" matches whatever shape the key takes.
    const token = normalise(path);
    for (const key of keys) {
      if (normalise(key).includes(token)) {
        await cache.removeItem(key);
        purged.push(key);
      }
    }
  }

  console.info(
    `[revalidate] ${paths.length} path(s), ${purged.length} cache entr(ies) dropped`
    + ` (of ${keys.length} cached)`,
  );

  // Reports what it did rather than just 200: the caller logs this, and "0
  // dropped" is the signal that a path never matched anything.
  return { revalidated: paths, dropped: purged.length };
});

const normalise = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '/');
