import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, sql } from 'drizzle-orm';
import postgres from 'postgres';
import * as schema from '@core/database';
import { withTenant } from '@core/database';
import { asTenantId } from '@core/shared';
import { GAMING, TECH, appUrl, ownerUrl, systemUrl } from './helpers/db';

/**
 * Database-level tenant isolation (migration 0014_row_level_security).
 *
 * These talk to Postgres directly rather than through the gateway: the property
 * under test is that the DATABASE refuses cross-tenant access even when the
 * application code asks for it. Requires the seeded local database
 * (`task db:seed:demo`).
 *
 * Every assertion compares against ground truth read as the owner, so a policy
 * that filters everything (or nothing) cannot pass by returning a plausible
 * number.
 */

const TENANT_TABLES = [
  'authors',
  'categories',
  'category_slug_redirects',
  'articles',
  'media',
  'article_views',
  'article_view_counts',
] as const;

let owner: postgres.Sql;
let app: postgres.Sql;

beforeAll(() => {
  owner = postgres(ownerUrl, { max: 2, onnotice: () => {} });
  app = postgres(appUrl(), { max: 2, onnotice: () => {} });
});

afterAll(async () => {
  await Promise.all([owner.end(), app.end()]);
});

async function ownerCount(table: string, tenantId?: string): Promise<number> {
  const [row] = tenantId
    ? await owner.unsafe(`select count(*)::int as n from ${table} where tenant_id = $1`, [tenantId])
    : await owner.unsafe(`select count(*)::int as n from ${table}`);
  return (row as unknown as { n: number }).n;
}

