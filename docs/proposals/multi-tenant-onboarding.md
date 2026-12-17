# Proposal — Multi-tenant onboarding, Keto permissions, Hydra site credentials

Status: **draft for sign-off** (2026-12-17). Nothing here is built.

Once built, the docs listed in §10 become the source of truth and this file is
kept as history.

---

## 1. What is being asked

1. Platform operators create new sites (tenants) from the backoffice.
2. Each site gets a **client ID + secret**. The site's server uses them to call
   the content API, and **Hydra** verifies them.
3. Each site has **exactly one site admin**. A platform operator appoints them.
4. The site admin onboards their own authors and manages their own site's
   settings — never another site's.
5. Permissions and roles move to **Ory Keto** as the authority.
6. A **super admin** can see any site's content and activity. They cannot edit
   it, but can force an article back to draft or soft-delete it.

## 2. Decisions this reverses — to be recorded in root CLAUDE.md

| Was | Becomes (decided 2026-12-17) |
|---|---|
| §2/§5: Hydra and Keto configured, not in the request path, not started by default (`ory-extra` profile) | Both always run. **Keto is the permission authority. Hydra issues site-to-API tokens.** The backoffice login stays a Kratos session; Hydra is **not** used for browser login. |
| §5: "a platform admin has no access to any tenant's content" | Still true for **platform admins**. **Super admins** may read any site's content, one named site at a time, and may force-draft or soft-delete. They may not edit. |
| §5: a platform principal carries no role | Platform principals have a **tier** (`super_admin` or `admin`), held in Keto. |
| Roles live in `authors.role` | Roles live in **Keto only**. `authors.role` is dropped once Keto is backfilled. |
| Sites authenticate with a static Kong key (`X-Tenant-Key`), one consumer per site in `kong.template.yml` | OAuth2 client credentials from Hydra. Kong's consumers and `key-auth` are removed. |
| Several admins per site allowed | **Exactly one** site admin per site. |
| §6/§7: isolation is a `tenant_id` predicate in every repository | **Also enforced by Postgres**: Row-Level Security with `FORCE`; the API runs as a non-superuser role (§6a) |

The cost is memory: Hydra and Keto become always-on on the 2 GB VPS. Each is
expected to use 30–80 MB, against about 1 GB measured today. **This will be
measured on the local stack before the change is called done**, and the number
goes into `docs/deployment.md`.

## 3. Principals and what each may do

| | Create site; edit domain; appoint or replace site admin; regenerate site secret | Manage platform admins | Read any site's content and dashboard; force-draft; soft-delete | Edit own site's name and niche label | Invite, edit, deactivate authors |
|---|---|---|---|---|---|
| **Super admin** (`platform_admins`, tier `super_admin`) | ✓ | ✓ | ✓ | ✓ (any site) | appoint the site admin only |
| **Platform admin** (`platform_admins`, tier `admin`) | ✓ | ✗ | ✗ | ✓ (any site) | appoint the site admin only |
| **Site admin** (`authors`, one per site) | ✗ | ✗ | own site only, full editorial rights as today | ✓ own site | ✓ editors and contributors, own site |
| **Editor** | ✗ | ✗ | own site, as today | ✗ | ✗ |
| **Contributor** | ✗ | ✗ | own site, as today | ✗ | ✗ |

**A super admin is also a platform admin.** The Keto model expresses that, so
the rule isn't repeated in code.

**Site admins cannot invite another admin.** The `admin` role can only be granted
through the platform surface (`appoint site admin`). Appointing a new admin
**demotes the previous one to editor** in one atomic Keto write.

## 4. Keto model (OPL)

Keto v0.12 supports the Ory Permission Language. A new file,
`infrastructure/ory/keto/namespaces.keto.ts`, replaces the numbered namespaces
in `keto.yml`. Nothing reads Keto today, so renaming them is free.

