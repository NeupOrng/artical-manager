# Tenant isolation

The most important invariant in this codebase. A leak here is a cross-customer data
breach, not a bug. Read before writing any query.

## Where isolation is enforced

**The data layer — twice.** Not the UI, not the gateway, not a middleware that
"usually" runs.

1. **Postgres Row-Level Security** (since 2026-12-17, migration
   `0014_row_level_security`). The API and worker connect as `app_tenant`, and
   every tenant table refuses rows whose `tenant_id` is not the transaction's
   `app.tenant_id`. A query that forgets its predicate returns **nothing**, not
   another site's rows. See "Row-Level Security" below.
2. **Every repository method takes `tenant_id` and every query filters on it.**
   Still required: defence in depth, and it keeps the planner on the
   tenant-leading indexes.

The UI and the gateway are conveniences. The database is the control.

## Repository signature rule

```ts
// Correct
findBySlug(tenantId: TenantId, slug: string): Promise<Article | null>
list(tenantId: TenantId, filter: ArticleFilter): Promise<Article[]>
save(tenantId: TenantId, article: Article): Promise<void>

// Wrong — optional means "omitted by accident compiles fine"
findBySlug(slug: string, tenantId?: TenantId)

// Wrong — buried in an options bag is easy to forget
findBySlug({ slug, tenantId })
```

`tenantId` is **first and required**, always. This makes an unscoped call a compile
error rather than a silent full-table read.

## Branded type

```ts
// libs/shared/src/types/ids.ts
export type TenantId = string & { readonly __brand: 'TenantId' }
```

A bare `string` cannot be passed where a `TenantId` is expected, so an `articleId`
or a user-supplied value can't slide into the tenant slot.

## Query rule

Every Drizzle query touching `authors`, `articles`, `categories`, or `media`
includes the tenant predicate:

```ts
await db.select().from(articles)
  .where(and(
    eq(articles.tenantId, tenantId),   // never optional
    eq(articles.slug, slug),
  ))
```

No exceptions — including lookups that seem unable to collide. **Slugs collide
across tenants by design**: both sites may publish `/best-laptops-2026`. A query by
slug alone returns the wrong tenant's article, and it will look like it works right
up until it doesn't.

Joins scope every joined table, not just the root one.

## Where tenantId comes from

Only from the resolved `AuthorContext` (admin routes) or the tenant API key mapped
by Kong (public routes). Never from a request body, query param, path segment, or
client-settable header. See `auth-request-flow.md`.

## Cross-tenant access returns 404

Not 403. A 403 confirms the resource exists, which leaks the existence of another
tenant's content. Fetch scoped by tenant; if nothing comes back, it's a 404 —
naturally and without a special case.

## Database-level backstop

Add a composite index and a unique constraint that carry `tenant_id` as the leading
column:

```sql
UNIQUE (tenant_id, slug)          -- not UNIQUE (slug)
INDEX  (tenant_id, status, published_at DESC)
```

The unique constraint is a correctness guard as much as a performance one — a global
unique on `slug` would let one tenant's publishing block another's.

## Row-Level Security

Decided 2026-12-17 (`docs/proposals/multi-tenant-onboarding.md` §6a).

**Roles.**

| Role | Who | RLS |
|---|---|---|
| migration user (`DATABASE_URL`) | `db:migrate`, seeds, integration-test fixtures | owns the tables — **never used by the running apps** |
| `app_tenant` (`APP_DATABASE_URL`) | every API request; every tenant-scoped worker write | enforced |
| `app_system` (`SYSTEM_DATABASE_URL`) | the `SYSTEM_DATABASE` token only | `BYPASSRLS` |

The roles are created by the migration, without a password. `migrate.ts` sets
`LOGIN PASSWORD` from `DB_APP_PASSWORD` / `DB_SYSTEM_PASSWORD` on every run, so
rotating a password means changing the env and re-running migrate.
**The API refuses to boot** if `APP_DATABASE_URL` connects as a superuser, a
`BYPASSRLS` role, or the table owner. Any of those makes every policy a silent
no-op.

**Policy.** On each of `authors`, `categories`, `category_slug_redirects`,
`articles`, `media`, `article_views`, `article_view_counts`: `ENABLE` + `FORCE`,
with `tenant_id = app_current_tenant_id()` for both `USING` and `WITH CHECK`.
`tenants` lets a tenant see only its own row. `platform_admins` has no
`tenant_id` and no RLS.

**`withTenant(db, tenantId, tx => …)`** (`@core/database`) is the only way
tenant-scoped code reaches the database. It runs the callback in a transaction
after `set_config('app.tenant_id', …, true)`. Rules:

- **Transaction-local, always.** A session-level `SET` would stay on the pooled
  connection and serve the next request under this tenant. The pool-of-one test
  in `row-level-security.int.spec.ts` guards this.
- **Every query of a method goes inside ONE callback, on `tx`.** A query on
  `this.db` outside it sees zero rows, silently. Don't call another repository
  method from inside a callback: it opens a second transaction on a second
  connection.
- **Unset tenant = zero rows, not an error.** `app_current_tenant_id()` uses
  `NULLIF(current_setting(...), '')`: once a custom setting has been used on a
  connection, it reads back as `''`, not NULL.

**Resolving who before which tenant.** `PrincipalGuard` has a Kratos identity,
not a tenant. `resolve_author_by_identity(uuid)` is a `SECURITY DEFINER`
function that returns only `(author_id, tenant_id)`. The repository then loads
the row inside `withTenant`.

**`SYSTEM_DATABASE` — the allow-list.** It bypasses RLS, so every use is a
design decision:

| Method | Why it is cross-tenant |
|---|---|
| `MediaRepository.claimPending`, `reclaimStuck` | the worker sweep has no tenant until it claims a row |
| `TenantRepository.listAllWithStats` | platform aggregates; counts only, no content |

`libs/database/src/system-database-usage.spec.ts` fails if `SYSTEM_DATABASE`
appears anywhere else. To add a use, add it to that list **and** to this table,
with the reason.

**Adding a tenant table.** There are no default privileges, so a new table is
unreachable by the apps until a migration grants it. That fails closed. In the
same migration: `GRANT` to `app_tenant`, `ENABLE` + `FORCE` RLS, and the
`tenant_isolation` policy. The schema-guard test fails until all three exist.

## Testing requirement

**Repository integration tests connect as `app_tenant`** (`appUrl()` in
`test/integration/helpers/db.ts`), never as the owner. The owner bypasses RLS
and would prove nothing. Use the owner only for fixtures and ground-truth
counts.

**Every repository method gets a test that proves it filters by tenant.** The shape:

1. seed the same slug/id under tenant A and tenant B
2. query as tenant A
3. assert tenant B's row is not returned

A repository method merged without this test is an incomplete change. This is the
one place where test coverage is mandatory rather than judgment.

Also worth having: a test that lists every table with a `tenant_id` column and
asserts each has a corresponding repository whose methods all require it — cheap
protection against a new table being added without wiring.

## Related

- `auth-request-flow.md` — how `tenantId` is resolved
- `api-conventions.md` — 404-not-403, public/admin split
- `database-and-migrations.md` — schema conventions
