# API reference — the response contract

**This file is the contract between the backend and every frontend.** Read it
before implementing or changing any endpoint, and update it in the same change.

## Why this file exists

The frontends are separately deployed and cannot import types from
`core-engine`. There is no codegen and no shared package — decided 2026-08-08.
Instead, **this document is the source of truth**, and each frontend hand-writes
types from it.

That only works if two rules hold:

1. **Change this file in the same commit as the endpoint.** A hand-written type
   can only stay honest against a spec that is current. A stale entry here is
   worse than no entry, because it will be trusted.
2. **Update the Bruno request in `/api` too.** Bruno is how you check the
   documented shape against the running one. Docs plus an executable request is
   what substitutes for compile-time enforcement.

If this drifts often enough to be untrustworthy, that is the signal to revisit
codegen from Swagger (`@nestjs/swagger` is already wired, so the spec exists) —
not a reason to quietly stop updating it.

Conventions — envelope, pagination, error shape, status codes — live in
`api-conventions.md`. This file is shapes only.

---

## Field conventions

| | |
|---|---|
| Timestamps | ISO 8601 UTC strings on the wire. Never a local-time string. |
| Ids | UUID v7 strings. |
| Absent vs empty | `null` means "does not apply"; `[]` means "none yet". Never conflate. |
| Counts | JSON numbers. Postgres returns `count()` as a bigint that the driver hands back as a **string** — cast at the repository boundary or the UI renders quoted numbers. |

---

## `GET /admin/v1/me`

The current principal. The backoffice calls this after login to decide what to
render. **Built.**

A discriminated union on `kind`. Not one shape with optional fields — a platform
admin genuinely has no tenant, and `null` there means "does not apply", not
"unknown".

```jsonc
// kind: "author"
{
  "kind": "author",
  "id": "019fdc…",           // author id
  "username": "mara-okonkwo", // null on rows predating the profile feature
  "name": "Mara Okonkwo",
  "tenantId": "0198f000-…",
  "tenantName": "Technology Site",  // so the chrome can name the site without a 2nd request
  "role": "admin",            // admin | editor | contributor — read from Keto per request
  "permissions": ["dashboard.read", "articles.read", "articles.write"],
  "tier": null,               // operator tier; null for an author
  "platformPermissions": []   // empty for an author
}
```

```jsonc
// kind: "platform-admin"
{
  "kind": "platform-admin",
  "id": "019fdcce-…",         // platform admin id
  "username": "superadmin",
  "name": "Platform Owner",
  "tenantId": null,           // has no tenant, by design
  "tenantName": null,         // same
  "role": null,               // has no tenant role, by design
  "permissions": [],          // no tenant permissions, by design
  "tier": "super_admin",      // super_admin | admin — from Keto
  "platformPermissions": ["platform.operate", "platform.manage_platform_admins",
                          "platform.oversee_content"]
}
```

`permissions` and `platformPermissions` are what the UI branches on to show or
hide controls — never on `role` or `tier` names. `tier` reaches the wire for
display only. Tier `admin` holds `platform.operate`; `super_admin` additionally
holds `platform.manage_platform_admins` and `platform.oversee_content`.

`tenantName` is null for an author only if the tenant row vanished underneath
them — a broken FK, not a normal state. The admin chrome renders without a site
name rather than failing every page on it.

**Not returned, deliberately:** the Kratos identity id. It is an internal join
key; echoing it back puts it in browser memory, logs, and error reports for no
benefit.

`tenantId` is returned **as a display label only**. It is never accepted back as
input — every tenant-scoped query resolves the tenant server-side from the
principal.