```ts
import { Namespace, Context } from '@ory/keto-namespace-types'

class PlatformAdmin implements Namespace {}
class Author implements Namespace {}

class Platform implements Namespace {
  related: {
    super_admins: PlatformAdmin[]
    admins: PlatformAdmin[]
  }
  permits = {
    // every super admin is also a platform admin
    operate: (ctx: Context) =>
      this.related.admins.includes(ctx.subject) ||
      this.related.super_admins.includes(ctx.subject),
    manage_platform_admins: (ctx: Context) =>
      this.related.super_admins.includes(ctx.subject),
    oversee_content: (ctx: Context) =>
      this.related.super_admins.includes(ctx.subject),
  }
}

class Tenant implements Namespace {
  related: {
    platform: Platform[]
    admin: Author[]          // exactly one — enforced by the use case, see §4.2
    editors: Author[]
    contributors: Author[]
  }
  permits = {
    // operator-only
    create_or_edit_domain: (ctx: Context) => this.related.platform.traverse(p => p.permits.operate(ctx)),
    appoint_admin:         (ctx: Context) => this.related.platform.traverse(p => p.permits.operate(ctx)),
    manage_credentials:    (ctx: Context) => this.related.platform.traverse(p => p.permits.operate(ctx)),
    moderate:              (ctx: Context) => this.related.platform.traverse(p => p.permits.oversee_content(ctx)),
    oversee:               (ctx: Context) => this.related.platform.traverse(p => p.permits.oversee_content(ctx)),

    // site admin or operator
    manage_settings: (ctx: Context) =>
      this.related.admin.includes(ctx.subject) ||
      this.related.platform.traverse(p => p.permits.operate(ctx)),

    // the 14 existing permissions, same ladder as permissions.ts today
    authors_manage:    (ctx: Context) => this.related.admin.includes(ctx.subject),
    articles_publish:  (ctx: Context) => this.permits.authors_manage(ctx) || this.related.editors.includes(ctx.subject),
    articles_write:    (ctx: Context) => this.permits.articles_publish(ctx) || this.related.contributors.includes(ctx.subject),
    // …one permit per existing Permission, mapped 1:1
  }
}
```

### 4.1 Subjects and tuples

- The subjects are `Author:<authors.id>` and `PlatformAdmin:<platform_admins.id>`.
  They are **not** Kratos identity ids. The principal guard already resolves
  the row, and row ids are what the rest of the system uses.
- Every tenant has `Tenant:<id>#platform@Platform:main`, written when the tenant
  is created.
- **Postgres still owns membership and active state**: `authors.tenant_id`,
  `deactivated_at`, `platform_admins.is_active`. Keto owns **what you may do**.
  Tenant isolation does not change: repositories still require a `TenantId`,
  and a foreign id is still a 404.
- **There is no `Article` namespace yet.** No permission today depends on
  *which* article (the contributor "mine" scope is a query filter, not a
  permission). It gets added in the same change as the first per-article rule.
  Writing a relation nothing checks is how a model drifts.

### 4.2 Writes and failure handling

- **The one-admin rule:** `appointSiteAdmin` sends one Keto `PATCH
  /admin/relation-tuples` that deletes the old `admin` tuple, inserts the
  old admin as `editors`, and inserts the new `admin`. Keto applies a patch
  atomically. An integration test asserts that a site never has two admins.
- **Invites** (Kratos identity → `authors` row → Keto tuple) cannot be one
  transaction across three stores. The order is chosen so that a failure
  **fails closed**: an author row with no tuple can sign in but has no
  permissions. The authors page shows them as "no role" so an admin can retry.
  This mirrors how today's Kratos + row invite already behaves.
- **Backfill:** a one-off task (`task keto:backfill`) writes tuples from the
  existing `authors.role` and `platform_admins` rows. It is idempotent and runs
  before the column is dropped. The two seeded sites have exactly one admin
  each, so nothing needs cleaning up.
- **Checks:** the `PermissionChecker` port is already async and already the one
  place that decides. A `KetoPermissionChecker` replaces
  `RolePermissionChecker`, so endpoints and decorators don't change.
  `PermissionSubject` loses `role` and gains a principal kind. The `@Roles` /
  `@PlatformAdminOnly` decorators become named permissions on the same guard.

