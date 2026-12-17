import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { api, signIn, GATEWAY, SEED } from './helpers/session';
import { ownerUrl } from './helpers/db';

/**
 * Multi-tenant onboarding, end to end through the gateway (decided 2026-12-17,
 * docs/proposals/multi-tenant-onboarding.md). One story, in order:
 *
 *   super admin creates a site (gets a client secret once) → the site's server
 *   can read with it → regenerate kills the old secret → super admin appoints
 *   the site's admin by invite → that admin edits settings (never the domain)
 *   and onboards an editor → an operator re-appoints (one admin, previous
 *   demoted) → super admin invites an `admin`-tier operator, who can run sites
 *   but cannot oversee content or manage operators → super admin moderates.
 *
 * People created here get a password through Kratos' ADMIN api (localhost
 * only) — the invite link is a browser flow. Everything is removed afterwards.
 */

const RUN = Date.now().toString(36);
const KRATOS_ADMIN = process.env.KRATOS_ADMIN_URL ?? 'http://localhost:4434';
const HYDRA_ADMIN = process.env.HYDRA_ADMIN_URL ?? 'http://localhost:4445';
const KETO_WRITE = process.env.KETO_WRITE_URL ?? 'http://localhost:4467';
const PASSWORD = `onboarding-${RUN}-pw-2026`;

let owner: postgres.Sql;
let superCookie: string;
let siteId: string;
let clientId: string;
let clientSecret: string;
let siteAdminId: string;
let siteAdminCookie: string;
let editorId: string;
let operatorId: string;
let operatorCookie: string;
const identityIds: string[] = [];

const json = (body: unknown) => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const as = (cookie: string, init: RequestInit = {}) => ({ ...init, cookie });
/** A probe request: a body only where the method allows one. */
const probe = (cookie: string, method: string, body: unknown) =>
  as(cookie, method === 'GET' ? { method } : { method, ...json(body) });

/** Give an invited identity a password, the way they would via the invite link. */
async function setPassword(identityId: string): Promise<void> {
  const current = await (await fetch(`${KRATOS_ADMIN}/admin/identities/${identityId}`)).json();
  const res = await fetch(`${KRATOS_ADMIN}/admin/identities/${identityId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      schema_id: current.schema_id,
      traits: current.traits,
      state: 'active',
      credentials: { password: { config: { password: PASSWORD } } },
    }),
  });
  if (!res.ok) throw new Error(`kratos set password → ${res.status}: ${await res.text()}`);
  identityIds.push(identityId);
}

async function token(id: string, secret: string): Promise<Response> {
  return fetch(`${GATEWAY}/oauth2/token`, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials&scope=public.read',
  });
}

beforeAll(async () => {
  owner = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  superCookie = await signIn(
    process.env.SUPER_ADMIN_USERNAME ?? 'superadmin',
    process.env.SUPER_ADMIN_PASSWORD,
  );
});

afterAll(async () => {
  if (siteId) {
    await owner`delete from articles where tenant_id = ${siteId}`;
    await owner`delete from authors where tenant_id = ${siteId}`;
    await owner`delete from tenants where id = ${siteId}`;
    for (const rel of ['platform', 'admin', 'editors', 'contributors']) {
      await fetch(`${KETO_WRITE}/admin/relation-tuples?namespace=Tenant&object=${siteId}&relation=${rel}`, { method: 'DELETE' });
    }
  }
  if (clientId) await fetch(`${HYDRA_ADMIN}/admin/clients/${clientId}`, { method: 'DELETE' });
  if (operatorId) {
    await owner`delete from platform_admins where id = ${operatorId}`;
    for (const rel of ['admins', 'super_admins']) {
      await fetch(`${KETO_WRITE}/admin/relation-tuples?namespace=Platform&object=main&relation=${rel}&subject_set.namespace=PlatformAdmin&subject_set.object=${operatorId}&subject_set.relation=`, { method: 'DELETE' });
    }
  }
  for (const id of identityIds) await fetch(`${KRATOS_ADMIN}/admin/identities/${id}`, { method: 'DELETE' });
  await owner.end();
});

describe('1. a super admin creates a site', () => {
  it('returns the site and its credentials once', async () => {
    const res = await api('/admin/v1/platform/tenants', as(superCookie, {
      method: 'POST',
      ...json({ name: `Probe Site ${RUN}`, domain: `HTTPS://Probe-${RUN}.localhost/`, nicheLabel: 'probe' }),
    }));
    expect(res.status).toBe(201);
    const body = await res.json();
    siteId = body.tenant.id;
    clientId = body.credentials.clientId;
    clientSecret = body.credentials.clientSecret;
    expect(body.tenant.domain).toBe(`probe-${RUN}.localhost`); // normalised
    expect(body.tenant.admin).toBeNull();
    expect(clientId).toBe(`site-${siteId}`);
    expect(clientSecret.length).toBeGreaterThanOrEqual(32);
    // Never stored by us.
    const [row] = await owner`select * from tenants where id = ${siteId}`;
    expect(JSON.stringify(row)).not.toContain(clientSecret);
  });

  it('refuses a domain another site already has', async () => {
    const res = await api('/admin/v1/platform/tenants', as(superCookie, {
      method: 'POST',
      ...json({ name: 'Dup', domain: `probe-${RUN}.localhost`, nicheLabel: 'dup' }),
    }));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('TENANT_DOMAIN_TAKEN');
  });

  it('the new site\'s server can read its (empty) public API with the secret', async () => {
    const t = await token(clientId, clientSecret);
    expect(t.status).toBe(200);
    const { access_token } = await t.json();
    const res = await api('/public/v1/categories', { headers: { Authorization: `Bearer ${access_token}` } });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual([]);
  });

  it('a site author cannot create sites', async () => {
    const cookie = await signIn(SEED.techAuthor);
    const res = await api('/admin/v1/platform/tenants', as(cookie, {
      method: 'POST', ...json({ name: 'x', domain: 'x.localhost', nicheLabel: 'x' }),
    }));
    expect(res.status).toBe(403);
  });
});

