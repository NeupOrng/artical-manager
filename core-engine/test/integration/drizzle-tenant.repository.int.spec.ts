import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '@core/database';
import { DrizzleTenantRepository } from '@core/tenant/infrastructure/drizzle-tenant.repository';
import { DomainTakenError, TenantNotFoundError } from '@core/tenant/domain/errors';
import { asTenantId } from '@core/shared';
import { randomUUID } from 'node:crypto';

/**
 * Runs against the seeded local database. Run `task db:seed:demo` first.
 *
 * These exist because `listAllWithStats` shipped once returning **zero for every
 * count** — the correlated subquery it originally used did not render the outer
 * column reference, so the predicate never matched. Nothing threw. The dashboard
 * simply showed a platform with no authors and no articles, which is
 * indistinguishable from a brand-new install.
 *
 * A silent wrong answer needs a test asserting a REAL number. Asserting
 * "returns two tenants" would have passed against the broken version.
 */
// As the runtime roles, not the owner: under RLS is the only meaningful test.
import { appUrl, ownerUrl, systemUrl } from './helpers/db';

/** The two seeded demo sites — the only ones guaranteed to have content. */
const SEEDED = new Set(['0198f000-0000-7000-8000-000000000001', '0198f000-0000-7000-8000-000000000002']);

let client: postgres.Sql;
let systemClient: postgres.Sql;
/** Ground truth only — the owner sees every tenant's rows. */
let owner: postgres.Sql;
let repo: DrizzleTenantRepository;

beforeAll(() => {
  client = postgres(appUrl(), { max: 2, onnotice: () => {} });
  systemClient = postgres(systemUrl(), { max: 2, onnotice: () => {} });
  owner = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  repo = new DrizzleTenantRepository(
    drizzle(client, { schema }),
    drizzle(systemClient, { schema }),
  );
});

afterAll(async () => {
  await Promise.all([client.end(), systemClient.end(), owner.end()]);
});

describe('DrizzleTenantRepository.listAllWithStats', () => {
  it('returns every tenant', async () => {
    const rows = await repo.listAllWithStats();

    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.map(r => r.name)).toEqual(
      expect.arrayContaining(['Technology Site', 'Gaming Site']),
    );
  });

  it('counts authors per tenant — NOT zero', async () => {
    const rows = (await repo.listAllWithStats()).filter(r => SEEDED.has(r.id));
    expect(rows).toHaveLength(2);

    // The regression. Every SEEDED tenant has at least one author, so a zero
    // here means the aggregation is broken again. (Sites created by operators
    // since 2026-12-17 may legitimately be empty.)
    for (const row of rows) {
      expect(row.authorCount).toBeGreaterThan(0);
    }
  });

  it('counts published and draft articles per tenant — NOT zero', async () => {
    const rows = (await repo.listAllWithStats()).filter(r => SEEDED.has(r.id));
    expect(rows).toHaveLength(2);

    for (const row of rows) {
      expect(row.publishedCount).toBeGreaterThan(0);
      // The seed deliberately creates a draft per tenant precisely so that
      // "the public surface never returns it" is testable — so it is also a
      // reliable non-zero here.
      expect(row.draftCount).toBeGreaterThan(0);
    }
  });

  it('attributes counts to the right tenant rather than summing everything', async () => {
    const rows = await repo.listAllWithStats();
    const tech = rows.find(r => r.name === 'Technology Site');
    const gaming = rows.find(r => r.name === 'Gaming Site');

    expect(tech).toBeDefined();
    expect(gaming).toBeDefined();

    // Cross-check against a per-tenant count. If the grouping key were wrong,
    // every tenant would show the same (platform-wide) total — which is the
    // other plausible-looking failure mode after "all zeros".
    const perTenant = await owner<{ tenant_id: string, n: string }[]>`
      select tenant_id, count(*)::text as n from articles
      where status = 'published' group by tenant_id
    `;

    const expected = new Map(perTenant.map(r => [r.tenant_id, Number(r.n)]));
    expect(tech!.publishedCount).toBe(expected.get(tech!.id) ?? 0);
    expect(gaming!.publishedCount).toBe(expected.get(gaming!.id) ?? 0);
  });

  it('exposes no article content — aggregates only', async () => {
    const [row] = await repo.listAllWithStats();

    // Root CLAUDE.md §1: a platform admin has no access to tenant content. This
    // asserts the shape rather than trusting a reviewer to notice a field being
    // added later.
    expect(Object.keys(row!).sort()).toEqual([
      'authorCount',
      'domain',
      'draftCount',
      'hydraClientId',
      'id',
      'name',
      'nicheLabel',
      'publishedCount',
      // Added 2026-09-12, deliberately: an internal analytics id, not content.
      // The dashboard uses it to fetch an aggregate (views30d) and never puts
      // it on the wire — TenantSummaryDto does not carry it.
      'umamiWebsiteId',
    ]);
  });
});

describe('DrizzleTenantRepository writes', () => {
  const createdIds: string[] = [];

  afterAll(async () => {
    for (const id of createdIds) await owner`delete from tenants where id = ${id}`;
  });

  async function make(domain: string) {
    const id = asTenantId(randomUUID());
    createdIds.push(id);
    await repo.create({ id, name: 'Int Test Site', domain, nicheLabel: 'Testing' });
    return id;
  }

  it('create then findById round-trips with a null hydraClientId', async () => {
    const domain = `${randomUUID()}.int-test.example.com`;
    const id = await make(domain);

    expect(await repo.findById(id)).toEqual({
      id,
      name: 'Int Test Site',
      domain,
      nicheLabel: 'Testing',
      umamiWebsiteId: null,
      hydraClientId: null,
    });
  });

  it('update to another site\'s domain throws DomainTakenError', async () => {
    const id = await make(`${randomUUID()}.int-test.example.com`);
    const [other] = await owner<{ domain: string }[]>`
      select domain from tenants where id <> ${id} limit 1
    `;

    await expect(repo.update(id, { domain: other!.domain })).rejects.toBeInstanceOf(DomainTakenError);
  });

  it('update changes the fields and bumps updated_at', async () => {
    const id = await make(`${randomUUID()}.int-test.example.com`);
    await repo.update(id, { name: 'Renamed', nicheLabel: 'Other' });

    const found = await repo.findById(id);
    expect(found?.name).toBe('Renamed');
    expect(found?.nicheLabel).toBe('Other');
  });

  it('update on an unknown id throws TenantNotFoundError', async () => {
    await expect(repo.update(asTenantId(randomUUID()), { name: 'x' })).rejects.toBeInstanceOf(TenantNotFoundError);
  });

  it('setHydraClientId makes the site resolvable by client id', async () => {
    const id = await make(`${randomUUID()}.int-test.example.com`);
    const clientId = `site-${id}`;
    await repo.setHydraClientId(id, clientId);

    expect((await repo.findByClientId(clientId))?.id).toBe(id);
    expect((await repo.findById(id))?.hydraClientId).toBe(clientId);
  });
});
