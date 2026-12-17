# Media & uploads

Read before touching uploads, object storage (MinIO / R2), or anything that produces an image URL.

## Uploads go browser → object storage directly

**Never proxy an upload through a frontend server route or through the API.**

`/admin` runs on a managed host whose serverless functions cap request bodies at
roughly 4.5 MB. Cover images want to be ~1200×630 and a photo straight off a phone
clears that easily, so a proxied upload doesn't merely add latency — it fails.

The flow:

```
1. admin  → POST /admin/v1/media/presign  { filename, contentType, size }
2. API    → validates type/size, resolves tenant, returns
            { uploadUrl, publicUrl, fields, mediaId }
3. browser→ PUT the file straight to the bucket (MinIO / R2) using uploadUrl
4. admin  → POST /admin/v1/media/:mediaId/confirm
5. API    → verifies the object exists, records the Media row
```

Step 5 matters: without it a failed or abandoned upload leaves a `Media` row
pointing at nothing, and `og:image` breaks on a live article. Only create the row
after the object is confirmed present.

## Presign rules

- Validate `contentType` against an allowlist server-side (`image/jpeg`,
  `image/png`, `image/webp`). Never trust the client's declared type alone —
  re-check the object's content type on confirm.
- Enforce a max size in the presigned policy itself, not just in the DTO. The
  browser talks to MinIO directly; the API can't reject an oversized body it never
  sees.
- Presigned URLs are short-lived (~5 minutes) and single-use.
- The object key is tenant-scoped: `{tenantId}/{yyyy}/{mm}/{mediaId}.{ext}`.
  Tenant prefix first, so a bucket policy can scope by prefix if that's ever needed.

## Public URLs must be absolute and crawlable

`og:image` is fetched by Facebook's crawler from outside your network. It must be:

- an **absolute** URL (`https://media.example.com/…`), never a relative path
- publicly readable with **no authentication**
- served over HTTPS with a valid certificate
- stable — never a presigned URL with an expiry, or the preview breaks the moment
  the signature lapses

In production this is the R2 bucket's custom domain (below), served from
Cloudflare's edge — not from the VPS.

## Storage backends: MinIO in dev, Cloudflare R2 in production

Decided 2026-12-15. One adapter (`libs/media/src/infrastructure/s3-object-storage.ts`)
talks to any S3-compatible store; **which one is configuration only** — the
`S3_*` env vars. Nothing branches on the provider.

| Var | Local MinIO (default when unset) | Cloudflare R2 |
|---|---|---|
| `S3_ENDPOINT` | `http://minio:9000` | `https://<account-id>.r2.cloudflarestorage.com` |
| `S3_SIGNING_ENDPOINT` | `http://localhost:9000` | defaults to `S3_ENDPOINT` |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | MinIO root user | R2 API token, *Object Read & Write*, scoped to the bucket |
| `S3_BUCKET` | `media` | the R2 bucket name |
| `S3_REGION` | `us-east-1` | `auto` |
| `MEDIA_PUBLIC_BASE_URL` | `http://localhost:9000/media` | the bucket's custom domain, e.g. `https://media.example.com` |

`MEDIA_PUBLIC_BASE_URL` is the **bucket root**: an object is served at
`<base>/<objectKey>`. MinIO is path-style, so its base includes `/media`; an R2
custom domain serves keys at its root, so it has no bucket segment.

Two things the adapter does on purpose:

- **`forcePathStyle: true`** — MinIO needs it; R2 accepts it.
- **Checksums `WHEN_REQUIRED`** — AWS SDK ≥ 3.729 adds CRC32 checksums by default,
  and on a *presigned* PUT that signs the checksum of an empty body into the URL,
  so the browser's real upload fails. Cloudflare's R2 docs prescribe this setting.

### R2 bucket setup (Cloudflare dashboard)

1. **Custom domain** — bucket → Settings → Custom Domains → connect e.g.
   `media.example.com` (the zone must be on the same Cloudflare account). This is
   what `og:image` points at. Do **not** use the `r2.dev` URL in production — it
   is rate-limited and uncached.
2. **CORS** — bucket → Settings → CORS policy. The browser PUTs straight to R2
   from the backoffice origin, so without this every upload fails preflight:

   ```json
   [
     {
       "AllowedOrigins": ["https://admin.example.com", "http://localhost:3001"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["Content-Type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
3. **API token** — R2 → Manage API tokens → *Object Read & Write*, scoped to this
   bucket only. It yields the access key id and secret for `S3_*`.

Use **one bucket per environment** (e.g. a dev bucket and a prod bucket) — the
bucket name is permanent, and a shared bucket lets dev uploads land beside
production ones.

## Keep media off the VPS

Images are the bulk of egress and the VPS is a single machine. R2 behind a
custom domain serves media from Cloudflare's edge, so it never touches the VPS
and `og:image` keeps resolving during a VPS outage. That preserves the property
that the public sites survive backend downtime.

## Author avatars

`authors.avatar_media_id` references `media` rather than holding a bare URL, so
an avatar goes through the same presign → confirm → derive pipeline as any other
image and gets the same tenant scoping.

The square `avatar` rendition (256×256) exists because every other spec is ~1.9:1
for social cards, and a face cropped to 400×225 is a chin and a forehead. It is
generated for *all* media including article covers, where it is meaningless but
costs a few KB — a `purpose` column would avoid that and is not worth a schema
concept to save kilobytes.

**Null is the common case.** Authors arrive via Kratos registration having
uploaded nothing, so every surface renders an initials monogram fallback rather
than a broken image. Don't remove those fallbacks.

Repositories resolve `variants.avatar.url` and fall back to the original: a
just-confirmed avatar is `pending` for a few seconds, and showing the heavier
original beats showing nothing.

## Tenant isolation

`Media` carries `tenant_id` like everything else, and every query filters on it —
see `tenant-isolation.md`. The object key prefix is a convenience for operations,
**not** an access control. Do not rely on key structure to prevent cross-tenant
reads; rely on the query.

## Deletion

Deleting a `Media` row does not delete the object. Articles may still reference the
URL, ISR pages may still be serving it, and Facebook may still be caching it. Soft
delete the row, and reap orphaned objects with a separate deliberate job — never as
a side effect of an article edit.

## Related

- `api-conventions.md` — the media endpoints
- `tenant-isolation.md` — scoping rules
- `../../websites/CLAUDE.md` — how `og:image` is emitted