### 4.3 Reading roles back

The authors list shows each author's role. It comes from Keto's list API: three
calls per site (admin, editors, contributors), merged with the Postgres rows.
The `/me` endpoint does the same for the signed-in user. The backoffice nav uses
it to decide what to show, but the API stays the control.

## 5. Hydra — site-to-API credentials

```
site server ── client_id + secret ──▶ Kong /oauth2/token ─▶ Hydra public :4444   → access token (opaque, 30 min)
site server ── Authorization: Bearer ▶ Kong /public/v1/* ─▶ Oathkeeper ─ introspect ─▶ Hydra admin :4445
                                                               │
                                                               └─▶ NestJS  (X-OAuth-Client-Id)
```

- **Kong can't verify a Hydra token itself.** Kong's `openid-connect` and
  `oauth2-introspection` plugins are Enterprise-only (§5). The public route goes
  through **Oathkeeper**, as the admin route already does. Oathkeeper's
  `oauth2_introspection` authenticator, already written at `enabled: false`, is
  switched on for a new `/public/v1/<.*>` rule. Its introspection cache is on
  (TTL ≤ token TTL), so Hydra isn't called on every read.
- **Only `/oauth2/token` of Hydra's public port goes through Kong.** The admin
  port (4445) stays internal: anything that reaches it can mint tokens.
- **One Hydra client per site**, created when the site is created:
  - `grant_types: [client_credentials]`
  - `token_endpoint_auth_method: client_secret_basic`
  - scopes `public.read public.views`
- **NestJS resolves the site from the client ID**, via a new
  `tenants.hydra_client_id` column (unique). Oathkeeper sets `X-OAuth-Client-Id`
  from the token's subject. **Kong strips that header on the way in**, the same
  rule as `X-Kratos-Identity-Id`, and a forged-header Bruno test is added. The
  tenant id is **never** put in the token (§5).
- **Regenerating a secret** (platform operators only) replaces it in Hydra and
  shows the new one once. The old secret stops working at once, and existing
  tokens are revoked. **The site can't load articles until it is redeployed with
  the new secret.** The UI says so before you confirm. There is one client per
  site; zero-downtime rotation (two clients) is not built.
- **Sites:** `server/utils/publicApi.ts` in both sites fetches a token with the
  client credentials, caches it in memory until shortly before it expires, and
  retries once on a 401. `NUXT_TENANT_KEY` becomes
  `NUXT_API_CLIENT_ID` + `NUXT_API_CLIENT_SECRET`. The sites aren't deployed,
  so this switch is cheap now.
- **Kong after the change:**
  - the `consumers:` block, `key-auth`, and the `TECH_/GAMING_TENANT_KEY`
    variables are removed
  - rate limiting moves from `limit_by: consumer` to `limit_by: header` on
    `Authorization`
  - the proxy cache varies on `Authorization`, so a cached body is never shared
    between sites. Kong's cache answers before Oathkeeper, so an
    already-cached body can be served to a revoked token until it expires. The
    cache TTL stays short and this is written down.
- **Hydra config:** `urls.self.issuer` becomes the real public URL per
  environment; the login/consent URLs stay unused.

## 6. Schema changes (one migration each, reviewed by the director)

| Change | Why |
|---|---|
| `tenants.hydra_client_id text UNIQUE NULL` | Site resolution from the token subject. Nullable for the moment between creating the row and creating the client. |
| `articles.deleted_at timestamptz NULL`, `articles.deleted_by_platform_admin_id uuid NULL` (FK → `platform_admins`, `ON DELETE SET NULL`) | Super-admin soft delete, recording who did it. |
| `articles` slug unique index becomes partial `WHERE deleted_at IS NULL` | A soft-deleted article frees its slug. |
| `authors.role` dropped, **in a second migration**, after the Keto backfill is verified | Keto becomes the single source of truth. |

**Every article query excludes `deleted_at IS NOT NULL`**: the public API, the
admin API, the dashboard and the view counters. This is the riskiest part of the
change; the tenant-isolation and public-draft tests get soft-delete cases.
`core-engine/docs/data-model.md` is updated in the same change (§7).