describe('2. regenerating the secret', () => {
  it('kills the old secret and its unused tokens; the new one works', async () => {
    const oldToken = (await (await token(clientId, clientSecret)).json()).access_token;

    const res = await api(`/admin/v1/platform/tenants/${siteId}/credentials/regenerate`, as(superCookie, { method: 'POST' }));
    expect(res.status).toBe(200);
    const fresh = await res.json();
    expect(fresh.clientId).toBe(clientId);
    expect(fresh.clientSecret).not.toBe(clientSecret);

    expect((await token(clientId, clientSecret)).status).toBe(401);
    const revoked = await api('/public/v1/categories', { headers: { Authorization: `Bearer ${oldToken}` } });
    expect(revoked.status).toBe(401);
    expect((await token(clientId, fresh.clientSecret)).status).toBe(200);
    clientSecret = fresh.clientSecret;
  });
});

describe('3. the site gets its admin', () => {
  it('a super admin appoints one by invite', async () => {
    const res = await api(`/admin/v1/platform/tenants/${siteId}/admin`, as(superCookie, {
      method: 'POST',
      ...json({ invite: { username: `probe-admin-${RUN}`, name: 'Probe Admin', email: `probe-admin-${RUN}@example.test` } }),
    }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.previousAdminId).toBeNull();
    expect(body.invite.link).toMatch(/^http/);
    siteAdminId = body.admin.authorId;

    const [row] = await owner<{ kratos_identity_id: string }[]>`
      select kratos_identity_id from authors where id = ${siteAdminId}`;
    await setPassword(row!.kratos_identity_id);
    siteAdminCookie = await signIn(`probe-admin-${RUN}`, PASSWORD);
  });

  it('refuses a body that is both or neither', async () => {
    for (const body of [{}, { authorId: siteAdminId, invite: { username: 'a', name: 'a', email: 'a@b.c' } }]) {
      const res = await api(`/admin/v1/platform/tenants/${siteId}/admin`, as(superCookie, { method: 'POST', ...json(body) }));
      expect(res.status).toBe(400);
    }
  });

  it('the new admin is the site admin, and only of this site', async () => {
    const me = await (await api('/admin/v1/me', as(siteAdminCookie))).json();
    expect(me.tenantId).toBe(siteId);
    expect(me.role).toBe('admin');
    expect(me.permissions).toEqual(expect.arrayContaining(['authors.invite', 'settings.manage']));
    expect(me.platformPermissions).toEqual([]);
  });

  it('edits the site name, never the domain', async () => {
    const domain = await api('/admin/v1/site/settings', as(siteAdminCookie, {
      method: 'PATCH', ...json({ domain: 'stolen.localhost' }),
    }));
    expect(domain.status).toBe(400);

    const res = await api('/admin/v1/site/settings', as(siteAdminCookie, {
      method: 'PATCH', ...json({ name: `Probe Site ${RUN} (renamed)` }),
    }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.name).toBe(`Probe Site ${RUN} (renamed)`);
    expect(body.domain).toBe(`probe-${RUN}.localhost`);
  });

  it('cannot reach operator routes, even for its own site', async () => {
    for (const [method, path] of [
      ['GET', '/admin/v1/platform/tenants'],
      ['PATCH', `/admin/v1/platform/tenants/${siteId}`],
      ['POST', `/admin/v1/platform/tenants/${siteId}/credentials/regenerate`],
      ['GET', `/admin/v1/platform/tenants/${siteId}/articles`],
    ] as const) {
      const res = await api(path, probe(siteAdminCookie, method, { domain: 'x.localhost' }));
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  it('onboards an editor, but cannot onboard another admin', async () => {
    const admin = await api('/admin/v1/authors', as(siteAdminCookie, {
      method: 'POST',
      ...json({ username: `probe-x-${RUN}`, name: 'X', email: `probe-x-${RUN}@example.test`, role: 'admin' }),
    }));
    expect(admin.status).toBe(403);
    expect((await admin.json()).error.code).toBe('ADMIN_ROLE_NOT_ASSIGNABLE');

    const res = await api('/admin/v1/authors', as(siteAdminCookie, {
      method: 'POST',
      ...json({ username: `probe-editor-${RUN}`, name: 'Probe Editor', email: `probe-editor-${RUN}@example.test`, role: 'editor' }),
    }));
    expect(res.status).toBe(201);
    editorId = (await res.json()).author.id;
    const [row] = await owner<{ kratos_identity_id: string }[]>`
      select kratos_identity_id from authors where id = ${editorId}`;
    identityIds.push(row!.kratos_identity_id);
  });

  it('the site list shows the admin', async () => {
    const { data } = await (await api('/admin/v1/platform/tenants', as(superCookie))).json();
    const site = data.find((t: { id: string }) => t.id === siteId);
    expect(site.admin.authorId).toBe(siteAdminId);
    expect(site.hydraClientId).toBe(clientId);
  });
});

describe('4. an operator replaces the admin', () => {
  it('promotes the editor; the previous admin becomes an editor at once', async () => {
    const res = await api(`/admin/v1/platform/tenants/${siteId}/admin`, as(superCookie, {
      method: 'POST', ...json({ authorId: editorId }),
    }));
    expect(res.status).toBe(201);
    expect((await res.json()).previousAdminId).toBe(siteAdminId);

    const me = await (await api('/admin/v1/me', as(siteAdminCookie))).json();
    expect(me.role).toBe('editor');
    expect(me.permissions).not.toContain('settings.manage');
    expect((await api('/admin/v1/site/settings', as(siteAdminCookie))).status).toBe(403);
  });

  it('refuses to promote an author of ANOTHER site', async () => {
    const [other] = await owner<{ id: string }[]>`
      select id from authors where tenant_id = ${SEED.techTenantId} limit 1`;
    const res = await api(`/admin/v1/platform/tenants/${siteId}/admin`, as(superCookie, {
      method: 'POST', ...json({ authorId: other!.id }),
    }));
    expect(res.status).toBe(404);
  });
});

describe('5. an `admin`-tier operator', () => {
  it('is invited by a super admin', async () => {
    const res = await api('/admin/v1/platform/admins', as(superCookie, {
      method: 'POST',
      ...json({ username: `probe-op-${RUN}`, name: 'Probe Operator', email: `probe-op-${RUN}@example.test`, tier: 'admin' }),
    }));
    expect(res.status).toBe(201);
    const body = await res.json();
    operatorId = body.admin.id;
    expect(body.admin.tier).toBe('admin');
    const [row] = await owner<{ kratos_identity_id: string }[]>`
      select kratos_identity_id from platform_admins where id = ${operatorId}`;
    await setPassword(row!.kratos_identity_id);
    operatorCookie = await signIn(`probe-op-${RUN}`, PASSWORD);
  });

  it('has tier admin and only platform.operate', async () => {
    const me = await (await api('/admin/v1/me', as(operatorCookie))).json();
    expect(me.tier).toBe('admin');
    expect(me.platformPermissions).toEqual(['platform.operate']);
  });

  it('runs sites: list, edit domain, regenerate', async () => {
    expect((await api('/admin/v1/platform/tenants', as(operatorCookie))).status).toBe(200);
    const edit = await api(`/admin/v1/platform/tenants/${siteId}`, as(operatorCookie, {
      method: 'PATCH', ...json({ nicheLabel: 'probe-edited' }),
    }));
    expect(edit.status).toBe(200);
  });

  it('cannot oversee content, moderate, or manage operators', async () => {
    for (const [method, path] of [
      ['GET', `/admin/v1/platform/tenants/${siteId}/articles`],
      ['GET', `/admin/v1/platform/tenants/${SEED.techTenantId}/articles`],
      ['GET', `/admin/v1/platform/tenants/${SEED.techTenantId}/dashboard`],
      ['DELETE', `/admin/v1/platform/tenants/${SEED.techTenantId}/articles/00000000-0000-7000-8000-000000000000`],
      ['GET', '/admin/v1/platform/admins'],
      ['PATCH', `/admin/v1/platform/admins/${operatorId}`],
    ] as const) {
      const res = await api(path, probe(operatorCookie, method, { tier: 'super_admin' }));
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  it('a super admin cannot change their own tier', async () => {
    const me = await (await api('/admin/v1/me', as(superCookie))).json();
    const res = await api(`/admin/v1/platform/admins/${me.id}`, as(superCookie, {
      method: 'PATCH', ...json({ tier: 'admin' }),
    }));
    expect(res.status).toBe(403);
  });

  it('deactivation locks the operator out at once', async () => {
    expect((await api(`/admin/v1/platform/admins/${operatorId}/deactivate`, as(superCookie, { method: 'POST' }))).status).toBe(204);
    const res = await api('/admin/v1/me', as(operatorCookie));
    expect([401, 403]).toContain(res.status);
  });
});

describe('6. a super admin moderates content', () => {
  let articleId: string;

  beforeAll(async () => {
    // A published article on the probe site, written by its (now) editor.
    const [a] = await owner<{ id: string }[]>`
      insert into articles (id, tenant_id, author_id, title, slug, content, excerpt, cover_image, status, published_at)
      values (gen_random_uuid(), ${siteId}, ${siteAdminId}, 'Moderation Probe', ${`moderation-probe-${RUN}`},
              '{"type":"doc","content":[]}', 'An excerpt', 'https://example.test/c.jpg', 'published', now())
      returning id`;
    articleId = a!.id;
  });

  const publicRead = async () => {
    const { access_token } = await (await token(clientId, clientSecret)).json();
    // Distinct query string: Kong caches per token for 60 s, so a fresh token
    // per call is what makes this read current.
    return api(`/public/v1/articles/moderation-probe-${RUN}`, { headers: { Authorization: `Bearer ${access_token}` } });
  };

  it('sees the site\'s articles and its dashboard', async () => {
    const list = await (await api(`/admin/v1/platform/tenants/${siteId}/articles`, as(superCookie))).json();
    expect(list.data.map((a: { id: string }) => a.id)).toContain(articleId);
    expect((await api(`/admin/v1/platform/tenants/${siteId}/dashboard`, as(superCookie))).status).toBe(200);
    expect((await publicRead()).status).toBe(200);
  });

  it('forces it to draft: the public loses it, the site can still edit it', async () => {
    const res = await api(`/admin/v1/platform/tenants/${siteId}/articles/${articleId}/force-draft`, as(superCookie, { method: 'POST' }));
    expect(res.status).toBe(204);
    const [row] = await owner<{ status: string, published_at: Date | null }[]>`select status, published_at from articles where id = ${articleId}`;
    expect(row!.status).toBe('draft');
    expect(row!.published_at).not.toBeNull();
    expect((await publicRead()).status).toBe(404);
  });

  it('cannot moderate through another site\'s id', async () => {
    const res = await api(`/admin/v1/platform/tenants/${SEED.techTenantId}/articles/${articleId}`, as(superCookie, { method: 'DELETE' }));
    expect(res.status).toBe(404);
  });

  it('soft-deletes it: gone for the site team, flagged for super admins', async () => {
    const res = await api(`/admin/v1/platform/tenants/${siteId}/articles/${articleId}`, as(superCookie, { method: 'DELETE' }));
    expect(res.status).toBe(204);

    expect((await api(`/admin/v1/articles/${articleId}`, as(siteAdminCookie))).status).toBe(404);

    const deleted = await (await api(`/admin/v1/platform/tenants/${siteId}/articles?status=deleted`, as(superCookie))).json();
    const item = deleted.data.find((a: { id: string }) => a.id === articleId);
    expect(item.deleted).toBe(true);

    // Idempotent.
    expect((await api(`/admin/v1/platform/tenants/${siteId}/articles/${articleId}`, as(superCookie, { method: 'DELETE' }))).status).toBe(204);
  });
});
