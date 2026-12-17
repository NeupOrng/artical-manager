import { sql } from 'drizzle-orm';
import type { TenantId } from '@core/shared';
import type { Database } from './database.module';

/** A transaction handle — what `withTenant` passes to its callback. */
export type TenantTx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Run `fn` with Postgres Row-Level Security scoped to `tenantId`.
 *
 * THE way tenant-scoped code reaches the database. Every tenant table carries a
 * `tenant_isolation` policy comparing `tenant_id` to `app.tenant_id`
 * (migration 0014). Outside this helper that setting is unset, and every tenant
 * table reads as EMPTY — so a repository method that forgets to use it returns
 * nothing rather than another site's rows. That is the point.
 *
 * TRANSACTION-LOCAL, AND MUST STAY THAT WAY. `set_config(..., true)` is
 * `SET LOCAL`: it ends with the transaction. A session-level `SET` would stay on
 * the pooled connection and serve the NEXT request — possibly another site's —
 * under this tenant. The pool-of-one integration test exists to catch exactly
 * that regression.
 *
 * Repositories keep their `eq(table.tenantId, tenantId)` predicates as well:
 * defence in depth, and they keep the planner on the tenant-leading indexes.
 *
 * Cost: one transaction per call (BEGIN, set_config, the query, COMMIT). Fine at
 * this platform's write-shaped, low traffic; revisit only with measurements.
 */
export async function withTenant<T>(
  db: Database,
  tenantId: TenantId,
  fn: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}