## 6a. Database-level isolation — Postgres Row-Level Security

Today, isolation is a `WHERE tenant_id = …` that every repository method
remembers to write. Going forward, **Postgres refuses the cross-tenant read or
write itself**, so a forgotten predicate returns nothing instead of another
site's rows. The `WHERE` clauses **stay**: they are defence in depth, and they
keep query plans on the tenant-leading indexes.

### Why RLS, not a schema or database per site

| Option | Verdict |
|---|---|
| **Row-Level Security on the shared tables** | **Chosen.** A new site is still one row. One migration path. Fits the 2 GB VPS. Drizzle 0.44 declares policies in the schema (`pgPolicy`, `pgRole`), so they're reviewed in the generated SQL like any other change. |
| Schema per site | Every migration runs N times. Platform aggregates become N-way `UNION`s. Creating a site becomes DDL at runtime, from the API. |
| Database per site | One connection pool per site on a 2 GB VPS, and backups multiplied. Rejected. |

### Roles — the precondition

**Found 2026-12-17:** `api` and `worker` connect as `POSTGRES_USER`, a
superuser. **Superusers and table owners bypass RLS**, so policies alone would
change nothing. Three roles, created by `db-init` / a migration:

| Role | Used by | Bypasses RLS |
|---|---|---|
| `app_owner` | migrations and seeds only; owns the tables | yes (owner), never used at runtime |
| `app_tenant` | the API, for every request | **no**. RLS is `FORCE`d on every tenant table. |
| `app_system` | the worker's cross-tenant claim (`MediaRepository.claimPending`) and the platform aggregate counts (`TenantRepository.listAllWithStats`) | `BYPASSRLS`, so each use of it is an explicit, named exception |

`app_system` only reaches code through a separate injection token
(`SYSTEM_DATABASE`), never `DATABASE`. Those are exactly the two documented
"deliberately not tenant-scoped" methods today, so nothing new becomes
cross-tenant. A unit-level lint check (a test that greps imports) asserts
`SYSTEM_DATABASE` is used only in those two files.

The Ory services and Umami keep their own databases and are unaffected.
`DB_USER` / `DB_PASSWORD` split into `DB_APP_USER`, `DB_SYSTEM_USER` and the
migration user. The managed-Postgres escape hatch (§4) still works, since RLS is
plain Postgres.

### Policies

On every table that carries `tenant_id` (`authors`, `categories`,
`category_slug_redirects`, `articles`, `media`, `article_views`,
`article_view_counts`):

```sql
ALTER TABLE articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE articles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON articles
  TO app_tenant
  USING      (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
```

- **It fails closed.** With no `app.tenant_id` set, `current_setting(…, true)`
  is NULL, the comparison is never true, and you get **zero rows, not an
  error**. A path that forgets to set the site sees nothing.
- **`WITH CHECK`** means writing a row under another site's id is rejected by
  Postgres, not just filtered.
- **`tenants`:** `app_tenant` may read only its own row (`id = app.tenant_id`).
  Creating and listing sites goes through the platform surface (below).
- **`platform_admins`** has no `tenant_id` and no RLS. `app_tenant` gets
  `SELECT` only, which the principal guard needs.

### Setting the site per request

```ts
// libs/database — the ONLY way tenant-scoped code reaches the database
withTenant<T>(tenantId: TenantId, fn: (tx: Database) => Promise<T>): Promise<T>
//  = db.transaction(async tx => {
//      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
//      return fn(tx);
//    })
```

- **It is transaction-local (`set_config(…, true)` = `SET LOCAL`) and must stay
  that way.** A session-level `SET` stays on a pooled connection and serves the
  next request under the previous site. This is the trap most likely to be
  reintroduced, so a test runs two requests for different sites on a pool of
  size 1.
- **Repositories keep taking a required `TenantId`** and call `withTenant` with
  it. The signatures don't change; the guarantee moves into the database.
