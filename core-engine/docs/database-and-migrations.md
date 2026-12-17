# Database & migrations

**Looking for what the tables are and how they relate?** That is
`data-model.md`. This file is the *conventions and process* for changing them.

Read before changing the schema. Schema lives in `libs/database/src/schema/`,
migrations in `libs/database/src/migrations/`.

## Conventions

- **Every content table carries `tenant_id`** — `authors`, `articles`, `categories`,
  `media`. `tenants` is the only exception.
- Primary keys are UUID v7 (sortable by creation time), generated in the application
  layer, not by the database. Deterministic ids make tests and job payloads simpler.
- `snake_case` columns, plural table names.
- Timestamps are `timestamptz`, always UTC. Never `timestamp` without a zone — the
  scheduler depends on unambiguous instants.
- Every table has `created_at` and `updated_at`.

## Indexes and constraints lead with tenant_id

```sql
UNIQUE (tenant_id, slug)                        -- NOT UNIQUE (slug)
INDEX  (tenant_id, status, published_at DESC)   -- the public listing query
INDEX  (tenant_id, category_id, published_at DESC)
INDEX  (tenant_id, status)                      -- the media sweep's claim scan
```

A global `UNIQUE (slug)` would let one tenant's publishing block another's — it's a
correctness bug, not just a modelling preference. Slug collisions across tenants are
expected and fine.

## Migrations

- Generated with `drizzle-kit`, then **read before committing**. Generated SQL is a
  draft; check it for accidental drops or rewrites of large tables.
- Committed to git. Never edited after being applied to any shared environment —
  write a new migration instead.
- Applied by an explicit deploy step, not automatically on API boot. Two app
  containers starting concurrently must not race to migrate.

### Additive-first rule

Adding a non-nullable column to a populated table locks and fails. Split it:

1. add the column nullable, with a default if appropriate
2. backfill
3. add the `NOT NULL` constraint in a later migration

The same applies to renames — add, dual-write, migrate reads, drop. Given the public
sites may be serving ISR pages built against the previous shape, a schema change and
a deploy are never simultaneous.

## Every schema change updates `data-model.md`

A rule, not a courtesy — root `CLAUDE.md` §7. Same rule and same reason as
`api-reference.md`: both are contracts people read *instead of* the source, so a
stale line is trusted right up until it is wrong.

| Change | What to update in `data-model.md` |
|---|---|
| New column | Its table's section |
| New table | A `###` section, its FKs in the delete table, a line on the map |
| New or changed FK | The delete-behaviour table — every FK is listed there |
| Nullable → NOT NULL | The column note, and **Known gaps** if it was listed there |
| New partial unique, or a new soft delete | The relevant pattern section |
| Dropped column or table | Remove it. A doc describing something that no longer exists is the worst kind |

If a change makes an existing claim false, correcting it is part of that change.
The file states it describes **applied** state — keep that true.

## The reserved Phase 2 columns

`tenants.fb_page_id`, `tenants.fb_page_access_token`, `articles.hook_text`,
`articles.fb_post_id`, `articles.fb_comment_id` exist but are unused. Leave them.
They are there so enabling Facebook automation later is additive rather than a
migration against live data.

`fb_page_access_token` is encrypted at rest when it starts being written. Do not
store it in plaintext "for now".

## Seeding

`libs/database/src/seed/` holds two kinds of script (decided 2026-12-15):

- **Bootstrap** — `db:seed:tenants` (the two tenant rows, ids matching Kong's
  consumers) and `db:seed:admin`. Idempotent, run by `task dev` / `task up`,
  and safe against production.
- **Demo content** — `db:seed:demo` and `db:seed:authors`. Dev only, never
  production, run by hand; the integration tests need them. Not a migration and
  must stay independently runnable.

## Connections

Each app opens **two** pools: `APP_DATABASE_URL` as `app_tenant` (subject to
Row-Level Security) and a small `SYSTEM_DATABASE_URL` pool as `app_system`
(BYPASSRLS, allow-listed callers only). `DATABASE_URL` is the migration user. It
is used by migrate, seeds and test fixtures, **never by the running apps**. See
`tenant-isolation.md` § Row-Level Security. The worker holds long-running
transactions during publish, so pool sizes stay separate and a stuck job can't
starve the API.

On a managed Postgres, the migration user needs `CREATEROLE`, and permission to
grant `BYPASSRLS`, to create the runtime roles. Check this before switching
`DB_*`.

Nothing else of ours connects to Postgres. Not the admin, not the websites, not a
serverless function. The API is the only door. (Kratos, Hydra, Keto and Umami each
have their own database on the same server.)

## Where Postgres runs

Decided 2026-12-16: **in a container, on the VPS**, in production as in dev,
with a nightly `pg_dump` of every database to R2 (**not built yet**). The `DB_*` vars in
`infrastructure/env/.env` can point every connection at a managed Postgres
instead (wired for Neon, never yet run against it); unset means the container.

| Var | Meaning |
|---|---|
| `DB_HOST` | **Direct** host. Migrations, seeds, Kratos, Hydra, Keto, Umami. |
| `DB_POOLER_HOST` | **Pooled** host (PgBouncer). The API and worker only. Defaults to `DB_HOST`. |
| `DB_USER` / `DB_PASSWORD` | The role |
| `DB_NAME` | The app database — `artical` |
| `DB_SSLMODE` | `require` for a managed host; `disable` for the container |
| `DB_ADMIN_DATABASE` | Any existing database `db-init` can connect to first |

**Why two hosts, if you switch.** A managed pooler runs PgBouncer in
*transaction* mode: nothing session-scoped survives (session `SET`s, advisory
locks, `LISTEN`). The API and worker use none of that — the worker's
`FOR UPDATE SKIP LOCKED` lives inside one transaction — and they open the most
connections. Migrations and the Ory services need a real session, so they go
direct.

**All five databases live together** — `artical`, `kratos`, `hydra`, `keto`,
`umami`. The one-shot `db-init` compose service creates any that are missing,
against whichever server the vars name.

**Why not managed today.** The worker sweeps every 15 s, so a scale-to-zero
database never sleeps (Neon: ~182 CU-hours a month, past the free 100, about
$20/mo on Launch). And the VPS is in the US: a database in another region
costs ~200 ms per query, several per request. If you switch, put the database
in the VPS's region, and make the worker wake on demand first.

## Related

- `tenant-isolation.md` — the query-level rules these indexes support
- `article-status-lifecycle.md` — what the status column means
- `background-work.md` — why the media status index exists
