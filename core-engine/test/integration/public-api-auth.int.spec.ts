import { describe, it, expect } from 'vitest';
import { api, publicApi, siteToken, GATEWAY, SEED } from './helpers/session';

/**
 * Site-to-API authentication (decided 2026-12-17): a site's server gets a
 * Hydra token with client-credentials, Kong → Oathkeeper introspects it, and
 * the API resolves the tenant from the client id. All through the gateway —
 * the API port alone would trust a header Kong strips.
 */

describe('the token endpoint', () => {
  it('refuses a wrong secret', async () => {
    const res = await fetch(`${GATEWAY}/oauth2/token`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${Buffer.from('site-technology:not-the-secret').toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials&scope=public.read',
    });
    expect(res.status).toBe(401);
  });

  it('refuses a scope the client was not granted', async () => {
    await expect(siteToken('technology', 'public.read admin')).rejects.toThrow(/→ 400/);
  });

  it('does not expose Hydra\'s other endpoints', async () => {
    for (const path of ['/admin/clients', '/oauth2/introspect', '/.well-known/openid-configuration']) {
      const res = await api(path);
      expect(res.status, path).toBe(404);
    }
  });
});

describe('the public API refuses', () => {
  it('a request with no token', async () => {
    expect((await api('/public/v1/categories')).status).toBe(401);
  });

  it('a made-up token', async () => {
    const res = await api('/public/v1/categories', {
      headers: { Authorization: 'Bearer ory_at_not-a-real-token' },
    });
    expect(res.status).toBe(401);
  });

  it('a forged X-OAuth-Client-Id with no token', async () => {
    const res = await api('/public/v1/categories', {
      headers: { 'X-OAuth-Client-Id': 'site-technology' },
    });
    expect(res.status).toBe(401);
  });

  it('the old static site key', async () => {
    const res = await api('/public/v1/categories', {
      headers: { 'X-Tenant-Key': 'anything' },
    });
    expect(res.status).toBe(401);
  });

  it('a read-only token recording a view (scope public.views needed)', async () => {
    const readOnly = await siteToken('technology', 'public.read');
    const res = await api('/public/v1/views', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${readOnly}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ articleId: '00000000-0000-7000-8000-000000000000' }),
    });
    expect(res.status).toBe(403);
  });
});

describe('a valid token resolves to its own site', () => {
  it('a forged X-OAuth-Client-Id beside a technology token still reads technology', async () => {
    const tech = await siteToken('technology');
    const forged = await api(`/public/v1/articles/${SEED.sharedSlug}`, {
      headers: { 'Authorization': `Bearer ${tech}`, 'X-OAuth-Client-Id': 'site-gaming' },
    });
    const own = await publicApi('technology', `/articles/${SEED.sharedSlug}`);
    expect(forged.status).toBe(200);
    expect((await forged.json()).id).toBe((await own.json()).id);
  });

  it('the shared slug is a different article per site', async () => {
    const tech = await (await publicApi('technology', `/articles/${SEED.sharedSlug}`)).json();
    const gaming = await (await publicApi('gaming', `/articles/${SEED.sharedSlug}`)).json();
    expect(tech.id).toBeTruthy();
    expect(gaming.id).toBeTruthy();
    expect(tech.id).not.toBe(gaming.id);
  });

  it('the response cache never crosses sites (same path, two tokens, back to back)', async () => {
    const path = `/articles/${SEED.sharedSlug}`;
    const a = await (await publicApi('technology', path)).json();
    const b = await (await publicApi('gaming', path)).json();
    const a2 = await (await publicApi('technology', path)).json();
    expect(b.id).not.toBe(a.id);
    expect(a2.id).toBe(a.id);
  });
});
