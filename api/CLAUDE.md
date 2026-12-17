# api/CLAUDE.md — Bruno API collection

The executable reference for every endpoint. Open this directory in Bruno, or run it
with the `bru` CLI.

## Why it exists

Swagger documents the API from the code. This collection documents it from the
caller's side — real requests, real auth, real environments, runnable against local
or staging. When the two disagree, one of them is stale and it's worth finding out
which.

## Layout

```
bruno.json           collection root
environments/
  local.bru          against docker-compose on localhost
  staging.bru        TBD
  production.bru     TBD — read-only requests only
admin/               /admin/v1/* — session-authenticated
  articles/          CRUD + publish/unpublish
  categories/
  media/             presign + confirm
  authors/
  tenants/
public/              /public/v1/* — site access token (Hydra client-credentials)
  articles/
  authors/
  categories/
  views/
  refusals/          no token → 401, read-only token POSTing a view → 403
```

Folder structure mirrors the API's two surfaces deliberately. Anything under
`public/` that requires a session, or anything under `admin/` that doesn't, is a bug
in the API — see `../core-engine/docs/api-conventions.md`.

## Keeping it in sync

**Adding or changing a route means updating this collection in the same change.** A
route that isn't here is undocumented from the consumer's perspective, and the admin
and site teams read this before they read the controller.

## Auth in requests

- **Admin requests** carry the Kratos session cookie. Log in once via the admin UI
  in a browser and copy the cookie into the environment, or drive the Kratos login
  flow from the collection itself. Do **not** add a header that fakes
  `X-Kratos-Identity-Id` — that header is stripped at the edge, so a request that
  works only because you set it is testing nothing real.
- **Public requests** carry a site access token: each request uses Bruno's native
  `auth:oauth2` (client-credentials) against `{{gatewayUrl}}/oauth2/token`, with
  scope `public.read public.views`. Two clients, `site-technology` and
  `site-gaming`, one per tenant — exercising both is how you actually test tenant
  isolation from outside. Never add an `X-OAuth-Client-Id` header expecting it to
  work: Kong strips it, and only the forged-header request sends it, on purpose.
  Set `techClientSecret` / `gamingClientSecret` (secret vars) from
  `TECH_SITE_CLIENT_SECRET` / `GAMING_SITE_CLIENT_SECRET` in
  `infrastructure/env/.env`; never commit the values.

## Environments and secrets

- `local.bru` may hold development values and is committed.
- **Never commit real staging or production secrets.** Use Bruno's `.env` support or
  local-only environment files, and keep them gitignored.
- Production environment holds read-only requests. No publish, no delete.

## Worth having in the collection

Beyond happy paths, keep requests that assert the rules the platform depends on:

- fetching tenant A's article slug with tenant B's token → 404, not 403 and not the
  article
- a public endpoint asked for a draft or scheduled article → 404
- publishing an article with no cover image → 422
- confirming a media upload that was never PUT → 409
- a public request with no token → 401; a read-only token recording a view → 403
- an admin request with no session → 401 before it reaches the API

These are the invariants that are cheap to break and expensive to notice. Having them
one click away makes them easy to re-check after any auth or query change.

## Operator and site-settings requests

- `platform/` — operator requests; `sessionCookie` should be a **super_admin**'s
  session so the oversight and platform-admin requests run. Subfolders:
  `tenants/`, `admins/`, `oversight/`.
- `admin/site/` — site settings; run with a **site admin** session.
- Refusal requests use `siteAdminSessionCookie` (a site admin) and
  `adminTierSessionCookie` (an operator of tier `admin`, not `super_admin`).
  Both are empty secret vars in `local.bru`; set them locally, never commit values.
- One-time secrets (`credentials.clientSecret`, invite `link`) appear in
  responses only once; do not copy them into committed files.