describe('schema guard', () => {
  it('every table with a tenant_id column has RLS enabled, forced, and a policy', async () => {
    // The net under "no default privileges": a future tenant table that forgot
    // its policy fails HERE, not in production.
    const rows = await owner<{ table: string; rls: boolean; forced: boolean; policies: number }[]>`
      select c.relname as table, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
             (select count(*)::int from pg_policies p
              where p.schemaname = 'public' and p.tablename = c.relname) as policies
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relkind = 'r'
        and exists (select 1 from information_schema.columns col
                    where col.table_schema = 'public' and col.table_name = c.relname
                      and col.column_name = 'tenant_id')
    `;
    expect(rows.map(r => r.table).sort()).toEqual([...TENANT_TABLES].sort());
    for (const r of rows) {
      expect({ table: r.table, rls: r.rls, forced: r.forced, hasPolicy: r.policies > 0 })
        .toEqual({ table: r.table, rls: true, forced: true, hasPolicy: true });
    }
  });

  it('app_tenant cannot bypass RLS', async () => {
    const [role] = await app<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
      select rolsuper, rolbypassrls from pg_roles where rolname = current_user
    `;
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
  });
});

describe('app_tenant with NO tenant set', () => {
  it('sees zero rows in every tenant table and in tenants — fails closed', async () => {
    // Ground truth first: the seed has data, so zero below is the policy.
    expect(await ownerCount('articles')).toBeGreaterThan(0);
    expect(await ownerCount('authors')).toBeGreaterThan(0);

    for (const table of [...TENANT_TABLES, 'tenants']) {
      const [row] = await app.unsafe(`select count(*)::int as n from ${table}`);
      expect({ table, n: (row as unknown as { n: number }).n }).toEqual({ table, n: 0 });
    }
  });
});

describe('app_tenant scoped to one tenant', () => {
  it('sees exactly that tenant\'s rows in every tenant table', async () => {
    const db = drizzle(app, { schema });
    for (const table of TENANT_TABLES) {
      const expected = await ownerCount(table, TECH);
      const seen = await withTenant(db, asTenantId(TECH), async (tx) => {
        const r = await tx.execute<{ n: number; foreign: number }>(
          sql.raw(`select count(*)::int as n,
                                count(*) filter (where tenant_id <> '${TECH}')::int as foreign
                         from ${table}`),
        );
        return Array.from(r)[0]!;
      });
      expect({ table, ...seen }).toEqual({ table, n: expected, foreign: 0 });
    }
  });

  it('sees only its own row in tenants', async () => {
    const db = drizzle(app, { schema });
    const ids = await withTenant(db, asTenantId(GAMING), async (tx) =>
      (await tx.select({ id: schema.tenants.id }).from(schema.tenants)).map(r => r.id));
    expect(ids).toEqual([GAMING]);
  });

  it('cannot read another tenant\'s row even when the query asks for it by id', async () => {
    const [gamingArticle] = await owner<{ id: string }[]>`
      select id from articles where tenant_id = ${GAMING} limit 1
    `;
    expect(gamingArticle).toBeDefined();

    const db = drizzle(app, { schema });
    const found = await withTenant(db, asTenantId(TECH), async (tx) =>
      tx.select().from(schema.articles).where(eq(schema.articles.id, gamingArticle!.id)));
    expect(found).toEqual([]);
  });

  it('rejects INSERT of a row belonging to another tenant', async () => {
    await expect(app.begin(async (sql) => {
      await sql`select set_config('app.tenant_id', ${TECH}, true)`;
      await sql`insert into categories (id, tenant_id, name, slug, position)
                values (gen_random_uuid(), ${GAMING}, 'rls probe', 'rls-probe', 999)`;
    })).rejects.toThrow(/row-level security/);
  });

  it('rejects UPDATE that moves a row into another tenant', async () => {
    await expect(app.begin(async (sql) => {
      await sql`select set_config('app.tenant_id', ${TECH}, true)`;
      const [row] = await sql<{ id: string }[]>`select id from categories limit 1`;
      await sql`update categories set tenant_id = ${GAMING} where id = ${row!.id}`;
    })).rejects.toThrow(/row-level security/);
  });

  it('UPDATE and DELETE cannot touch another tenant\'s rows (0 affected)', async () => {
    const [gamingCategory] = await owner<{ id: string; name: string }[]>`
      select id, name from categories where tenant_id = ${GAMING} limit 1
    `;
    const affected = await app.begin(async (sql) => {
      await sql`select set_config('app.tenant_id', ${TECH}, true)`;
      const u = await sql`update categories set name = 'hijacked' where id = ${gamingCategory!.id}`;
      const d = await sql`delete from category_slug_redirects where category_id = ${gamingCategory!.id}`;
      return { updated: u.count, deleted: d.count };
    });
    expect(affected).toEqual({ updated: 0, deleted: 0 });
    const [after] = await owner<{ name: string }[]>`
      select name from categories where id = ${gamingCategory!.id}
    `;
    expect(after!.name).toBe(gamingCategory!.name);
  });
});

describe('pooled connections', () => {
  it('the tenant does not leak to the next transaction on the same connection', async () => {
    // Pool of ONE, so the second query is guaranteed to reuse the connection
    // the scoped transaction ran on. A session-level SET would show up here.
    const single = postgres(appUrl(), { max: 1, onnotice: () => {} });
    try {
      const db = drizzle(single, { schema });
      const inside = await withTenant(db, asTenantId(TECH), async (tx) =>
        (await tx.select({ id: schema.articles.id }).from(schema.articles)).length);
      expect(inside).toBe(await ownerCount('articles', TECH));
      expect(inside).toBeGreaterThan(0);

      const [after] = await single<{ n: number }[]>`select count(*)::int as n from articles`;
      expect(after!.n).toBe(0);
    } finally {
      await single.end();
    }
  });
});

describe('resolve_author_by_identity', () => {
  it('returns ids for an identity without exposing the row', async () => {
    const [seeded] = await owner<{ id: string; tenant_id: string; kratos_identity_id: string }[]>`
      select id, tenant_id, kratos_identity_id from authors limit 1
    `;
    const rows = await app<{ author_id: string; tenant_id: string }[]>`
      select * from resolve_author_by_identity(${seeded!.kratos_identity_id}::uuid)
    `;
    expect(rows.map(r => ({ ...r }))).toEqual([
      { author_id: seeded!.id, tenant_id: seeded!.tenant_id },
    ]);
  });

  it('returns nothing for an unknown identity', async () => {
    const rows = await app`
      select * from resolve_author_by_identity('00000000-0000-0000-0000-000000000000'::uuid)
    `;
    expect(rows.length).toBe(0);
  });
});

describe('app_system', () => {
  it('sees every tenant (BYPASSRLS) — so it must stay confined to its allow-list', async () => {
    const system = postgres(systemUrl(), { max: 1, onnotice: () => {} });
    try {
      const [row] = await system<{ tenants: number }[]>`
        select count(distinct tenant_id)::int as tenants from articles
      `;
      expect(row!.tenants).toBe(
        (await owner<{ n: number }[]>`select count(distinct tenant_id)::int as n from articles`)[0]!.n,
      );
      expect(row!.tenants).toBeGreaterThanOrEqual(2);
    } finally {
      await system.end();
    }
  });

  it('cannot write outside media', async () => {
    const system = postgres(systemUrl(), { max: 1, onnotice: () => {} });
    try {
      await expect(system`update articles set title = title where false`)
        .rejects.toThrow(/permission denied/);
    } finally {
      await system.end();
    }
  });
});