- **Where the site comes from doesn't change:**
  - admin requests use the session principal
  - public requests use the site resolved from the Hydra client ID
  - super-admin oversight uses the site in the URL, after the Keto
    `Tenant#oversee` check

  Oversight therefore runs *inside* one site's scope and cannot see two at
  once, by construction.
- **Resolving the site from a client ID or Kratos identity** happens before
  any site is known: `tenants` by `hydra_client_id`, and `authors` by
  `kratos_identity_id`. Both are narrow lookups through two `SECURITY DEFINER`
  functions (`resolve_tenant_by_client`, `resolve_author_by_identity`) that
  return only ids. `app_tenant` never gets a policy-free read of those tables.
- **Creating a site** (an `INSERT` into `tenants` plus its first rows) runs
  through a `SECURITY DEFINER` function `create_tenant(...)`. No runtime role
  gets a general write on `tenants`.

### Tests

- **Integration, against Postgres as `app_tenant`:**
  - with no site set, every tenant table returns 0 rows
  - as site A, site B's seeded rows are invisible on every table
  - inserting or updating with B's id while scoped to A fails with an RLS error
  - pool-of-1 leakage test
  - the API boots and serves through Kong as `app_tenant` (never the superuser)
- The existing repository isolation tests keep running, now against
  `app_tenant`.

## 7. Endpoints

All operator endpoints sit under `/admin/v1/platform/...`, so they inherit the
existing Oathkeeper session rule. The site is named in the **path**.
Site-admin endpoints keep taking the site from the **session**.

| Method + path | Permission | Notes |
|---|---|---|
| `POST /admin/v1/platform/tenants` | `Platform#operate` | name, domain, niche label → creates the row, the Hydra client and the Keto parent tuple; returns `clientId` + `clientSecret` **once** |
| `PATCH /admin/v1/platform/tenants/:id` | `Tenant#create_or_edit_domain` | name, niche label, domain |
| `POST /admin/v1/platform/tenants/:id/credentials/regenerate` | `Tenant#manage_credentials` | returns the new secret once |
| `POST /admin/v1/platform/tenants/:id/admin` | `Tenant#appoint_admin` | either invite a new person as admin (returns the invite link) or promote an existing author; the previous admin becomes an editor |
| `GET/POST/PATCH /admin/v1/platform/admins` | `Platform#manage_platform_admins` | list, invite, change tier, deactivate platform admins |
| `GET /admin/v1/platform/tenants/:id/articles` (+ `/:articleId`) | `Tenant#oversee` | read-only, any status, soft-deleted shown with a flag |
| `GET /admin/v1/platform/tenants/:id/dashboard` | `Tenant#oversee` | the existing site dashboard, reused |
| `POST /admin/v1/platform/tenants/:id/articles/:articleId/force-draft` | `Tenant#moderate` | calls the aggregate's `unpublish()`; triggers site revalidation |
| `DELETE /admin/v1/platform/tenants/:id/articles/:articleId` | `Tenant#moderate` | soft delete; unpublishes first if needed; triggers revalidation |
| `GET/PATCH /admin/v1/site/settings` | `Tenant#manage_settings` | **site admin**, site from the session; name and niche label only |
| `POST /admin/v1/authors` (existing) | `Tenant#authors_manage` | now rejects `role: admin` |

`/admin/v1/platform/tenants` (the existing list) stays and gains
`hydraClientId` and a "has admin" flag. Every endpoint gets a Bruno request,
and the refusals get their own Bruno requests: a platform admin on an oversee
route → 403, a site admin inviting an admin → 403, a forged `X-OAuth-Client-Id`
→ 401.

## 8. Backoffice

- **Sites** (platform operators): a list of sites and a **New site** form. On
  success, a one-time panel shows the client ID and secret, with copy buttons
  and "this is the only time you'll see it".
- **Site detail** (platform operators): settings, credentials (client ID,
  regenerate with a warning), site admin (appoint or replace), people (the
  existing platform authors view).
- **Content** tab on site detail (**super admin only**): an article list with
  status filters, a read-only article view (the editor in read-only mode),
  **Force to draft** and **Delete** with a confirmation, and the site dashboard.
