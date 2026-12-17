# CLAUDE.md — Project requirements & decisions

The authoritative statement of **what we are building and what has been decided**.
Scope, requirements, and cross-cutting rules live here. Implementation detail does
not — see the pointers at the bottom.

If a requirement isn't covered here, **ask rather than assume**. Most of the
architecture in this project was decided through explicit discussion, not defaults.

---

## 1. What this is

A multi-tenant, Medium-like content publishing platform. One backoffice manages
several independently-branded websites ("tenants"). Each tenant has:

- its own fully custom domain
- its own isolated pool of authors (strict isolation — no cross-tenant access)
- its own topical focus and category taxonomy
- its own dedicated Facebook Page (used manually in Phase 1)

Authors write in a rich WYSIWYG editor and publish immediately — there is no
scheduled auto-publish (see §2). When an article link is shared anywhere
(Facebook, Slack, …) it must render a proper title/description/image preview.

**Launch scope: 2 tenants — a technology site and a gaming site.** The data model
is multi-tenant from day one (every table carries `tenant_id`), so adding tenants
later is additive: a new row, a domain, a site project, and authors.

---

## 2. Explicitly NOT in scope (Phase 2 / deferred)

- **Automatic Facebook posting & commenting.** Phase 1 requires only correct Open
  Graph tags so a *manually* shared link looks right. The DB reserves
  `fb_page_id`, `fb_page_access_token`, `hook_text`, `fb_post_id`, `fb_comment_id`
  so enabling this later is additive.
- **Hydra in the backoffice login path.** The backoffice logs in with a
  first-party Kratos session. (Hydra *is* used since 2026-12-17 — for
  site-to-API tokens only; Keto is the permission authority. See §5.)
- **Scheduled auto-publish.** Removed by decision: publishing is immediate, so
  there is no queue, no timer, and no future-dated article state. Re-adding it
  later is additive (a status value, a timestamp column, and a polled sweep).
