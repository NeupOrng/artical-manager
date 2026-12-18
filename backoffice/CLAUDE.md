# backoffice/CLAUDE.md — Backoffice UI

The Nuxt backoffice that authors, editors, and admins log into. Requirements live in
the root `CLAUDE.md`; backend architecture in `../core-engine/CLAUDE.md`.

> **Directory name:** this is `/backoffice`. Older notes (including parts of the
> root `CLAUDE.md`) call it `/admin` — same thing, and the path in the auth
> diagrams below is the deployed *URL* (`admin.example.com`), not the directory.

## Why this is a top-level directory

It is **not** part of `/core-engine`. That directory is a NestJS monorepo with one
`package.json` and one `nest-cli.json`, built into Docker images for the VPS. This is
a Nuxt app on a managed host: different tooling, different build, different deploy
target, different release cadence.

## What it is

A client of the API, subject to the same rule as `/websites`: **no business logic.**
It renders, it validates for UX, it calls the API. If it needs to know whether an
article can be published, it asks — it does not re-derive the answer.

The one thing it owns that nothing else does is the **Kratos session bridge**.

## Auth

```
browser → /admin (Nitro) → Kong → Oathkeeper → NestJS
```

Two server-side pieces make this work:

**`server/routes/.ory/[...].ts`** — proxies the Kratos public API under this app's
own origin (`admin.example.com/.ory/*`). This exists so the session cookie is
**first-party**. Without it you're into cross-domain `SameSite=None` cookies, which
browsers are actively killing. Kratos' `serve.public.base_url` must match this path.

**`server/api/backend/[...path].ts`** — the single API proxy. It must:

- **strip inbound identity headers** before doing anything else — if a client can
  send `X-Kratos-Identity-Id` and have it survive, that's full impersonation