- **Platform admins** (super admin only): list, invite, change tier, deactivate.
- **Site settings** (site admin): name and niche label.
- **Authors** (site admin): the role picker drops `admin`.
- **Nav** comes from the permissions on `/me`.

The frontend-design skill applies: the admin is a tool, not a publication.

## 9. Deliberately not in this change

- Tenant **deletion** (cascades over content; needs its own decision).
- Building a new site's Nuxt project and deploying it. Creating a tenant
  creates the data side and the credentials only.
- Umami provisioning for new sites (they show "analytics not provisioned").
- An **activity log** ("who did what, when"). Added to root CLAUDE.md §9 as
  an open item; this change shows the existing dashboard only.
- Restoring soft-deleted articles from the UI (recoverable in the database).
- Hydra for backoffice login. Kratos sessions stay.
- An `Article` Keto namespace (see §4.1).
- Zero-downtime secret rotation.

## 10. Open questions — defaults applied unless you say otherwise

1. **Can a site republish an article a super admin forced to draft?**
   Default: **yes**. Force-draft is a takedown, not a lock. A lock would need a
   new state in the status lifecycle.
2. **Does a site's own team see soft-deleted articles?** Default: **no**. They
   disappear from the site's backoffice and public site. Only super admins see
   them, flagged.

## 11. Task order

The director keeps the parts marked **D**. Other tasks go to `coder` agents
with briefs, one writer per file.

1. **D** — Compose: drop the `ory-extra` profile for Hydra and Keto, write
   `namespaces.keto.ts`, configure Keto and Hydra, and measure memory.
2. **D** — Migration A: `tenants.hydra_client_id`, `articles.deleted_at` and
   its FK, the partial slug index. Update `data-model.md`.
2a. **D** — RLS (§6a). This lands **first**, before any feature work, so
   everything after it is built and tested under it:
   - the `app_owner`, `app_tenant` and `app_system` roles, and the env split
   - policies with `FORCE`, and the `SECURITY DEFINER` resolver functions
   - `withTenant` and `SYSTEM_DATABASE`
   - every existing repository moved onto `withTenant`, which is mechanical
     and can go to a coder once the helper exists
   - the RLS integration tests

   **This is its own shippable slice: it changes no behaviour.**
3. Keto adapter: a `KetoClient` (check, list, patch) plus
   `KetoPermissionChecker` behind `PERMISSION_CHECKER`, with unit tests
   against a fake.
4. Hydra adapter: a `HydraClientProvider` (create client, regenerate secret,
   revoke tokens) behind a port in `libs/tenant`, with unit tests.
5. Article soft delete and force-draft: domain, repository filters on every
   query, isolation and public-draft tests. *(After 2; can run alongside 3
   and 4.)*
6. Tenant use cases: create, update, appoint admin, regenerate credentials.
   *(After 3 and 4.)*
7. **D** — Oathkeeper `/public/v1` rule, Kong route changes and header
   stripping, the `TenantContextGuard` switch to `X-OAuth-Client-Id`, and the
   forged-header test.
8. Controllers and DTOs: platform tenants, platform admins, oversight, site
   settings, plus Bruno requests and `api-reference.md`. *(After 5 and 6.)*
9. Sites: token fetch and caching in `publicApi.ts` for both sites, and env
   examples. *(After 7.)*
10. Backoffice pages from §8. *(After 8.)*
11. **D** — Keto backfill task, then Migration B: drop `authors.role`.
12. **D** — Integration run through Kong:
    - token → read → 401 on a forged header
    - one-admin swap
    - platform admin refused oversight
    - soft-deleted article absent from the public API

    Then a review (`tenant-isolation-audit` + `/code-review`), and docs:
    root CLAUDE.md §2/§5/§6/§9, `auth-request-flow.md`,
    `tenant-isolation.md`, `article-status-lifecycle.md`,
    `infrastructure/CLAUDE.md`, the Keto and Hydra READMEs, `docs/deployment.md`.