- On-site native commenting (the tenant's Facebook Page comments are sufficient)
- Cross-posting to X / LinkedIn / Instagram
- Authors belonging to more than one tenant
- A dynamic, Strapi-style content-type builder — article structure is fixed; only
  categories differ per tenant

Do not build any of the above unless explicitly asked.

---

## 3. Repository layout

```
/CLAUDE.md          This file — requirements and decisions
/api                Bruno API collection (admin + public endpoints, environments)
/docs/proposals     Approved plans not yet built — history once built (see §10)
/core-engine        NestJS monorepo — apps/api, apps/worker, libs/ (backend only)
/backoffice         Nuxt backoffice UI (referred to as `/admin` in older notes)
/websites           One Nuxt SSR project per tenant public site
/infrastructure     Docker Compose, gateway/identity config, backups, monitoring
/.claude/skills     Project workflows for AI assistants (see §11)
/Taskfile.yml       Entry point for every common command — start here
```

Each top-level directory is an **independently deployed unit** with its own tooling
and its own `CLAUDE.md`. Read the one for the area you're touching **before**
changing anything in it.

`/backoffice` is deliberately *not* inside `/core-engine`: the latter is a NestJS
monorepo with one `package.json` and one `nest-cli.json`, built into a Docker image
for the VPS. The admin is a Nuxt app on a managed host. Different tooling, different
build, different deploy target.

---

## 4. Hosting model

This is a deliberate split and it drives several rules below.

| Component | Where | Why |
|---|---|---|
| `core-engine` (API, worker, Postgres, Redis, Kratos, Oathkeeper, Kong, Umami) | **One VPS** — InterServer, 1 slice (1 core, 2 GB, US), Docker Compose. *Planned, not built:* reached only through Cloudflare Tunnel; nightly `pg_dump` to R2 | Persistent processes; low traffic; ~1 GB measured. Decided 2026-12-16 |
| Media objects | **Cloudflare R2** (production), MinIO container (local dev) | Served from Cloudflare's edge behind a custom domain — off the VPS, survives a VPS outage |
| `admin` | **Cloudflare** (Workers), managed | Low traffic, ~10 authors |
| `websites/*` | **Cloudflare** (Workers), ISR + edge cache | Read traffic is the only thing that scales on a content site |

Postgres stays on the VPS on purpose: a managed Postgres (Neon) was wired and
priced on 2026-12-16 — the worker's 15 s sweep keeps it always awake (~$20/mo),
and a US VPS querying an Asia database pays ~200 ms per query. The `DB_*` env
vars still switch every connection to a managed Postgres if that changes; see
`core-engine/docs/database-and-migrations.md`.

Consequences that must hold in code:

- **The API is internet-facing. It cannot trust its network.** Never accept an
  identity header that has not been validated by the gateway layer.
- Frontends absorb read traffic via ISR. The backend should see low, mostly
  write-shaped traffic.
- With ISR + stale-while-revalidate, the public sites keep serving during a VPS
  outage. Backend downtime means "authors can't log in and publishes run late",
  not "the sites are down". Preserve that property.
  **Not true yet (found 2026-12-16):** Nitro implements `isr` only on Vercel
  and Netlify, so on Cloudflare Workers — and on Node — nothing is cached and
  the sites go down with the VPS. See `docs/deployment.md` §10.
- Managed hosts cap request body size (~4.5 MB on typical serverless functions).
  **Media uploads must go browser → object storage (R2 / MinIO) via presigned URL**, never proxied
  through a frontend server route.

---

## 5. Auth model — read before touching anything auth-related

Phase 1 uses **Kratos for identity + Kong/Oathkeeper for enforcement at the edge.**

```
browser → /backoffice (Nuxt/Nitro proxy) → Kong → Oathkeeper → NestJS API
```

1. The author logs in through a Kratos self-service flow rendered by `/backoffice`.
   Kratos is proxied under the admin's own origin (`admin.example.com/.ory/*`) so
   the session cookie is first-party — no cross-domain or `SameSite=None` cookies.
2. `/backoffice`'s Nitro layer proxies API calls, forwarding the session cookie. This
   hides the API and avoids CORS. It is **ergonomics, not a security boundary.**
3. Kong terminates TLS, routes, rate limits. Oathkeeper's `cookie_session`
   authenticator validates the session against Kratos and injects
   `X-Kratos-Identity-Id`. Invalid sessions never reach NestJS.
4. NestJS reads that one header, resolves the `Author` record → `tenant_id`,
   reads the author's role from **Keto**, and scopes every query by the
   tenant. Each protected action is one Keto permission check.

Tenant **websites** authenticate separately (decided 2026-12-17): each site's
server holds one **Hydra** OAuth2 client (client-credentials), gets a token at
`<gateway>/oauth2/token`, and calls `/public/v1` with it. Kong → Oathkeeper
introspects the token against Hydra and sets `X-OAuth-Client-Id`; NestJS maps
that to the tenant through `tenants.hydra_client_id`. Kong OSS cannot introspect
by itself (that plugin is Enterprise), which is why Oathkeeper sits in front.
The tenant id is never in the token. See `core-engine/docs/auth-request-flow.md`.

### Hard rules

- **No Passport.js, no hand-rolled JWT verification, no password hashing in
  NestJS.** Kratos owns credentials. `Author` stores `kratos_identity_id`, never a
  password.
- **Kong's `openid-connect` plugin is Enterprise-only and is NOT available to us.**
  Do not write config that depends on it.
- **Strip inbound identity headers at the edge.** If a client can send
  `X-Kratos-Identity-Id` and have it survive to NestJS, that is a full
  impersonation hole. Kong must remove it before Oathkeeper sets it.
- **Never put `tenant_id` or `role` in a token or session claim.** Resolve from the
  `Author` row per request so role changes and deactivations take effect at once.
- **`email` is contact information, NOT a login identity** — decided 2026-08-07.
  Identity is `username`, chosen by the author at registration, unique per tenant
  and used as the public `/author/:username` segment. The username is a Kratos
  identity trait; `authors.email` stays a publishable contact address and must not
  be treated as a credential or a unique key. Email carries `recovery.via` and
  `verification.via` in the identity schema — those are *delivery channels*, not
  credentials, and must not drift into being one.
- **Usernames are globally unique in practice** — consequence, noted 2026-08-08.
  `authors_tenant_username_key` is `(tenant_id, username)`, but a Kratos password
  identifier has no tenant to be scoped by, and the login form cannot ask for one
  without breaking "tenancy is never chosen in the UI". So Kratos enforces a
  stricter rule than Postgres does. The per-tenant constraint stays because it is
  correct for the data. Escape hatch if this ever bites: per-tenant admin
  subdomains, each with its own Kratos — a deployment change, not a schema one.
  See `infrastructure/ory/kratos/README.md`.
- **Self-service registration is disabled.** Authors are provisioned by an admin.
  An identity with no matching row is a **403, never auto-provisioned** — creating
  the Author on the fly would silently grant access to whichever tenant was
  guessed. The first platform admin is created through the Kratos admin API by
  `task db:seed:admin`.
- Public tenant site pages are unauthenticated for readers; the site's
  *server* authenticates to the separate public read API with its Hydra token.
  The client secret must never reach a browser.
- **Strip `X-OAuth-Client-Id` at the edge too**, on every route — the same
  impersonation hole as the Kratos header, for sites instead of people.
- **Keto is the authority for roles and permissions; fail closed.** No role in
  Keto → 403, never a default. Keto unreachable → 503, never an allow.

### Keto and Hydra in the request path — reversed 2026-12-17

Earlier decisions (2026-08-08, 2026-12-16) kept both out of the request path.
Reversed by the multi-tenant onboarding work, at the user's direction:

- **Permissions became relational**: one admin per site, platform operators in
  two tiers (`super_admin` ⊃ platform `admin`), and operator powers that reach a
  site through its `platform` relation. That is what Keto is for. The model is
  `infrastructure/ory/keto/namespaces.keto.ts`; roles and tiers live **only**
  there (`authors.role` is deprecated, dropped next release after
  `task keto:backfill` runs in production). The cost accepted: one Keto check
  per protected request, and Keto becomes a hard dependency of the admin API.
- **Sites became separately-authenticated machine clients** with a
  regenerable secret each — that is OAuth2 client-credentials, i.e. Hydra. It
  replaced the static per-site Kong key.
- Both run by default (the `ory-extra` compose profile is gone); their memory
  on the 2 GB VPS must be measured before the next production deploy.

**NestJS still reads one identity header per surface and never verifies a
token itself.** Protect that property.

### Platform admins — decided 2026-08-08

The operator who creates tenants is **not** an `Author`. `platform_admins` is a
separate table, and a platform principal carries **no `tenant_id` and no `role`**.

The alternative — a `super_admin` role with a nullable `authors.tenant_id` — was
rejected because that column being NOT NULL is what lets every repository method
take a required `TenantId`. A null reaching a `WHERE tenant_id = …` matches
nothing, so the failure is a super admin silently seeing an **empty list** rather
than an error. `Principal` is a discriminated union for the same reason: reading
`.tenantId` off a platform admin does not compile.

A platform admin therefore has no access to any tenant's **content**. That is not
a gap to fill later with an `if` — it is the isolation rule in §1 holding.

**Revised 2026-12-17 — two tiers, and super admins oversee content.** Every
super admin is also a platform admin; not every platform admin is a super admin.
Both tiers create sites, edit any site's settings (domain included), appoint a
site's one admin, and regenerate its API secret. Only a **super admin** may:
read any site's articles and dashboard (read-only), **force an article back to
draft**, **soft-delete** an article, and manage platform admins. Still never
through an `if` on a tenant-scoped route: oversight is its own surface,
`/admin/v1/platform/tenants/:tenantId/...`, checked by Keto against that site.

**Revised 2026-11-10 — they may onboard authors into any site.** One
cross-tenant action, on its own surface (`/admin/v1/platform/...`, guarded by
now `@RequirePlatformPermission`), because a new site's first admin has to come from
somewhere and a CLI task is a poor answer for a product. It does not weaken the
rule above: the operator sees *people*, never articles, and the site-admin
endpoint keeps taking its tenant from the session. A separate controller rather
than an optional `tenantId` is what keeps both statements literally true — see
§9 and `core-engine/docs/api-reference.md`.

---

## 6. Core data model

```
Tenant
  id, name, domain, niche_label
  fb_page_id, fb_page_access_token (encrypted)   — reserved, unused until Phase 2

PlatformAdmin                                    — NOT tenant-scoped, see §5
  id, kratos_identity_id, username, name, email, is_active

Author
  id, tenant_id (FK), kratos_identity_id,
  username,                                      — public identity handle, UNIQUE (tenant_id, username)
  name, email,                                   — email is CONTACT INFO, not identity
  quote, telegram, contact_public,               — public profile
  role [admin|editor|contributor]

Category
  id, tenant_id (FK), name, slug,                 — tenant-scoped taxonomy
  description, position, deleted_at              — nav order; soft delete (retire)

CategorySlugRedirect
  tenant_id, old_slug → category_id              — a changed slug 301s, UNIQUE (tenant_id, old_slug)

Article
  id, tenant_id (FK), author_id (FK), title, slug, content (TipTap block JSON),
  excerpt, cover_image, category_id (FK),
  status [draft|published], published_at
  hook_text, fb_post_id, fb_comment_id            — reserved, unused until Phase 2

Media
  id, tenant_id (FK), url, type, size
```

- `excerpt` and `cover_image` are **mandatory** — they feed `og:description` and
  `og:image`.
- **Every query touching Author / Article / Category / Media filters by
  `tenant_id`.** This is the actual isolation mechanism; the UI is not a control.
- **And Postgres enforces it too** (Row-Level Security, decided 2026-12-17): the
  API and worker connect as `app_tenant` (no `BYPASSRLS`), every tenant-scoped
  query runs inside `withTenant()`, and a forgotten predicate returns nothing
  instead of another site's rows. Details: `core-engine/docs/tenant-isolation.md`.
- `Article` also has `deleted_at`, `deleted_by_platform_admin_id` (super-admin
  soft delete); `Tenant` has `hydra_client_id`. Full contract: `data-model.md`.

See `core-engine/docs/article-status-lifecycle.md` for the status state machine.

---

## 7. Business rules that must hold in any implementation

- **Tenant isolation at the data layer.** Repository methods take `tenant_id` as a
  required, non-optional parameter. No overload omits it.
- **The Article aggregate enforces its own invariants** (cannot publish without
  `excerpt` and `cover_image`). This lives once, in the domain layer.
- **Publishing is immediate and idempotent.** Re-publishing never moves
  `published_at`.
- **There is no message queue.** Background work (image processing) is polled from
  Postgres, so the database is the only source of truth and nothing can be lost by
  a Redis restart. See `core-engine/docs/background-work.md`.
- **Preview before publish is required.** Rendered by the tenant site itself
  (`/_preview/:id`, short-lived signed token) so it uses the real components and
  cannot drift from live output. In-admin/login-only by default.
- **Open Graph tags are server-rendered** on article, category, and home pages —
  `og:title`, `og:description`, `og:image` (absolute URL, ~1200×630), `og:url`,
  `og:site_name`, plus a `twitter:card` fallback. Social crawlers do not run JS.
- **Public endpoints can only ever return `status = published`.** Enforced by a
  separate controller and separate DTOs, not by a conditional.
- **Any table created, dropped or altered updates `core-engine/docs/data-model.md`
  in the same change.** Same rule and same reason as `api-reference.md`: it is a
  contract people read *instead of* the schema files, and a reference that lags is
  worse than none, because it is trusted right up until it is wrong. A new column
  needs a row; a new table needs a section, its foreign keys in the delete table,
  and a line on the map. If a change makes a documented claim false — a nullable
  column becoming NOT NULL, a constraint gaining a partial clause — fixing the doc
  is part of the change, not follow-up work.

---

## 8. Tech stack

| Layer | Choice |
|---|---|
| Public tenant sites | Nuxt 4 (Vue), SSR + ISR |
| Backoffice/Admin UI | Nuxt (Vue) |
| Backend API + worker | NestJS monorepo (`apps/api`, `apps/worker`, `libs/`) |
| Architecture | Domain-Driven Design, one bounded context per lib |
| Background work | Polled from Postgres — no queue |
| ORM | Drizzle |
| Database | PostgreSQL 17, on the VPS (container); `DB_*` env vars can point it at a managed Postgres |
| Styling (all frontends) | Tailwind CSS v4 — per-site themes, no shared preset |
| Rich text editor | TipTap (Vue build) |
| Media storage | Cloudflare R2 in production, MinIO in local dev — one S3 adapter, switched by `S3_*` env vars (2026-12-15); presigned direct upload |
| Image processing | sharp — og/card/thumb WebP derivatives, worker-side |
| Readership analytics | Umami 3.3.1, self-hosted, internal-only — see `core-engine/docs/readership-analytics.md` |
| Gateway | Kong Gateway OSS, DB-less declarative config |
| Edge auth | Ory Oathkeeper |
| Identity | Ory Kratos |
| API collection | Bruno (`/api`) |
| Containers | Docker + Docker Compose |
| CI/CD | GitHub Actions |
| Monitoring | Uptime Kuma, Grafana + Prometheus/Loki |
| API docs | Swagger (`@nestjs/swagger`) |
| Validation | class-validator / class-transformer |

### Rejected along the way

Strapi (→ custom NestJS + Nuxt admin) · Next.js/React (→ Nuxt/Vue, preference) ·
Prisma/TypeORM (→ Drizzle, preference) · Passport.js JWT (→ Kratos + edge
enforcement) · Caddy/Traefik (→ Kong, for multi-tenant custom-domain TLS) ·
Vercel for the backend (persistent worker + always-on services don't fit) ·
Kong `openid-connect` plugin (Enterprise-only) · Plausible CE / PostHog /
OpenPanel for analytics (→ Umami; each needs ClickHouse, too heavy for one VPS)
· hand-written view aggregation SQL (→ Umami, 2026-09-12).

---

## 9. Open items — not yet decided

Do not implement these without asking.

1. **Preview links.** Login-only, or also a shareable external link for
   outside-stakeholder sign-off? Current design supports both via token TTL.
2. **business-cambodia.com feature ideas** — view counters, "Popular this month",
   per-category homepage preview blocks, ad/banner slots, treating PR/sponsored
   as its own category. Two of these have schema consequences that are cheap now
   and impossible to retrofit:
   - *Recording* article views from launch — **built** on technology-site
     (`article_views` + `article_view_counts`); gaming-site records nothing
     yet. Analysis is decided — Umami, see below.
   - An `is_sponsored` flag on Article (disclosure is a field, not a taxonomy row)
3. Whether the two sites' homepages diverge enough to justify separate layouts.
4. **A platform activity log** (who did what, across sites). Super admins'
   "activity" view is the existing per-site dashboard for now (decided
   2026-12-17); an audit log is a separate design.
5. **Restoring a soft-deleted article** from the UI, and zero-downtime secret
   rotation for a site (two overlapping secrets). Both deliberately out of the
   2026-12-17 change.

### Decided, previously open

- **Multi-tenant onboarding — decided and built 2026-12-17.** Platform
  operators create sites (each gets a Hydra client id + secret, shown once),
  edit them, appoint each site's single admin, and regenerate its secret; the
  site admin onboards authors (never another admin) and edits the site's name
  and niche label. Keto holds every role; Postgres RLS backs tenant isolation.
  Full plan: `docs/proposals/multi-tenant-onboarding.md`.

- **Authors management + a Keto-ready permission layer — decided 2026-09-14,
  built 2026-11-10.** Site admins invite authors by a one-time sign-up link shown to
  copy, edit name / email / role, and deactivate or reactivate them; a new site's
  first admin comes from a CLI task. Usernames are locked after creation. A
  deactivated author cannot sign in, the API refuses them, their public page
  404s and bylines render unlinked; their articles stay. Every protected action
  is a named permission checked through one port — answered from `authors.role`
  today, so roles still live in ONE place; Keto replaces that one adapter later.
  "My profile" is deferred. Open: site cache revalidation (proposal §2.3).

  **A3 revised 2026-11-10: platform admins may also onboard, into any site.**
  The CLI task it replaced (Slice 9) was never built. They get list-and-invite
  only — editing and deactivating stay with the site's own admins — on a
  separate `/admin/v1/platform/...` surface, so the site-admin endpoint keeps
  taking its tenant from the session. See §5.
  Full plan: `docs/proposals/authors-management.md`.
- **Readership analytics via Umami — decided 2026-09-12, built 2026-09-13.** Umami
  (self-hosted, MIT, on the existing Postgres in its own `umami` database, no
  public surface) computes readership for the backoffice dashboard. Views are
  forwarded server-side through `POST /public/v1/views` — no analytics script
  on the sites. `article_views` stays the authoritative raw log, written first;
  Umami is a derived store behind a port, so it can be replaced. Editorial
  figures (publishing pace, pipeline, authors, categories) stay in our database.
  Confirmed the same day: the reader-facing counter stays on our table; the
  authors panel is editor+, by name, unranked; every site records views; time
  is stored UTC and shown in the backoffice viewer's own time zone. Full plan:
  `docs/proposals/dashboard-analytics-umami.md`.
- **Author bio card — decided 2026-08-07, built.** Authors have a public profile
  (`username`, `quote`, contact details) surfaced as a byline on listings, an
  end-of-article card, and an author page at `/author/:username`. Contact details
  are opt-in per author via `contact_public`, defaulting to **false**. Article
  *count* is derived from the author's article list, not stored. Built on
  technology-site only; gaming-site is a follow-up.
- **Author identity is `username`, not email — decided 2026-08-07.** See §5.

---

## 10. Where the detail lives

| Doc | Contents |
|---|---|
| `core-engine/CLAUDE.md` | NestJS + DDD architecture, layering, module wiring, what not to do |
| `core-engine/docs/` | Status lifecycle, API conventions, auth flow, tenant isolation, scheduling, media — **read before changing backend code** |
| `core-engine/docs/data-model.md` | **The schema contract.** Every table, foreign key, delete rule and constraint pattern, plus what is deliberately not modelled — so it must be updated in the same change as any table (see §7). |
| `core-engine/docs/api-reference.md` | **The response contract.** Frontends hand-write their types from this rather than from codegen or a shared package (decided 2026-08-08) — so it must be updated in the same change as any endpoint. |
| `backoffice/CLAUDE.md` | Backoffice UI: Kratos flows, the API proxy, editor, preview |
| `websites/CLAUDE.md` | What the public sites do, OG spec, ISR/revalidation contract |
| `websites/*/CLAUDE.md` | Per-tenant domain knowledge |
| `infrastructure/CLAUDE.md` | Compose topology, gateway/identity config, backups, monitoring |
| `docs/deployment.md` | **Production deployment** — Cloudflare (R2, Tunnel, Workers), the VPS, first deploy, routine deploys, backups and restore, known gaps |
| `/api` | Bruno collection — the live shape of every endpoint |
| `docs/proposals/` | Approved plans not yet built. Read the relevant one before implementing it; once built, the docs it names become the source of truth. Open: `authors-management.md`. Built and kept as history: `dashboard-analytics-umami.md`. |
| `core-engine/docs/readership-analytics.md` | View recording, dashboard analytics, Umami: the two stores, isolation, verified API facts, operating tasks |

---

## 11. Project skills

Workflows in `.claude/skills/`, available to Claude Code in this repo.

| Skill | Covers |
|---|---|
| `fullstack-feature` | The end-to-end workflow for any non-trivial change: read design *and* real code state → compare against decisions → ask about gaps → propose → break down and brief coders → test → verify → review → update docs. Carries NestJS and Nuxt craft detail, debugging, review and task-brief guidance in `references/`. |
| `frontend-design` | UI work across the two sites and the admin. Delegates design craft to [impeccable](https://impeccable.style/); enforces the constraints impeccable can't know — the two sites must look unrelated, no render-blocking calls on ISR paths, cover image doubles as `og:image`, admin is a tool not a publication. |
| `add-bounded-context` | Taking one of the empty `libs/` contexts to wired-and-building |
| `add-api-endpoint` | Public/admin surface split, transition verbs, error mapping, Bruno |
| `change-db-schema` | Tenant-leading constraints, additive migrations, reading generated SQL |
| `tenant-isolation-audit` | Reviewing for cross-tenant leaks before shipping |

They deliberately **point at the docs above rather than restating them** — the
`CLAUDE.md` files hold decisions, `core-engine/docs/` holds rules, and the skills
hold procedure and craft. Keeping that split is what stops the three drifting.

### Director and coder — decided 2026-12-15

Non-trivial work runs as director → coder. The main session is the **director**:
it plans with the user, splits approved work into tasks, and writes a detailed
brief for each. It also checks every result and owns the stack, review and docs.
The `coder` agent (`.claude/agents/coder.md`, Sonnet) implements one brief at a
time: only the files the brief lists, with unit tests, and no design decisions.
It never runs Docker, migrations or git history commands. Run the main session on
Opus. The model picker sets that, and the skill cannot. The procedure is in
`fullstack-feature` Step 5 and `references/task-brief.md`.

### Vendored impeccable — decided 2026-08-09

`.claude/skills/impeccable/` is third-party (Apache 2.0, currently **v4.0.4**) and
is **committed on purpose**. It is in no `package.json`, so nothing else pins it;
committing the tree is what stops `npx impeccable install` handing two developers
different design guidance. Bump it deliberately, as its own commit.

`npx impeccable install` also writes a second, near-identical copy for GitHub
Copilot — `.github/skills/impeccable/`, `.github/agents/impeccable-*.agent.md`,
`.github/hooks/impeccable.json`. Those are **gitignored**. The two copies differ
only by a hardcoded install path and a provider constant, so they cannot be
symlinked, and committing both doubles 3.2 MB while guaranteeing they drift the
first time only one is refreshed. If the team ever adopts the Copilot CLI or
cloud agent, note that its hook fires only once `.github/hooks/impeccable.json`
is committed to the default branch — un-ignore those three paths then, and expect
to re-run the installer whenever the Claude Code copy is bumped.