- forward the session cookie
- **pin the upstream base URL from env**, never take any part of it from request
  input (that's an SSRF hole — the classic open-proxy mistake)

This proxy hides the API and avoids CORS entirely. It is **ergonomics, not a security
boundary** — Oathkeeper is what actually validates. Don't let anyone conclude the
backend check is redundant because this exists.

Login/recovery/settings pages render Kratos self-service flows: create the flow, read
`ui.nodes`, render the form (including the CSRF node), submit to `ui.action`. Never
handle a password yourself — the form posts to Kratos, not to this app.

## The SSR cookie gotcha

During SSR, `useFetch`/`$fetch` do **not** carry the browser's cookies into internal
calls. Use `useRequestFetch()` instead.

Symptom of getting this wrong: client-side navigation works fine, hard-refreshing the
same page returns 401. It's invisible until someone reloads. Establish this as the
convention from the first data-fetching component.

## Uploads

Never POST a file through a Nitro route — serverless request bodies cap around 4.5 MB
and cover images exceed it routinely. Ask the API to presign, then PUT the file from
the browser straight to MinIO, then confirm. Full flow in
`../core-engine/docs/media-and-uploads.md`.

## Editor

TipTap (Vue build). Content is stored as TipTap block JSON, not HTML — the public
sites render from that JSON. Any custom node added here needs a matching renderer in
every site project, so adding one is a platform change, not a local change.

`excerpt` and `cover_image` are mandatory before publishing. Surface that in the UI
*early* — as a visible requirement, not a validation error at the moment of
publishing — but the actual enforcement is the API's, and the UI must
handle a 422 gracefully anyway.

## Preview

Preview renders on the **tenant's own site** at `/_preview/:id` using a short-lived
signed token minted by the API. The admin links to it; it does not render articles
itself. Building a second renderer here would guarantee preview drifts from live
output, which defeats the purpose.

Whether preview links stay login-only or become externally shareable is open item 1
in the root `CLAUDE.md`. The design supports both via token TTL — don't hard-code
either assumption.

## Structure

App code lives under `app/` (Nuxt 4 default `srcDir`), matching both tenant sites
so nobody has to remember which project is different. `server/` and `public/` stay
at the root — Nitro is not part of `srcDir`.

```
app/
  pages/
    sites/        operator: site list, site detail (tabs), read-only articles
    platform/     admins: platform admin management (super admin)
    site/         settings: a site admin's own name / niche label
    index.vue     dashboard: readership + editorial analytics (see below)
    auth/         Kratos flows: login, recovery, verification, settings
    articles/     list + editor, publish/unpublish, delete
    categories/   tenant taxonomy: create, edit, reorder, retire, restore
    media/        library                                      — not built
    authors/      who has access: invite, edit, withdraw, restore
  layouts/        default (sidebar + top bar + account menu), auth (bare)
  middleware/     auth.global.ts — cosmetic redirect, not a permission check
  composables/    useMe, useDashboard, useDashboardAnalytics, useArticles,
                  useNewArticle, useCategories, useMediaUpload, useKratosFlow,
                  useApiError, useRelativeTime, usePointerLight
  components/     shell: AppSidebar, UserProfileMenu, AccountDialog, AppIcon
                  dashboard: AnalyticsOverview, ViewsChart, DashboardMetricCard,
                  DeltaBadge, RecentActivity, TopPerformingArticles, RangeTabs,
                  Sparkline, ShareBars, PipelineList, AuthorsPanel,
                  AnalyticsNotice
                  loading: DashboardSkeleton, KratosFormSkeleton,
                  SkeletonTable, SkeletonList, SkeletonForm, SkeletonRows,
                  ArticleEditorSkeleton, Spinner
                  other: ArticleEditor, CoverImageField, KratosForm,
                  StatusPill, StatFigure, SiteDashboardPanel
  utils/          nav.ts (buildNav), delta.ts (period-change presentation)
  plugins/        viewer-timezone.client.ts — the viewer's zone for dashboard days
  types/api.ts    hand-written from core-engine/docs/api-reference.md
  assets/ plugins/
server/
  routes/.ory/[...path].ts       Kratos public API proxy (first-party cookie)
  api/backend/[...path].ts       the single admin API proxy
  utils/proxy-headers.ts         inbound identity-header stripping
public/
```

## What exists today

Login and the four Kratos flows, the dashboard, **articles end to end** —
list, create, edit, publish/unpublish, delete — with a TipTap editor and real
image uploads — **categories**, **authors** (below) and the **analytics
dashboard**. The media library is not built.

## Categories

`/categories` is editor+ (the nav hides it from contributors; the API enforces
it). What is managed there is, directly, each site's navigation, so the page
says what an action does to the site *before* it happens:

- **Order is nav order.** Up/down buttons send the WHOLE live order; the API
  refuses a stale one (409 `CATEGORY_ORDER_STALE`) and the page reloads the list.
- **A slug change warns that the URL moves.** The old slug keeps working as a
  301, so this is a correction, not a breakage.
- **Retire confirms in place with the article count, drafts included.** It is
  reversible: articles keep their `category_id`; Restore brings it back last in
  the nav.
- API error codes land next to the field they are about. Map codes, never
  parse messages.

The article editor's picker lists live categories only. An article filed under
a since-retired one shows it as a disabled "(retired)" option, and the save
sends `categoryId` **only when it changed** — re-sending a retired id used to
make those articles unsaveable. Article counts link to `/articles?categoryId=`.

## Authors

`/authors` serves **two principals from one page**, branching on `kind` — never
assuming a tenant:

- a site **admin** manages their own site: invite, re-issue an unaccepted link,
  change name / email / role, withdraw and restore access.
- a **platform admin** picks a site and may only *onboard* into it. Editing and
  withdrawing belong to the site's own admins (A3), so those controls are
  **absent rather than disabled** — a disabled button implies a permission you
  could be granted.

Things worth keeping:

- **Controls are hidden by PERMISSION, not role.** `/me` returns a
  `permissions` array for exactly this; gating on role here would be a second
  copy of the role ladder, and the copy drifts. Still cosmetic — the API refuses
  regardless.
- **The invite link is shown once** and gets its own panel, not a toast. The API
  cannot reproduce it and nothing caches it; a toast that auto-dismisses loses
  it. Re-issue is the recovery, and only while the invite is unaccepted.
- **Status is the API's derivation** (`active` / `invited` / `deactivated`) from
  two timestamps. Do not recompute it here.
- `AuthorStatusPill` is deliberately separate from `StatusPill`: that one is
  typed to `ArticleStatus` and means "can the public see this". One component
  for both would make every future article status a valid author status.
- Error codes land on the field they are about (`USERNAME_TAKEN` → the username
  field). Map codes, never parse messages.

## Sites, platform admins and permission-driven nav

Decided 2026-12-17, `docs/proposals/multi-tenant-onboarding.md` §8. Navigation
is built by `app/utils/nav.ts` (`buildNav`) from what `/me` reports —
`permissions` for site authors, `platformPermissions` for operators — never from
a role or tier rank. An author with no role has no permissions and no tabs.
Still cosmetic: every page handles a 403 (`LoadFailure`) and a 503 itself.
Operators landing on `/` are redirected to `/sites`.

| Route | For | Notes |
|---|---|---|
| `/sites` | `platform.operate` | list + New site; credentials in a one-time panel |
| `/sites/[id]` | `platform.operate` | tabs: Settings, Credentials, Site admin, People, and Content (`platform.oversee_content` only) |
| `/sites/[id]/articles/[articleId]` | `platform.oversee_content` | read-only (`ArticleEditor readonly`); Force to draft and Delete only |
| `/platform/admins` | `platform.manage_platform_admins` | invite, change tier, deactivate; own row is locked |
| `/site/settings` | `settings.manage` | site admin edits name and niche label; the domain is read-only |

- **One-time secrets live in component state only** (`OneTimeSecretPanel`,
  `InviteLinkPanel`): no localStorage, no persisted store. The secret panel is
  dismissed only by "I've stored it".
- **An operator never edits tenant content.** The Content tab is read-only plus
  the two moderation actions, each behind a `ConfirmDialog` that says who sees
  the effect.
- **The site admin is appointed by an operator**, so `/authors` offers no
  `admin` role and shows the admin's role as fixed.
- Unit test for the nav builder: `node --test tests/nav.test.ts` (there is no
  Vue test runner in this project).

## Shell and look — decided 2026-12-18

Dark only, midnight blue; the decision and palette are in `PRODUCT.md`. Tokens
are defined once in `app/assets/css/main.css` — use the token classes
(`bg-panel`, `text-fg-muted`, `border-border`, `.surface`), never raw hex.

- **`AppSidebar`**: nav from `buildNav`. At ≥1024px it is sticky and
  collapses to an icon rail (cookie `artical_nav_collapsed`, so SSR renders it
  right). Below that it is a drawer: backdrop, Escape, `inert` while closed.
  The Articles count is `GET /dashboard` → `articles.total`, refetched on each
  navigation. There is **no Help & Support link** — no such page exists.
- **`UserProfileMenu`** (top right): menu-button keyboard pattern. Edit
  profile / Change password open **`AccountDialog`**, which fetches a fresh
  Kratos settings flow as JSON and renders it with `KratosForm` — the browser
  still posts natively to Kratos, and Kratos lands on `/auth/settings?flow=…`
  with the outcome (or a re-login if the session is past 15 min). The dialog
  holds no password and assembles no body. `traits.username` renders
  `readonly` (not `disabled`, which would drop it from the POST).
- **`usePointerLight`**: very faint glow at the mouse plus lit card rims
  (`--mx/--my`, `--px/--py`). Fine pointers only, off for reduced motion.
- The top bar is 4rem; the layout publishes `--header-h` for the editor's
  sticky toolbar. Keep both in step.
- Inter is self-hosted (`@fontsource-variable/inter`).
- **Two blues**: `bg-primary` (vivid, white text) for every filled button
  and selected control; `text-accent` (light) for links. Never put text on
  `accent` as a fill — it is a text colour.

## Loading

- **Every navigation** shows a thin progress bar (`NuxtLoadingIndicator` in
  `app.vue`): pages await their data before swapping in, and without it a
  slow request looks like a dead click.
- **Skeletons mirror the real layout** (`.skeleton`, a slow shimmer, off for
  reduced motion) so nothing jumps when data lands. The dashboard fetches
  `GET /dashboard` lazily: SSR still renders real data, a client navigation
  shows `DashboardSkeleton` at once. Range-dependent figures show their own
  skeletons while a new range loads; figures that do not depend on the range
  stay put. Never render a 0 while loading.
- **Other pages** use the shared placeholders: `SkeletonTable` (the page's
  real column headings over placeholder rows — Articles, Sites, a site's
  Content tab), `SkeletonList` (people rows, or `shape="category"`),
  `SkeletonForm` (settings forms) and `ArticleEditorSkeleton` (the editor,
  and `variant="review"` for the operator's read-only page). Each carries an
  sr-only `role="status"` line. A count that is not known yet is a
  placeholder, never "0".
- **Kratos flows** (login, recovery, verification, settings, the account
  dialog) show `KratosFormSkeleton` — the form's fields as placeholders plus
  a status line — while the flow is created or fetched; on a first visit that
  includes the full-page redirect to Kratos. After submit, `KratosForm` shows
  a spinner and a pending label ("Signing in…") and ignores a second submit.
  The button is never `disabled`: a disabled submitter is dropped from the
  POST, and Kratos needs its `method` value.

## Dashboard

`/` answers, top to bottom: how is it reading (total views + daily chart), the
four figures an editor acts on, recent activity beside the most-read articles,
then the breakdowns (pipeline, categories, sources, authors). Two sources, and
the page never confuses them:

- **Editorial figures** (published, pipeline, authors) come from our database and
  always render.
- **Readership** comes from Umami via `GET /admin/v1/dashboard/analytics` and may
  be `not-connected` or `unavailable` — both are 200s. `AnalyticsNotice` says so
  quietly and the editorial half still renders. Never show zeros for "unknown":
  `StatFigure` renders `null` as an em dash.

Rules worth keeping:

- **Scope is the API's decision.** Contributors get "Your stories" (their own
  articles, no authors panel, no sources). The heading follows the role; the
  data follows the API's `scope`. Hiding panels is cosmetic.
- **Days are the viewer's.** `plugins/viewer-timezone.client.ts` writes the
  browser zone to the `artical_tz` cookie + `useViewerTimeZone()` state; the
  composable sends it as `tz` and refetches once if SSR rendered a different zone.
- **Charts are hand-drawn SVG, no library** (proposal decision M5). `ViewsChart`
  is keyboard-explorable (arrow keys, announced readout) and carries a hidden
  data table; keep both if you change it.
- **The authors panel is sorted by name and unranked** — a decision, not an
  oversight (D3).
- Pipeline rows link to `/articles?readiness=…`; the counts and the filtered
  list come from one domain rule and must agree.
- Derive with `computed`, not `watch` — watchers do not run during SSR.
- **The four figures** are: published (all-time, with a per-slice bar of the
  range), ready to publish (links to `?readiness=ready`), unique readers
  (`readership.visitors`; contributors get views per new article instead —
  the API gives them no visitor figure), and active authors (those in
  `authors`; contributors get their drafts instead).
- **Recent activity is not an audit log** (root §9 item 4). It describes
  `dashboard.recent` honestly — "Article published" only when `updatedAt` is
  within a minute of `publishedAt`, else "edited". Do not add events the API
  does not record (review, category changes).
- **Top performing articles** show `coverThumbnail` (the 400×225 `thumb`,
  else the original) with a placeholder tile when null. No per-article %
  change: the API has no previous-period figure per article.
- **Not built, by absence of data**: average reading time, per-article change,
  a theme switch. Add them only when the API can say them.

## The editor's extension set is a platform contract

`app/components/ArticleEditor.vue` enables exactly the nodes and marks that each
site's `ArticleBody.vue` can render. That renderer **drops any node type it does
not recognise**, so enabling one here that the sites lack does not throw — the
content silently vanishes from the published article.

Adding a node type means updating the renderer in **every** site project in the
same change. Root `CLAUDE.md` says this; it is repeated here because this is the
file where someone will be tempted to add a table.

Headings are restricted to h2/h3: the article title is the page's h1.

## Images

Both the cover and in-body images go **browser → storage directly**, never
through this app's server — `useMediaUpload`. A proxied upload does not merely
add latency, it fails: managed hosts cap request bodies around 4.5 MB.

`coverImage` stores the **original** URL, not a derived variant. Variants are
produced by a background sweep and are absent for a few seconds after confirm,
and `og:image` must be a stable URL that never 404s.

Media status is `pending → processing → ready | failed`. **Poll on both `pending`
and `processing`** — stopping at the first non-pending value reports a
half-processed image as done.

## Principals

Two kinds come back, and the UI must branch on `kind` rather than
assume a tenant:

- **author** — has `tenantId` and `role`. Sees their site's article counts, their
  own counts, media count, and recently edited articles.
- **platform-admin** — has neither, by design. Manages sites (`/sites`) and
  people; a `super_admin` tier may also read any site's content read-only
  (`platform.oversee_content`). An operator-tier admin sees counts only, never
  article titles. See
  `../core-engine/libs/database/src/schema/platform-admins.ts`.

Do not "fix" the platform view by adding titles to it. That is root `CLAUDE.md`
§1 holding, not a half-built screen — the page says so to the user for the same
reason.

## Adding a dependency requires restarting the container

`task dev` runs this app as a container whose `node_modules` and `.nuxt` are
**named volumes**, not the host directory. So `pnpm add` on the host is invisible
to the running app — the compose file runs `pnpm install` on every start for
exactly this reason, but only on *start*.

```bash
pnpm add <pkg>                       # host: updates package.json + lockfile
docker restart artical-backoffice-1  # container: actually installs it
```

**The symptom is not "module not found".** Vite's dev URLs embed the pnpm
dependency hash and an optimizer stamp:

```
/_nuxt/app/node_modules/.pnpm/nuxt@4.5.2_…_a73835c6dfc4170a6ce7c88052f8f432/…/entry.async.js
/_nuxt/assets/css/main.css
```

Installing anything changes that hash. A browser tab still holding the previous
page then requests the old URLs and gets **404 on `entry.async.js` and
`main.css`** — the client bundle never loads, so the page does not hydrate. It
looks like the app is broken rather than like a stale tab.

Fix: restart the container, then **hard reload** the browser (⇧⌘R). A normal
refresh can reuse the cached document and reproduce it.

## Port 3001 is pinned, and that makes origin collisions likely

Kratos advertises `http://localhost:3001/.ory/` in `serve.public.base_url`, so
this app cannot simply move to another port — see
`infrastructure/compose/docker-compose.sites.yml`.

The consequence: **any other local project that has ever used port 3001 shares
this browser origin**, and browsers key cache, storage, and service workers by
origin. A cached document from that other project can be served to you here, and
its asset URLs 404 because they point into *its* directory.

Diagnosed once, 2026-08-09. The 404s looked like ours:

```
GET /_nuxt/Users/…/Documents/nuxt/novuxt/app/assets/css/main.css      404
GET /_nuxt/Users/…/novuxt/node_modules/.pnpm/nuxt@4.4.8_…/entry.async.js  404
```

Two tells that it is **not** this app:

- the path contains another project's directory, and this app runs in a
  container where every path is `/app/…` — it can never emit `/Users/…`
- the nuxt version does not match this project's

`entry.async.js` is the client bootstrap, so when it 404s nothing hydrates and
the page looks blank or dead.

Fix in the browser: **Clear site data** for `localhost:3001` (DevTools →
Application → Storage) and unregister any service worker listed there. Moving
the *other* project to a different port is the durable fix, since this one's port
is pinned by Kratos.

## Response types

Hand-written in `app/types/api.ts` from `../core-engine/docs/api-reference.md`.
No codegen, no shared package — decided 2026-08-08.

Nothing checks these against the backend at build time, so **read that doc before
typing a response, and update it when an endpoint changes.** A stale entry there
is worse than a missing one, because it will be trusted.

## Rules

- No business logic, no tenant filtering logic, no direct database access.
- Role-based UI hiding is **cosmetic**. The API enforces roles; hiding a button is
  not a permission check.
- No secrets in `public` runtime config — anything sensitive is server-only.
- Tenancy is never chosen in the UI — for **authors**, who belong to exactly one
  tenant, resolved server-side from their identity. The single exception is the
  platform operator on `/authors`: they have no tenant at all, so naming one is
  the whole job. It comes from a list the API gave them, never typed, and the
  API refuses an author principal on that route regardless (2026-11-10).
- **`NUXT_API_BASE_URL` points at the gateway, never at the API.** Requests must
  pass through Kong and Oathkeeper to have an identity attached.
- **Render Kratos `ui.nodes` faithfully.** Filtering the node list to "the fields
  I recognise" drops the `csrf_token` hidden node and every submit starts failing.
- **A 403 is not a 401.** 401 means log in; 403 means the session is valid but the
  identity isn't provisioned. Redirecting a 403 to the login page is an infinite
  loop — see `app/pages/auth/error.vue`.