Errors: `401` no identity header (edge misconfigured — should be unreachable),
`403` identity valid but not provisioned, or deactivated. Guard refusals are
top-level `{ "code", "message" }` — see [Guard refusals](#guard-refusals-and-503s).
`503` `ACCESS_UNAVAILABLE` when Keto cannot answer: the role and tier are read
from Keto per request, so no answer means no access, never a default.

---

## `GET /admin/v1/dashboard`

The first screen after login. **Built.**

Also a union on `kind`, chosen by the resolved principal — the caller cannot ask
for the other shape.

```jsonc
// kind: "author"
{
  "kind": "author",
  "tenantName": "Technology Site",
  "role": "admin",
  "articles": { "published": 6, "draft": 1, "total": 7 },  // whole tenant
  "mine":     { "published": 6, "draft": 1, "total": 7 },  // this author only
  "mediaCount": 0,                                          // live rows, excludes soft-deleted
  "recent": [                                               // most recently EDITED, any status
    {
      "id": "019fdc…",
      "title": "…",
      "slug": "…",
      "status": "draft",              // draft | published
      "publishedAt": null,            // null while never published
      "updatedAt": "2026-08-08T04:12:00.000Z",
      "authorName": "Mara Okonkwo",
      "categoryName": "Reviews"       // null when uncategorised
    }
  ]
}
```

`recent` is ordered by `updated_at` descending, capped at 8. Deliberately not by
`published_at`: the question is "what has been worked on", and publish-date order
buries every draft regardless of how recently it was edited.

`articles` and `mine` are separate because they answer different questions — "how
is the site doing" versus "what have I left unfinished". A contributor needs the
second one regardless of the first.

```jsonc
// kind: "platform-admin"
{
  "kind": "platform-admin",
  "tenantCount": 2,
  "authorCount": 2,          // summed across tenants
  "tenants": [
    {
      "id": "0198f000-…",
      "name": "Gaming Site",
      "domain": "gaming-site.localhost",
      "nicheLabel": "gaming",
      "authorCount": 1,
      "publishedCount": 6,
      "draftCount": 1,
      "views30d": 1402         // null = analytics not provisioned, or unavailable
    }
  ]
}
```

**AGGREGATE COUNTS ONLY, and this is the design rather than an omission.** No
article titles, slugs, excerpts, or content. Root `CLAUDE.md` §1 gives a platform
admin no access to any tenant's content; a count answers "is this site alive and
being worked on", which is an operator's question, without exposing anything
anyone wrote.

Adding a title to this payload is a reversal of §1 and needs deciding, not a
field addition.

`views30d` is readership over the last 30 **UTC** days, from Umami — an aggregate
like the counts beside it. It is null when the site has no analytics website or
the analytics store is down; the rest of the payload is unaffected either way.

---

## `GET /admin/v1/dashboard/analytics?range=&tz=`

Readership and editorial analytics for the dashboard. **Built** (backend);
plan and rationale in `docs/proposals/dashboard-analytics-umami.md`.

| Query | |
|---|---|
| `range` | `7d` \| `30d` \| `90d`, default `30d` |
| `tz` | the **viewer's** IANA zone, default `UTC`. Decides where each day begins; stored instants are UTC regardless. An unknown zone is a **400**, never silently UTC. |

Tenant authors only — a platform admin gets **403** (their figure is `views30d`
above). **Scope is decided by role:** a contributor gets `scope: "mine"` (only
their own articles, no authors, no site-wide visitors or sources); editors and
admins get `scope: "site"`.

```jsonc
{
  "range": "30d",
  "timezone": "Asia/Phnom_Penh",
  "scope": "site",                                   // "mine" for contributors
  "current":  { "from": "2026-08-13T17:00:00.000Z", "to": "2026-09-12T10:04:00.000Z" },
  "previous": { "from": "2026-07-14T17:00:00.000Z", "to": "2026-08-13T10:04:00.000Z" },  // adjacent, EXACTLY as long

  "editorial": {                                     // always present — our own database
    "published": { "current": 3, "previous": 4 },
    "publishedByDay": [ { "date": "2026-08-14", "count": 0 } ],   // dense, local dates
    "pipeline": {                                    // drafts; blockers OVERLAP
      "ready": 2, "needsExcerpt": 1, "needsCover": 1,
      "lastPublishedAt": "2026-09-08T09:12:00.000Z"  // null if nothing published
    }
  },

  "authors": [                                       // null for contributors
    { "authorId": "…", "name": "Mara Okonkwo", "published": 2, "views": 1300 }
  ],                                                 // sorted by NAME, unranked; views null unless readership ok

  "readership": {
    "status": "ok",                                  // | "not-connected" | "unavailable" → no other keys
    "views":    { "current": 2107, "previous": 1786 },
    "visitors": { "current": 1402, "previous": 1210 },       // null in "mine"
    "firstWeekViewsPerNewArticle": 412,              // null if no article has a complete first week
    "daily": [ { "date": "2026-08-14", "views": 40 } ],       // dense
    "topArticles": [
      { "articleId": "…", "title": "…", "slug": "…", "authorName": "…",
        "categoryName": "Guides", "publishedAt": "…",
        "coverThumbnail": "https://…/thumb.webp", "views": 612,
        "daily": [3, 5, 9] }                         // aligned to readership.daily
    ],
    "byCategory": [                                  // article views only; shares sum to exactly 1
      { "categoryId": "…", "name": "Guides", "retired": false, "views": 1160, "share": 0.55 },
      { "categoryId": null, "name": "Uncategorised", "retired": false, "views": 40, "share": 0.019 }
    ],
    "sources": [ { "source": "facebook.com", "views": 900 },  // null in "mine"
                 { "source": "Direct / internal", "views": 310 } ]
  }
}
```

Rules worth knowing:

- **`readership.status` is not an error channel.** `not-connected` (no analytics
  website — `task analytics:provision`) and `unavailable` (Umami down/slow) both
  return **200** with `editorial` intact. Render the editorial half regardless.
- **Views are Umami's**: once per article per browser session, bot-filtered.
  They can differ slightly from the counter the sites show readers, which reads
  `article_view_counts`.
- **Paths are joined to articles in our database.** Views of pages that are not
  a published article (home, category pages, deleted articles) count in
  `views` but never appear in `topArticles`, `byCategory` or `authors`.
- **`firstWeekViewsPerNewArticle`** averages only articles whose first seven
  days are over — a just-published article would drag it toward zero.
- **Sources** collapse hostnames (`l.facebook.com`, `m.facebook.com` →
  `facebook.com`); `Direct / internal` is everything without an external
  referrer, same-site navigation included.
- **`coverThumbnail`** is the 400×225 `thumb` rendition, falling back to the original cover while the worker is still deriving it (a few seconds after upload). For previews only — never use it as og:image.
- Umami reports are cached for 60 s, so a view appears within a minute.

---

## Admin articles

**Built.** `GET/POST /admin/v1/articles`, `GET/PATCH/DELETE /admin/v1/articles/:id`,
`POST /admin/v1/articles/:id/{publish,unpublish}`.

Roles: `contributor` may list, read, create and edit. **`editor` and above** may
publish, unpublish, and delete — publishing is what a reader sees, so it is not a
contributor's call.

### The article shape

```jsonc
{
  "id": "019fdc…",
  "title": "The repairable phone is back",
  "slug": "the-repairable-phone-is-back",  // derived from the title if omitted
  "status": "draft",                        // draft | published
  "excerpt": null,                          // feeds og:description
  "coverImage": null,                       // feeds og:image, ~1200×630
  "publishedAt": null,                      // ISO 8601 UTC; null while never published
  "updatedAt": "2026-08-09T01:12:00.000Z",
  "authorId": "019fdc…",
  "authorName": "Mara Okonkwo",
  "categoryId": null,
  "categoryName": null,                     // joined on list; null on a single read
  "missingToPublish": ["excerpt", "coverImage"]
}
```

`GET /admin/v1/articles/:id` adds `content` — TipTap block JSON, not HTML.

**`missingToPublish` is the contract that lets the UI show the requirement while
writing** rather than as a 422 at the moment someone hits publish. It is computed
by the aggregate from the same fields `publish()` enforces, so the hint can never
promise something the API refuses. Empty array means ready.

List query: `page`, `perPage` (capped 100), `status`, `authorId`, `categoryId`, `readiness`, `search`.
`readiness` (`ready` | `needs-excerpt` | `needs-cover`) lists DRAFTS by what still
blocks publishing; blockers overlap, and each total equals the matching
dashboard pipeline number — both come from one rule in `domain/readiness.ts`.
`categoryId` is ANDed onto the tenant predicate like every filter, so another
tenant's id simply matches nothing.
Response is the standard `{ data, meta }` envelope, ordered by `updatedAt` desc.

### Rules worth knowing before calling it

| | |
|---|---|
| **Authorship** | Taken from the session. `authorId` in a create body is rejected outright — a contributor must not be able to publish under someone else's byline. |
| **Status** | Not a writable field. Transitions are verbs on sub-resources so their guards cannot be bypassed by a generic PATCH. |
| **Slugs** | Unique **per tenant**, never globally — two sites may both publish `/best-laptops-2026`. |
| **Published slugs are locked** | 409 `ARTICLE_SLUG_LOCKED`. The slug is a live URL already shared, indexed, and cached in ISR pages that only revalidate on publish. Unpublish first. |
| **Publishing is idempotent** | Re-publishing does not move `publishedAt`, and unpublishing does not clear it — it is the canonical *first* publication date. |
| **Cross-tenant** | **404, never 403.** A 403 confirms the article exists. |
| **categoryId** | Verified against the caller's tenant on create, and on update **only when it changes**. Choosing a foreign or retired category is **404 `CATEGORY_NOT_FOUND`**; re-sending the article's current category is accepted even if it has since been retired. |

### Why `categoryId` is checked in the application, not by the database

The foreign key on `articles.category_id` references `categories.id` and carries
no tenant predicate, so Postgres will happily store **another tenant's** category
on an article. Confirmed by probe before the check existed: a technology article
accepted a gaming category and the request returned 200.

The repository lookup is tenant-scoped and excludes soft-deleted rows, so the
same check also stops an article being *newly* filed under a retired section.

It runs on update only when `categoryId` changes. It used to run on every PATCH,
and the editor re-sends the current category on save — so an article whose
section had been retired could not be saved at all, not even to fix a typo
(reproduced before the fix). The backoffice now also omits an unchanged
`categoryId`; the API does not rely on that.

### Error codes

| Code | Status | Means |
|---|---|---|
| `ARTICLE_MISSING_EXCERPT` | 422 | Cannot publish; both fields feed the share preview |
| `ARTICLE_MISSING_COVER_IMAGE` | 422 | Same |
| `ARTICLE_EMPTY_TITLE` | 422 | Title was blank or whitespace |
| `ARTICLE_UNSLUGGABLE_TITLE` | 422 | Title is punctuation-only and produces no URL |
| `ARTICLE_DUPLICATE_SLUG` | 409 | Slug already used **on this site** |
| `ARTICLE_SLUG_LOCKED` | 409 | Slug change attempted on a published article |
| `ARTICLE_NOT_FOUND` | 404 | Missing, or another tenant's |

---

## `GET /public/v1/articles`

Published articles for the calling tenant, paginated. **Built.**

Authenticated by a site access token: the site's server sends
`Authorization: Bearer <Hydra access token>` (OAuth2 client-credentials, scope
`public.read`; `public.views` for `POST /views`). Oathkeeper introspects it and
the API resolves the tenant from the token's client id
(`tenants.hydra_client_id`). Tenancy is never in the token body and never a
query parameter. No token → `401`; a token without the needed scope → `403`.
See `auth-request-flow.md` "Public routes".

```jsonc
{
  "data": [
    {
      "id": "019fdc…",
      "title": "…",
      "slug": "…",
      "excerpt": "…",              // never empty — publishing requires it
      "coverImage": "https://…",   // absolute, public, no expiry — this is og:image
      "publishedAt": "2026-08-01T09:00:00.000Z",
      "categorySlug": "reviews",   // null when uncategorised
      "authorName": "Mara Okonkwo",
      "authorUsername": "mara-okonkwo", // null → byline renders unlinked
      "authorAvatarUrl": null           // null is the COMMON case; render a fallback
    }
  ],
  "meta": { "page": 1, "perPage": 20, "total": 7 }
}
```

Query: `page`, `perPage` (capped 100), `categorySlug`, `authorUsername`.

---

## `GET /public/v1/articles/:slug`

One published article. **Built.** Everything from the list item, plus:

```jsonc
{
  "content": { "type": "doc", "content": [] },  // TipTap block JSON, NOT html
  "author": {                                    // null when the author has no username
    "username": "mara-okonkwo",
    "name": "Mara Okonkwo",
    "quote": "…",
    "email": null,      // null unless contact_public — already redacted server-side
    "telegram": null,   // same
    "avatarUrl": null
  }
}
```

`email` and `telegram` arrive **already redacted** by `toPublicProfile` according
to the author's `contact_public` opt-in. Never re-derive that rule in a frontend,
and never add a raw contact field to a public DTO.

A slug belonging to another tenant returns **404, not 403** — a 403 would confirm
the resource exists. `tenant-isolation.md`.

---

## `GET /public/v1/authors/:username`

An author's profile plus their published articles. **Built.** Usernames are
normalised (trim + lowercase) before lookup, so `/author/Jane` and `/author/jane`
resolve to one page rather than one 404.

---

## `POST /public/v1/views`

Records that a published article was read. Sites call it from their own Nitro
route (the site's client secret never reaches a browser), once per article per
browser session. Requires a token with scope `public.views`; a read-only token
gets `403`.

```jsonc
// request
{ "articleId": "019fd634-…",
  "referrer": "https://l.facebook.com/…",   // optional; omit for same-site navigation
  "language": "en-GB",                      // optional, ≤35
  "screen": "1440x900" }                    // optional, /^\d{2,5}x\d{2,5}$/
// response
{ "total": 42 }
```

404 for an unknown, unpublished or other-tenant article — indistinguishable on
purpose. After the view is counted in `article_views`, it is forwarded to Umami
fire-and-forget; a dead Umami changes neither the response nor its latency
beyond nothing. The page path and title sent to Umami come from the article
row, never from this body. Optional `X-Reader-Ip` / `X-Reader-User-Agent`
headers (set by the site's server) feed geo, device and bot detection; neither
is stored or logged by the API.

**Gateway note:** this is a separate Kong service (`public-write-api`). Kong is
DB-less and reads its config only at start — after changing
`infrastructure/kong/kong.template.yml`, re-render and restart Kong, or the
route silently does not exist (found 2026-09-12: this route had been missing
for weeks, so no site view was ever recorded).

## Media

`POST /admin/v1/media/presign`, `POST /admin/v1/media/:id/confirm`,
`GET /admin/v1/media`, `GET /admin/v1/media/:id`, `DELETE /admin/v1/media/:id`.
**Built.** The flow itself is in `media-and-uploads.md` — uploads go browser →
MinIO directly and never through a frontend server route.

### `status` has FOUR values, not three

```
pending → processing → ready
                    ↘ failed
```

Worth stating plainly because omitting `processing` is the easy mistake and it
breaks polling in a way that looks like success: a client that waits only while
`pending` stops the instant the worker claims the row, and reports a
half-processed image as finished. The Swagger enum itself had this bug.

`url` is valid the whole time — it points at the original, which exists from
confirm onward. `variants` (`og`, `card`, `thumb`, `avatar`) only populate on
`ready`, so render the original until then rather than waiting.

---

## Categories

Tenant taxonomy — and, directly, each site's navigation. Reads are
contributor-and-above (an author needs the picker); writes are
**editor-and-above**, because a slug is a public section URL and the order is
the nav.

### The category shape

```jsonc
{
  "id": "019fdc…",
  "name": "Reviews",
  "slug": "reviews",            // URL segment: /category/:slug
  "description": null,          // ≤300 chars; section page + meta description
  "position": 2,                // ascending nav order
  "articleCount": 2,            // ALL statuses, drafts included
  "retiredAt": null             // ISO 8601 UTC when retired
}
```

`articleCount` deliberately spans every status: an editor deciding whether to
retire a section needs to know about drafts filed under it, not only what
readers can see. **That is also why it never appears on the public shape.**

### `GET /admin/v1/categories[?include=retired]`

`{ data: Category[] }`. Live categories in nav order. With `include=retired`,
retired ones follow — the categories page asks for them, the article picker does
not. A retired row's `position` is stale; ignore it.

### `POST /admin/v1/categories`

```jsonc
{ "name": "Hardware Reviews", "slug": "hardware", "description": "…" }   // slug, description optional
```

Returns the category. Omit `slug` and it is derived from the name by the same
`slugify` used for articles — the rule lives in `@core/shared` precisely so the
two cannot drift. A new category lands **last** in the nav; appearing first would
reshuffle a live site as a side effect of creating something.

### `PATCH /admin/v1/categories/:id`

Any of `name`, `slug`, `description` (`null` clears it). Returns the category.
Live categories only — restore a retired one first.

**A rename does not move the slug.** The URL only changes when `slug` is sent.

**A slug change leaves a redirect.** The old slug is written to
`category_slug_redirects` in the same transaction, pointing at the category
(not at the new slug), so a section renamed twice sends both old slugs straight
to the current one. A live category always beats a redirect: creating or
restoring a category with a redirected slug removes that redirect.

### `DELETE /admin/v1/categories/:id`

```jsonc
{ "deleted": true }
```

**Soft delete, and it is not blocked by usage.** Articles keep their
`category_id`, and the admin keeps showing the label. On the public surface the
section disappears: it leaves the nav, `/category/:slug` 404s, and its articles'
`categorySlug` becomes `null` so no card links to a dead section. The slug is
immediately reusable — the unique index is partial (`WHERE deleted_at IS NULL`).

### `POST /admin/v1/categories/:id/restore`

Returns the category, live again and placed **last** in the nav. Its articles
never lost their `category_id`, so they reappear under it as they were.
Idempotent — restoring a live category returns it unchanged.

409 `CATEGORY_SLUG_TAKEN` if a live category took the slug while this one was
retired. Change that one's slug first.

### `POST /admin/v1/categories/reorder`

```jsonc
{ "ids": ["019fdc…", "019fdd…", "…"] }   // EVERY live id, in the new order
```

Returns `{ data }` — the live list in its new order. Anything other than exactly
the tenant's live ids, each once, is **409 `CATEGORY_ORDER_STALE`** with
`details: { missing, unknown, duplicated }`. Refused rather than guessed at: the
usual cause is a colleague creating or retiring a category since the page
loaded, and a partial order would leave two sections sharing a position. A
retired or foreign id counts as `unknown`.

### `GET /public/v1/categories`

```jsonc
{ "data": [ { "name": "Reviews", "slug": "reviews", "description": null } ] }
```

Live only, **in nav order**. A separate shape, not the admin one with fields
stripped — no ids, no `position`, and no `articleCount`, which counts drafts.

### `GET /public/v1/categories/:slug`

What `/category/:slug` on a site should do:

```jsonc
{ "kind": "category", "name": "Reviews", "slug": "reviews", "description": null }
{ "kind": "redirect", "slug": "kit-and-gear" }   // renamed — answer with a 301 there
```

404 `CATEGORY_NOT_FOUND` for no such section, a retired one, or a redirect
pointing at a retired one. The slug is lowercased before lookup, so
`/category/Reviews` resolves (and the sites 301 it to the canonical case).

The redirect is reported in the **body**, not as an HTTP 301. The sites call
this server-side with `$fetch`, which follows redirects silently — a 301 would
hand the page the new category with no sign it had moved, and it could never
redirect the reader's browser.

### Caching

Kong caches public reads for 60s; each site caches the nav list and each slug
resolution in Nitro for 300s; section pages are ISR for 600s. An edit therefore
takes up to ~10 minutes to show on a section page. Fine for navigation; do not
build a flow where an editor expects to confirm a change visually. The
categories page says so.

### Error codes

| Code | Status | When |
|---|---|---|
| `CATEGORY_NAME_EMPTY` | 422 | name blank or whitespace |
| `CATEGORY_NAME_UNSLUGGABLE` | 422 | nothing sluggable in it — would yield `/category/` |
| `CATEGORY_SLUG_TAKEN` | 409 | another live category in this tenant owns that slug (create, slug change, restore) |
| `CATEGORY_ORDER_STALE` | 409 | reorder body is not exactly the live ids, each once |
| `CATEGORY_NOT_FOUND` | 404 | no such id **or** it belongs to another tenant; on the public resolve, no live section |

---

## Authors

Who has access to a site. **Two surfaces**, because two kinds of principal ask:

| | `/admin/v1/authors` | `/admin/v1/platform/...` |
|---|---|---|
| Caller | a site **admin** | a **platform admin** |
| Site | from the session — the body cannot override it | named in the **path** |
| Can do | invite, re-issue, edit, deactivate, reactivate | list and invite only |

Separate controllers, not one with an optional `tenantId`. A site admin's
endpoint keeps its single hard rule ("the site comes from the session") literally
true, and an author principal cannot reach the platform surface at all —
`@PlatformAdminOnly` refuses them before any handler runs.

Editing and withdrawing access stay with the site's own admins (decision A3), so
the operator can bootstrap a site and then stays out of it.

### The author shape

```jsonc
{
  "id": "019fdc…",
  "username": "nina-sato",      // login identifier AND /author/:username. FIXED.
  "name": "Nina Sato",
  "email": "nina@example.com",  // contact address, NOT a credential
  "role": "contributor",        // admin | editor | contributor | null — from Keto
  "status": "invited",          // active | invited | deactivated — DERIVED
  "lastSeenAt": null,           // null => never signed in => "invited"
  "deactivatedAt": null,
  "contactPublic": false,
  "publishedCount": 0,
  "draftCount": 0
}
```

**`status` is derived from two timestamps, never stored.** `deactivatedAt` set →
`deactivated`; otherwise `lastSeenAt` null → `invited`, else `active`. That is
how an unaccepted invite is told from an active account without asking Kratos
whether a password exists. `lastSeenAt` is written by the guard, throttled to
once an hour, so it is "roughly when", not an audit trail.

**`role` is read from Keto and is nullable.** `null` means no role has been
assigned (for example an invite whose role write failed): that person is refused
with `403 NO_ROLE` until a role is set. It is never defaulted.

**`admin` is not assignable by a site.** A site has exactly one admin, appointed
(and replaced) only by a platform operator — see
[Platform: sites](#platform-sites). On the site-admin endpoints,
`POST /admin/v1/authors` with `role: "admin"`, and `PATCH /admin/v1/authors/:id`
that sets `role: "admin"` or changes the current admin's role, are refused with
`403 ADMIN_ROLE_NOT_ASSIGNABLE`. The platform invite
(`POST /admin/v1/platform/tenants/:tenantId/authors`) may grant `admin`; the
previous admin becomes an editor.

`kratosIdentityId` is **never** exposed — it identifies the account to the
identity service.

### `GET /admin/v1/authors?status=&role=&search=`

`{ "data": [ Author ] }` — everyone on the caller's site, deactivated included.
Filters are applied in the application, not SQL, because `status` is derived.

### `POST /admin/v1/authors`

```jsonc
{ "username": "nina-sato", "name": "Nina Sato", "email": "nina@example.com", "role": "contributor" }
```

→ `201 { "author": Author, "invite": { "link": "…", "expiresAt": "…" } }`

Creates a login with **no password** and returns a single-use recovery link.
Nobody ever handles another person's password.

**The link is shown once and is not stored anywhere.** There is no endpoint that
returns it again — use the re-issue route below while the invite is unaccepted.

### `POST /admin/v1/authors/:id/invite-link`

→ `200 { "link": "…", "expiresAt": "…" }`. A fresh link while the first is
unaccepted. 409 once they have signed in, or if they are deactivated.

### `PATCH /admin/v1/authors/:id`

`{ name?, email?, role? }`. **Username is absent on purpose** — it is the login
identifier and a public URL, and sending it is a 400.

### `POST /admin/v1/authors/:id/deactivate` · `/reactivate`

→ `200 Author`. Deactivation is three layers: the row (`deactivated_at`, so the
API refuses from the next request), the Kratos identity (`state: inactive`), and
session revocation. Any one alone leaves a hole. Their articles stay published;
their public author page 404s and bylines render unlinked.

### `GET /admin/v1/platform/tenants`

Moved: see [Platform: sites](#platform-sites). The response is now `TenantAdminDto`.

### `GET /admin/v1/platform/tenants/:tenantId/authors`

Permission `platform.operate`. → `{ "data": [ Author ] }`. The same author shape, for a named site.

### `POST /admin/v1/platform/tenants/:tenantId/authors`

Permission `platform.operate`. Same body and same `201` response as the site-admin invite — it is the same use
case, reached with the tenant from the path instead of the session. `404` if
there is no such site, checked **before** anything is created: otherwise an
invite against a bad id would leave a Kratos identity attached to a row nobody
can reach.

### Error codes

| Code | Status | When |
|---|---|---|
| `AUTHOR_USERNAME_TAKEN` | 409 | That username exists — possibly on another site (see below) |
| `AUTHOR_EMAIL_IN_USE` | 409 | That address already has an account, anywhere |
| `AUTHOR_USERNAME_INVALID` | 422 | Fails the shared username rule |
| `AUTHOR_NOT_FOUND` | 404 | No such author, **or** they belong to another site |
| `ADMIN_ROLE_NOT_ASSIGNABLE` | 403 | A site admin tried to grant `admin`, or to change the admin's role |
| `AUTHOR_SELF_DEACTIVATION` | 409 | You cannot withdraw your own access |
| `AUTHOR_DEACTIVATED` | 409 | Edit or re-issue on a deactivated author — reactivate first |
| `AUTHOR_ALREADY_ACTIVE` | 409 | Re-issue an invite for someone who has already signed in |
| `IDENTITY_UNAVAILABLE` | 503 | Kratos did not respond. Safe to retry |
| `ACCESS_UNAVAILABLE` | 503 | Keto did not respond. Nothing was changed; retry |

**Conflicts cross site boundaries, by design.** Kratos enforces username and
email uniqueness installation-wide, so a 409 can mean "taken on another site".
Usernames are already public; an email conflict leaks only that the address has
an account somewhere. Accepted and recorded (decision B5).

---

## Platform: sites

Running sites — the operator's surface. Base path `/admin/v1/platform/tenants`.
**Built 2026-12-17.**

Each route carries exactly one permission, checked against Keto:

- `platform.operate` — an operator on the platform as a whole (tier `admin` and
  `super_admin`).
- `site.<x>` — an operator on **the site named by `:tenantId` in the path**. The
  site comes from the path and is never read from a body.

An author principal is refused on every route (`403`). Error bodies are listed in
[Errors on the operator surfaces](#errors-on-the-operator-surfaces).

### The site shape (`TenantAdminDto`)

```jsonc
{
  "id": "0198f000-…",
  "name": "Technology Site",
  "domain": "news.example.com",
  "nicheLabel": "Technology",
  "hydraClientId": "site-technology",  // null = no credentials yet; regenerate to create them
  "admin": {                           // null = no admin appointed yet
    "authorId": "019fdc…",
    "username": "nina-sato",           // null on rows predating the profile feature
    "name": "Nina Sato"
  },
  "authorCount": 4,                    // people with access, deactivated included
  "publishedCount": 12,
  "draftCount": 3
}
```

Counts only, never content. `admin` is null also when Keto names an admin whose
row is gone.

### `GET /admin/v1/platform/tenants`

Permission `platform.operate`. → `{ "data": [ TenantAdminDto ] }`

Every site. Deliberately unscoped: the caller has no tenant of their own and
choosing one is the point. This replaces the earlier
`{ id, name, domain, nicheLabel, authorCount }` shape; the new fields are
`hydraClientId`, `admin`, `publishedCount`, `draftCount`.

### `POST /admin/v1/platform/tenants`

Permission `platform.operate`. Creates the site, its API credentials and its
access entry.

```jsonc
// request — all required, trimmed
{ "name": "Gaming Site",        // 1–120
  "domain": "play.example.com", // 1–253, a bare hostname
  "nicheLabel": "Gaming" }      // 1–60
// 201
{ "tenant": TenantAdminDto,
  "credentials": { "clientId": "…", "clientSecret": "…" } }   // ONE-TIME SECRET
```

> **`credentials.clientSecret` is shown once.** It is never stored and no
> endpoint returns it again; losing it means regenerating. Do not log it.

Errors: `400` DTO validation; `409 TENANT_DOMAIN_TAKEN`;
`422 TENANT_DOMAIN_INVALID`; `422 TENANT_FIELD_INVALID`; `403`;
`503 CREDENTIALS_UNAVAILABLE` / `ACCESS_UNAVAILABLE`.

### `PATCH /admin/v1/platform/tenants/:tenantId`

Permission `site.edit_domain`. Edit name, niche label, domain. Omitted fields are
untouched. Changing the domain changes where the site is served.

```jsonc
{ "name"?: "…", "domain"?: "…", "nicheLabel"?: "…" }   // same limits as create
```

→ `200 TenantAdminDto`. Errors: `400`; `404 TENANT_NOT_FOUND`;
`409 TENANT_DOMAIN_TAKEN`; `422 TENANT_DOMAIN_INVALID` / `TENANT_FIELD_INVALID`;
`403`.

### `POST /admin/v1/platform/tenants/:tenantId/credentials/regenerate`

Permission `site.manage_credentials`. No body. Issues a new API secret; the old
one stops working immediately (Oathkeeper/Kong caches may honour an already
validated token for up to 60 s). A site with no credentials yet gets them created.

```jsonc
// 200
{ "clientId": "site-technology", "clientSecret": "…" }   // ONE-TIME SECRET
```

> **`clientSecret` is shown once.** Redeploy the site with it.

Errors: `404 TENANT_NOT_FOUND`; `403`; `503 CREDENTIALS_UNAVAILABLE` (retry).

### `POST /admin/v1/platform/tenants/:tenantId/admin`

Permission `site.appoint_admin`. Appoints the site's one admin. Send **exactly
one** of `authorId` or `invite`:

```jsonc
// promote an existing author of THIS site
{ "authorId": "019fdc…" }
// or create a new person as admin
{ "invite": { "username": "nina-sato",   // 3–64
              "name": "Nina Sato",       // 1–120
              "email": "nina@example.com" } }
// 201
{
  "admin": { "authorId": "…", "username": "nina-sato", "name": "Nina Sato" },
  "previousAdminId": "019fdc…",    // demoted to editor; null = there was none
  "invite": { "link": "…", "expiresAt": "2026-12-20T00:00:00.000Z" }  // ONE-TIME LINK
}
```

`invite` (the response field) is present **only** when a new person was invited.
The link is single-use, **shown once** and not stored.

Errors: `400` both or neither of `authorId` / `invite`, or invalid fields;
`404 TENANT_NOT_FOUND` / `AUTHOR_NOT_FOUND` (no such site, or the author belongs
to another site); `409 AUTHOR_USERNAME_TAKEN` / `AUTHOR_EMAIL_IN_USE` /
`AUTHOR_DEACTIVATED`; `422 AUTHOR_USERNAME_INVALID`; `403`;
`503 IDENTITY_UNAVAILABLE` / `ACCESS_UNAVAILABLE`.

---

## Platform: admins

Managing the operators themselves. Base path `/admin/v1/platform/admins`.
**Built 2026-12-17.** Every route requires **`platform.manage_platform_admins`**,
which only tier `super_admin` holds. Tier `admin` gets `403` on all of them.

### The platform admin shape

```jsonc
{
  "id": "019fdcce-…",
  "username": "ops-sam",
  "name": "Sam Ops",
  "email": "sam@example.com",
  "tier": "admin",        // super_admin | admin | null — from Keto; null = no tier, can do nothing
  "isActive": true,
  "createdAt": "2026-12-17T08:00:00.000Z"
}
```

### `GET /admin/v1/platform/admins`

→ `{ "data": [ PlatformAdmin ] }` — every operator, active or not.

### `POST /admin/v1/platform/admins`

```jsonc
{ "username": "ops-sam",   // 3–64
  "name": "Sam Ops",       // 1–120
  "email": "sam@example.com",
  "tier": "admin" }        // super_admin | admin
// 201
{ "admin": PlatformAdmin,
  "invite": { "link": "…", "expiresAt": "…" } }   // ONE-TIME LINK
```

Creates a login with **no password**; the link sets one. **Shown once**, not
stored — re-issue it with `invite-link` below.

Errors: `400`; `409 AUTHOR_USERNAME_TAKEN` / `AUTHOR_EMAIL_IN_USE` (installation
wide); `422 AUTHOR_USERNAME_INVALID`; `403`;
`503 IDENTITY_UNAVAILABLE` / `ACCESS_UNAVAILABLE`.

### `PATCH /admin/v1/platform/admins/:platformAdminId`

`{ "tier": "super_admin" | "admin" }` → `200 PlatformAdmin`. Not your own tier,
and never the last active super admin.

Errors: `400`; `404 PLATFORM_ADMIN_NOT_FOUND`;
`403 PLATFORM_ADMIN_SELF_MODIFICATION` (your own account);
`409 LAST_SUPER_ADMIN`; `403`; `503 ACCESS_UNAVAILABLE`.

### `POST /admin/v1/platform/admins/:platformAdminId/deactivate`

No body → `204`. Refused on their next request; the login is disabled and
sessions are ended. Errors: `404 PLATFORM_ADMIN_NOT_FOUND`;
`403 PLATFORM_ADMIN_SELF_MODIFICATION`; `409 LAST_SUPER_ADMIN`.

### `POST /admin/v1/platform/admins/:platformAdminId/reactivate`

No body → `204`. They sign in again; sessions are not restored.
Errors: `404 PLATFORM_ADMIN_NOT_FOUND`.

### `POST /admin/v1/platform/admins/:platformAdminId/invite-link`

No body → `200 { "link": "…", "expiresAt": "…" }` — a fresh **one-time** link
for an operator who has not set a password. Errors: `404 PLATFORM_ADMIN_NOT_FOUND`.

---

## Platform: oversight and moderation

A super admin's read access to any site's content, plus moderation. Base path
`/admin/v1/platform/tenants/:tenantId`. **Built 2026-12-17.** Every route names
the site in the path; an unknown site is `404 TENANT_NOT_FOUND`. Tier `admin`
gets `403` on all of them.

| Route | Permission |
|---|---|
| `GET …/articles`, `GET …/articles/:articleId`, `GET …/dashboard` | `site.oversee` |
| `POST …/articles/:articleId/force-draft`, `DELETE …/articles/:articleId` | `site.moderate` |

### `GET /admin/v1/platform/tenants/:tenantId/articles?status=&search=&limit=&offset=`

Read-only. `status`: `draft` | `published` | `deleted` (soft-deleted only);
omitted = **every** article, soft-deleted included. `search`: case-insensitive
title match, ≤120. `limit` 1–100 (default 25), `offset` ≥0 (default 0). A bad
value is a `400`.

```jsonc
{
  "data": [{
    "id": "…", "title": "…", "slug": "…",
    "status": "published",            // draft | published
    "authorId": "…", "authorName": "…",
    "authorUsername": "mara-okonkwo", // null possible
    "categoryName": "Reviews",        // null when uncategorised
    "publishedAt": "…",               // null on a draft
    "updatedAt": "…",
    "deletedAt": null,                // set when soft-deleted
    "deleted": false
  }],
  "total": 41                         // matching rows across all pages
}
```

This list uses `total` at the top level, not the `meta` envelope of the public
list.

### `GET /admin/v1/platform/tenants/:tenantId/articles/:articleId`

One article in full:

```jsonc
{
  "id": "…", "title": "…", "slug": "…", "status": "draft",
  "excerpt": null, "coverImage": null,       // nullable
  "publishedAt": null, "updatedAt": "…",
  "authorId": "…", "authorName": "…",
  "categoryId": null, "categoryName": null,
  "content": { "type": "doc", "content": [] },   // TipTap block JSON
  "deletedAt": null, "deleted": false,
  "deletedByPlatformAdminId": null               // who soft-deleted it
}
```

`404 ARTICLE_NOT_FOUND` for an unknown article or one on another site.

### `GET /admin/v1/platform/tenants/:tenantId/dashboard?range=&tz=`

The same payload and query as
[`GET /admin/v1/dashboard/analytics`](#get-adminv1dashboardanalyticsrangetz),
computed for the named site over the whole site (always site scope, never
"mine").

### `POST /admin/v1/platform/tenants/:tenantId/articles/:articleId/force-draft`

No body → `204`. Pulls a published article back to draft. Status only, never
content. Idempotent on a draft. `404` for an unknown site, or an unknown or
soft-deleted article.

### `DELETE /admin/v1/platform/tenants/:tenantId/articles/:articleId`

No body → `204`. Soft-deletes, forcing the article to draft in the same write so
a deleted article can never be public. Idempotent. Records
`deletedByPlatformAdminId`. `404` for an unknown site or article.

---

## Site settings

A site admin's own site. The site comes from the **session**, never the request.
Base path `/admin/v1/site/settings`. **Built 2026-12-17.** Both routes require
`settings.manage`, held by the site admin only (author principals only; an
operator gets `403`).

```jsonc
// SiteSettings
{ "name": "Technology Site",
  "nicheLabel": "Technology",
  "domain": "news.example.com" }   // READ-ONLY here
```

### `GET /admin/v1/site/settings`

→ `200 SiteSettings`.

### `PATCH /admin/v1/site/settings`

```jsonc
{ "name"?: "…",        // 1–120, trimmed
  "nicheLabel"?: "…" } // 1–60, trimmed
```

→ `200 SiteSettings`. **`domain` is not editable here** — only a platform
operator can change it (`PATCH /admin/v1/platform/tenants/:tenantId`). Sending
`domain`, or any unknown field, is a **`400`** from validation
(`forbidNonWhitelisted`), not silently ignored. Also `400` for an empty or
too-long value; `422 TENANT_FIELD_INVALID` from the domain layer.

---

## Errors on the operator surfaces

### Domain errors

`{ "error": { "code", "message", "details"? } }` — status by kind: invariant 422,
conflict 409, not-found 404, forbidden 403. Codes are listed per route above.

| Code | Status |
|---|---|
| `TENANT_NOT_FOUND` | 404 |
| `TENANT_DOMAIN_TAKEN` | 409 |
| `TENANT_DOMAIN_INVALID` | 422 |
| `TENANT_FIELD_INVALID` | 422 |
| `PLATFORM_ADMIN_NOT_FOUND` | 404 |
| `PLATFORM_ADMIN_SELF_MODIFICATION` | 403 |
| `LAST_SUPER_ADMIN` | 409 |
| `ADMIN_ROLE_NOT_ASSIGNABLE` | 403 |

### Guard refusals and 503s

- **`503` `ACCESS_UNAVAILABLE`** (Keto) and **`503` `CREDENTIALS_UNAVAILABLE`**
  (Hydra) use the same envelope as domain errors: `{ "error": { "code", "message" } }`.
  Retry; nothing was changed. Never an allow.
- **Guard refusals are top-level `{ "code", "message" }`, with no `error`
  wrapper** — a known inconsistency, documented as it is. `403 NO_ROLE` (author
  with no role in Keto), `403 NO_PLATFORM_TIER` (operator with no tier),
  `403 ACCOUNT_DEACTIVATED` (author).
- A permission refusal (the caller lacks the route's permission, or an author
  calls an operator route) and a deactivated operator are a plain Nest `403`:
  `{ "statusCode": 403, "message": "…", "error": "Forbidden" }`.
- A DTO validation failure is Nest's default `400`:
  `{ "statusCode": 400, "message": ["…"], "error": "Bad Request" }`.

---

## Not built yet

Agreed shape only; see `api-conventions.md` for the route list.

```
GET                    /public/v1/categories/:slug/articles
GET                    /public/v1/preview/:id
```

State transitions are **verbs on sub-resources**, never `PATCH { status }` — that
keeps each transition's guards explicit and stops a generic PATCH from becoming a
way around the aggregate.

---

## Related

- `api-conventions.md` — envelope, errors, status codes, the public/admin split
- `auth-request-flow.md` — how identity arrives and becomes a principal
- `tenant-isolation.md` — why cross-tenant reads are 404
- `article-status-lifecycle.md` — what each transition may do
- `/api` — the Bruno collection, which is how you check this file is still true
