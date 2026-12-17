import { Inject, Injectable } from '@nestjs/common';
import { eq, isNull, sql } from 'drizzle-orm';
import {
  DATABASE,
  SYSTEM_DATABASE,
  type Database,
  tenants,
  authors,
  articles,
  withTenant,
} from '@core/database';
import { asTenantId, type TenantId } from '@core/shared';
import type { Tenant } from '../domain/tenant';
import { DomainTakenError, TenantNotFoundError } from '../domain/errors';
import type { TenantRepository, TenantWithStats } from '../application/ports';

@Injectable()
export class DrizzleTenantRepository implements TenantRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SYSTEM_DATABASE) private readonly systemDb: Database,
  ) {}

  async findById(tenantId: TenantId): Promise<Tenant | null> {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);

      if (!row) return null;

      return {
        id: asTenantId(row.id),
        name: row.name,
        domain: row.domain,
        nicheLabel: row.nicheLabel,
        umamiWebsiteId: row.umamiWebsiteId,
        hydraClientId: row.hydraClientId,
      };
    });
  }

  async findByClientId(clientId: string): Promise<Tenant | null> {
    const rows = await this.db.execute<{ id: string | null }>(
      sql`select resolve_tenant_by_client(${clientId}) as id`,
    );
    const id = rows[0]?.id;
    return id ? this.findById(asTenantId(id)) : null;
  }

  async listAllWithStats(): Promise<TenantWithStats[]> {
    // Three grouped queries merged in memory, rather than one query with
    // correlated subqueries or joins.
    //
    // NOT a join: two one-to-many joins off `tenants` multiply against each
    // other — a tenant with 3 authors and 10 articles yields 30 rows, and both
    // counts come back inflated in a way that looks plausible until checked.
    //
    // NOT correlated subqueries either, learned the hard way: interpolating
    // `${tenants.id}` into a sql`` template inside a select field does not
    // render as an outer-column reference, so the predicate never matches and
    // every count comes back 0 — a silent wrong answer, not an error.
    //
    // Three round trips is the right trade at this cardinality: the caller is a
    // platform admin looking at a handful of tenants, and each query here is
    // trivially checkable against psql.
    //
    // AGGREGATES ONLY. No titles, no slugs, no excerpts — see the port for why
    // that boundary is the design rather than an omission.
    // SYSTEM_DATABASE: platform aggregates across every tenant; there is no
    // tenant to scope by. app_system bypasses RLS; see database.module.ts.
    const [tenantRows, authorCounts, articleCounts] = await Promise.all([
      this.systemDb
        .select({
          id: tenants.id,
          name: tenants.name,
          domain: tenants.domain,
          nicheLabel: tenants.nicheLabel,
          umamiWebsiteId: tenants.umamiWebsiteId,
          hydraClientId: tenants.hydraClientId,
        })
        .from(tenants)
        .orderBy(tenants.name),

      this.systemDb
        .select({
          tenantId: authors.tenantId,
          count: sql<number>`count(*)::int`,
        })
        .from(authors)
        .groupBy(authors.tenantId),

      this.systemDb
        .select({
          tenantId: articles.tenantId,
          status: articles.status,
          count: sql<number>`count(*)::int`,
        })
        .from(articles)
        .where(isNull(articles.deletedAt))
        .groupBy(articles.tenantId, articles.status),
    ]);

    const authorsByTenant = new Map(
      authorCounts.map(r => [r.tenantId, r.count]),
    );
    // Keyed on tenant AND status together, so a tenant with only drafts does
    // not accidentally read another tenant's published count.
    const articlesByTenantStatus = new Map(
      articleCounts.map(r => [`${r.tenantId}:${r.status}`, r.count]),
    );

    return tenantRows.map(row => ({
      id: asTenantId(row.id),
      name: row.name,
      domain: row.domain,
      nicheLabel: row.nicheLabel,
      // A tenant with no authors or no articles has no row in the grouped
      // results at all — absent means zero here, which is why these default
      // rather than assuming a row exists.
      authorCount: authorsByTenant.get(row.id) ?? 0,
      publishedCount: articlesByTenantStatus.get(`${row.id}:published`) ?? 0,
      draftCount: articlesByTenantStatus.get(`${row.id}:draft`) ?? 0,
      umamiWebsiteId: row.umamiWebsiteId,
      hydraClientId: row.hydraClientId,
    }));
  }

  async create(tenant: { id: TenantId; name: string; domain: string; nicheLabel: string }): Promise<void> {
    try {
      await withTenant(this.db, tenant.id, async (tx) => {
        await tx.insert(tenants).values(tenant);
      });
    }
    catch (error) {
      throw translateDomainConflict(error, tenant.domain);
    }
  }

  async update(
    tenantId: TenantId,
    changes: { name?: string; domain?: string; nicheLabel?: string },
  ): Promise<void> {
    let updated: { id: string }[];
    try {
      updated = await withTenant(this.db, tenantId, tx =>
        tx
          .update(tenants)
          .set({ ...changes, updatedAt: new Date() })
          .where(eq(tenants.id, tenantId))
          .returning({ id: tenants.id }),
      );
    }
    catch (error) {
      throw translateDomainConflict(error, changes.domain ?? '');
    }
    if (updated.length === 0) throw new TenantNotFoundError(tenantId);
  }

  async setHydraClientId(tenantId: TenantId, clientId: string | null): Promise<void> {
    const updated = await withTenant(this.db, tenantId, tx =>
      tx
        .update(tenants)
        .set({ hydraClientId: clientId, updatedAt: new Date() })
        .where(eq(tenants.id, tenantId))
        .returning({ id: tenants.id }),
    );
    if (updated.length === 0) throw new TenantNotFoundError(tenantId);
  }
}

/** Postgres 23505 on the domain constraint → DomainTakenError; anything else is returned as-is. */
function translateDomainConflict(error: unknown, domain: string): unknown {
  for (let e: unknown = error, depth = 0; e && depth < 3; depth++) {
    const err = e as { code?: string; constraint_name?: string; cause?: unknown };
    if (err.code === '23505' && err.constraint_name === 'tenants_domain_unique') {
      return new DomainTakenError(domain);
    }
    e = err.cause;
  }
  return error;
}
