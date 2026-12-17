import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { api, signIn, SEED } from './helpers/session';
import { ownerUrl } from './helpers/db';

/**
 * Keto as the permission authority (decided 2026-12-17), exercised end to end
 * through Kong → Oathkeeper → API → Keto. Requires `task dev`, the demo seed and
 * `task keto:backfill`.
 *
 * These assert what unit tests with fakes cannot: that the real tuples, the
 * real OPL model and the real guards agree.
 */

const KETO_READ = process.env.KETO_READ_URL ?? 'http://localhost:4466';
const KETO_WRITE = process.env.KETO_WRITE_URL ?? 'http://localhost:4467';

const contributorTuple = (authorId: string) => ({
  namespace: 'Tenant',
  object: SEED.techTenantId,
  relation: 'contributors',
  subject_set: { namespace: 'Author', object: authorId, relation: '' },
});

async function ketoPatch(action: 'insert' | 'delete', tuple: object): Promise<void> {
  const res = await fetch(`${KETO_WRITE}/admin/relation-tuples`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify([{ action, relation_tuple: tuple }]),
  });
  if (!res.ok) throw new Error(`keto patch ${action} → ${res.status}`);
}

let owner: postgres.Sql;
let contributorId: string;
let adminCookie: string;
let contributorCookie: string;
let operatorCookie: string;

beforeAll(async () => {
  owner = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  const [row] = await owner<{ id: string }[]>`
    select id from authors where username = ${SEED.techContributor} and tenant_id = ${SEED.techTenantId}
  `;
  contributorId = row!.id;
  adminCookie = await signIn(SEED.techAuthor);
  contributorCookie = await signIn(SEED.techContributor);
  operatorCookie = await signIn(
    process.env.SUPER_ADMIN_USERNAME ?? 'superadmin',
    process.env.SUPER_ADMIN_PASSWORD,
  );
});

afterAll(async () => {
  // Whatever a test did, the contributor ends as a contributor.
  await ketoPatch('insert', contributorTuple(contributorId));
  await owner.end();
});

describe('/me reports what Keto grants', () => {
  it('site admin: every tenant permission, no platform permissions', async () => {
    const me = await (await api('/admin/v1/me', { cookie: adminCookie })).json();
    expect(me.role).toBe('admin');
    expect(me.permissions).toEqual(expect.arrayContaining([
      'articles.publish', 'authors.invite', 'settings.manage',
    ]));
    expect(me.platformPermissions).toEqual([]);
    expect(me.tier).toBeNull();
  });

  it('contributor: may write, may not publish or manage people or settings', async () => {
    const me = await (await api('/admin/v1/me', { cookie: contributorCookie })).json();
    expect(me.role).toBe('contributor');
    expect(me.permissions).toContain('articles.write');
    expect(me.permissions).not.toContain('articles.publish');
    expect(me.permissions).not.toContain('authors.invite');
    expect(me.permissions).not.toContain('settings.manage');
  });

  it('super admin: tier and all three platform permissions, no tenant ones', async () => {
    const me = await (await api('/admin/v1/me', { cookie: operatorCookie })).json();
    expect(me.kind).toBe('platform-admin');
    expect(me.tier).toBe('super_admin');
    expect([...me.platformPermissions].sort()).toEqual(
      ['platform.manage_platform_admins', 'platform.operate', 'platform.oversee_content'],
    );
    expect(me.permissions).toEqual([]);
  });
});

describe('the one-admin rule at site level', () => {
  it('a site admin cannot invite another admin', async () => {
    const res = await api('/admin/v1/authors', {
      method: 'POST',
      cookie: adminCookie,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: `keto-probe-${Date.now()}`,
        name: 'Probe',
        email: `probe-${Date.now()}@example.test`,
        role: 'admin',
      }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('ADMIN_ROLE_NOT_ASSIGNABLE');
  });

  it('a site admin cannot demote themselves', async () => {
    const [self] = await owner<{ id: string }[]>`
      select id from authors where username = ${SEED.techAuthor}
    `;
    const res = await api(`/admin/v1/authors/${self!.id}`, {
      method: 'PATCH',
      cookie: adminCookie,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role: 'editor' }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('ADMIN_ROLE_NOT_ASSIGNABLE');

    const me = await (await api('/admin/v1/me', { cookie: adminCookie })).json();
    expect(me.role).toBe('admin');
  });
});

describe('the role is read from Keto on every request', () => {
  it('removing the tuple refuses the very next request with NO_ROLE; restoring it restores access', async () => {
    await ketoPatch('delete', contributorTuple(contributorId));
    try {
      const refused = await api('/admin/v1/me', { cookie: contributorCookie });
      expect(refused.status).toBe(403);
      // Guard refusals carry `code` at the top level ({ code, message }), unlike
      // domain errors ({ error: { code } }) — a known inconsistency, same as
      // ACCOUNT_DEACTIVATED. Asserted as it is.
      expect((await refused.json()).code).toBe('NO_ROLE');
    }
    finally {
      await ketoPatch('insert', contributorTuple(contributorId));
    }
    const restored = await api('/admin/v1/me', { cookie: contributorCookie });
    expect(restored.status).toBe(200);
    expect((await restored.json()).role).toBe('contributor');
  });

  it('the admin sees the role from Keto on the Authors page', async () => {
    const res = await api('/admin/v1/authors', { cookie: adminCookie });
    const { data } = await res.json() as { data: { username: string; role: string | null }[] };
    const byName = Object.fromEntries(data.map(a => [a.username, a.role]));
    expect(byName[SEED.techAuthor]).toBe('admin');
    expect(byName[SEED.techContributor]).toBe('contributor');
  });
});

describe('Keto holds exactly one admin per site', () => {
  it.each([SEED.techTenantId, SEED.gamingTenantId])('%s', async (tenantId) => {
    const res = await fetch(
      `${KETO_READ}/relation-tuples?namespace=Tenant&object=${tenantId}&relation=admin`,
    );
    const body = await res.json() as { relation_tuples: unknown[] };
    expect(body.relation_tuples).toHaveLength(1);
  });
});
