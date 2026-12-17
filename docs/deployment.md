# Deployment

How to put the platform into production, from an empty VPS to a working
backoffice and two live sites. Follow it top to bottom the first time; after
that, a routine deploy is the one command in [§8](#8-routine-deploys).

Decided 2026-12-16 (root `CLAUDE.md` §4). Rehearsed end to end on a laptop the
same day: bootstrap deploy, migrations, admin login through Kong → Kratos →
Oathkeeper → API, backups and restore, and the three frontends in Cloudflare's
Workers runtime. **Not yet done on the real VPS or real Cloudflare account** —
that is what this guide is for.

---

## 1. What runs where

```
                 readers / authors
                        │
                 ┌──────▼───────┐
                 │  Cloudflare  │  DNS, TLS, CDN
                 └──┬────┬───┬──┘
   Workers (free)   │    │   │ R2 (free tier)
 ┌──────────────────▼┐   │  ┌▼──────────────────────┐
 │ backoffice        │   │  │ media.<domain>  public │
 │ tech site         │   │  │ backups bucket private │
 │ gaming site       │   │  └───────────────────────┘
 └─────────┬─────────┘   │
           │ https://api.<domain>
           │   (Cloudflare Tunnel — no open ports on the VPS)
 ┌─────────▼────────────────────────────────────────────┐
 │ InterServer VPS · 1 core · 2 GB · Ubuntu · Docker     │
 │ cloudflared → Kong → Oathkeeper → API                 │
 │                  └─→ Kratos (/.ory)                   │
 │ worker · Postgres · Redis · Umami · backup            │
 └──────────────────────────────────────────────────────┘
```

Measured memory of the whole VPS stack: **~660 MB** (+~30 MB cloudflared).

| Piece | Where | Cost |
|---|---|---|
| Backend (API, worker, Kong, Kratos, Oathkeeper, Umami, Redis, **Postgres**) | InterServer VPS, Docker Compose | ~$3/mo |
| Backoffice + both sites | Cloudflare Workers | free (see [§10](#10-known-gaps-and-risks)) |
| Media + backups | Cloudflare R2 | free under 10 GB |
| Ingress | Cloudflare Tunnel | free |

**Not running:** MinIO and the mail catcher (dev only). Hydra (site API
tokens) and Keto (roles and permissions) **do** run since 2026-12-17 — their
memory on the 2 GB VPS has not been measured yet; check `docker stats` after
the first deploy with them.

## 2. Pick the hostnames

Write these down; every later step uses them. One domain is enough — the sites
can move to their own domains later (a DNS change plus the tenant's `domain`),
but links already shared on Facebook keep the old address, so settle the site
hostnames before sharing articles.

| Hostname | Points at | Example |
|---|---|---|
| `ADMIN` | backoffice Worker | `admin.example.com` |
| `API` | Cloudflare Tunnel → `http://kong:8000` | `api.example.com` |
| `MEDIA` | R2 media bucket custom domain | `media.example.com` |
| `TECH` | technology-site Worker | `tech.example.com` |
| `GAMING` | gaming-site Worker | `gaming.example.com` |

## 3. Cloudflare

Your domain's DNS must be on Cloudflare (change the nameservers at your
registrar if it is not; the registration can stay where it is).

### 3.1 R2 — media bucket

1. R2 → **Create bucket**, e.g. `artical-media`. Location *Automatic*, class
   *Standard*. The name is permanent.
2. Bucket → Settings → **Custom Domains** → connect `MEDIA`. Do not use the
   `r2.dev` URL — rate-limited and uncached.
3. Bucket → Settings → **CORS policy**. Browsers upload straight to R2 from the
   backoffice, so without this every upload fails:

   ```json
   [
     {
       "AllowedOrigins": ["https://ADMIN"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["Content-Type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

### 3.2 R2 — backup bucket (private)

1. **Create bucket** `artical-backups`. **No custom domain, no public access.**
   It will hold every identity and session; it must never be the media bucket.

### 3.3 R2 — two API tokens

R2 → **Manage API tokens** → *Create API token*, twice:

| Token | Permission | Bucket | Goes into |
|---|---|---|---|
| media | Object Read & Write | `artical-media` only | `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` |
| backups | Object Read & Write | `artical-backups` only | `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` |

Note the **S3 endpoint** shown with them:
`https://<account-id>.r2.cloudflarestorage.com` → `S3_ENDPOINT`.

### 3.4 Tunnel

1. Zero Trust → Networks → **Tunnels** → *Create a tunnel* → *Cloudflared*,
   name it `artical-vps`.
2. The install screen shows a command containing a long **token**. Copy only
   the token → `CLOUDFLARE_TUNNEL_TOKEN`. Do not run the command; the tunnel
   runs as a container.
3. Add a **public hostname** (called *Published application routes* in newer
   dashboards): `API` → service `HTTP` → `kong:8000`.

That is the only route. Kratos is reached through Kong at `/.ory`, and Kratos'
admin API (4434) is never routed anywhere.

## 4. GitHub — images

The VPS never builds. `.github/workflows/core-engine-images.yml` runs the unit
tests, then builds `artical-api`, `artical-worker` and `artical-ops` for
`linux/amd64` and pushes them to `ghcr.io/<owner>/` on every push to `main`
that touches `core-engine/`, and for every deploy tag (§8), where they are
tagged with the commit SHA the deploy runs. The same workflow then deletes all
but the **newest 10 versions** of each image, so package storage stays flat;
builds carry no provenance/SBOM attachments, so one build is one version and
the count is exact. Rollback does not depend on old images (§8.2).

1. Merge to `main` (or run the workflow by hand: Actions → *core-engine images*
   → *Run workflow*). Wait for it to go green.
2. Packages are private by default. Tag deploys (§8) log the VPS in with the
   job's own short-lived token and log out again, so no token is stored. Only a
   **hand** deploy needs one: GitHub → Settings → Developer settings →
   **Personal access tokens (classic)** → scope **`read:packages` only** (§5.6).

## 5. The VPS

InterServer panel: when the VPS leaves *Pending-Setup*, install **Ubuntu 24.04**
(Reinstall OS if needed) and note the IP and root password.

### 5.1 First login and a user

```bash
ssh root@<vps-ip>
```
```bash
adduser deploy && usermod -aG sudo deploy
```
From your laptop, copy your key over, then confirm key login works **before**
the next step:
```bash
ssh-copy-id deploy@<vps-ip>
```

### 5.2 Lock SSH down

As `deploy`, with `sudo`:
```bash
sudo sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/; s/^#\?PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config && sudo systemctl restart ssh
```
```bash
sudo ufw allow OpenSSH && sudo ufw enable
```
No other port is opened, ever — traffic arrives through the Tunnel. (Docker
publishes bypass ufw, which is why the production compose file publishes
nothing.)

### 5.3 Swap — headroom for image processing spikes

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile && echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### 5.4 Docker

```bash
curl -fsSL https://get.docker.com | sudo sh
```
```bash
sudo usermod -aG docker deploy
```
Log out and back in, then `docker compose version` should print v2.24 or later
(the production file uses `!reset` / `!override`).

### 5.5 The repository

```bash
git clone https://github.com/NeupOrng/artical-manager.git ~/artical-manager
```
(Private repo: use a read-only deploy key or a token with `repo` read.) Check
out the branch you deploy from — `main` once merged.

### 5.6 Registry login

```bash
echo '<the read:packages token>' | docker login ghcr.io -u <github-username> --password-stdin
```

### 5.7 The env file

```bash
cd ~/artical-manager
cp infrastructure/env/.env.production.example infrastructure/env/.env
chmod 600 infrastructure/env/.env
```
Fill in **every** value. Every `replace-me` that is a secret gets its own:
```bash
openssl rand -base64 32 | tr -d '/+=' | cut -c1-40
```
Notes:
- `IMAGE_PREFIX` — `ghcr.io/<github-owner-in-lowercase>/artical`.
- `ADMIN_ORIGIN` — `https://ADMIN`. `TECH_SITE_DOMAIN` / `GAMING_SITE_DOMAIN`
  — bare hostnames, no `https://`.
- `MEDIA_PUBLIC_BASE_URL` — `https://MEDIA`, no bucket name after it.
- `TECH_SITE_CLIENT_SECRET` / `GAMING_SITE_CLIENT_SECRET` — the two bootstrap
  sites' Hydra client secrets (clients `site-technology` / `site-gaming`,
  created by the deploy's tenant seed). The same values go into the sites'
  Workers in §6. Sites created later from the backoffice get theirs there.
- `HYDRA_ISSUER_URL` — `https://API/` (trailing slash). Tokens are issued at
  `https://API/oauth2/token`.
- `DB_APP_PASSWORD` / `DB_SYSTEM_PASSWORD` — passwords of the API's runtime
  Postgres roles (`app_tenant`, `app_system`; Row-Level Security). Migrate sets
  them on every deploy, so they may be rotated by changing them here.
- `KRATOS_CIPHER_SECRET` — **exactly 32 characters** (`… | cut -c1-32`), not
  40: Kratos refuses to start with a longer one, and prints the rejected value
  in its log. It can never change once Kratos has encrypted anything.
- `KRATOS_SMTP_URI` — any SMTP provider's `smtps://user:pass@host:465/`. Only
  password recovery and email verification send mail. With no provider yet,
  `smtp://noop:noop@localhost:25/` is a deliberate stopgap: recovery mail fails
  instead of the deploy.
- `SUPER_ADMIN_PASSWORD` — at least 12 characters and not in a breach list
  (Kratos checks HaveIBeenPwned).

A missing value stops the deploy with its name — nothing starts half-configured.

### 5.8 First deploy

```bash
infrastructure/deploy/deploy.sh --bootstrap
```
It validates the config, pulls the images, creates the five databases,
migrates, creates the two site tenants with your domains, starts everything,
creates the platform admin, and connects both sites to analytics. It ends with
a status table — every service `Up`, the long-running ones `(healthy)`.

Check from outside: `https://API/health/ready` →
`{"status":"ok","checks":{"database":"ok","redis":"ok"}}`.

## 6. The frontends on Cloudflare Workers

Three Workers, same recipe. Workers & Pages → **Create** → *Import a
repository* → this repo, then:

| | backoffice | technology-site | gaming-site |
|---|---|---|---|
| Root directory | `backoffice` | `websites/technology-site` | `websites/gaming-site` |
| Build command | `NITRO_PRESET=cloudflare_module pnpm build` | same | same |
| Deploy command | `npx wrangler deploy` | same | same |
| Custom domain | `ADMIN` | `TECH` | `GAMING` |

Each app has a `wrangler.jsonc` (name, entry point, static assets,
`nodejs_compat`). Set these under the Worker → Settings → **Variables and
Secrets** (*Secret* where marked), then redeploy once:

**backoffice**

| Name | Value |
|---|---|
| `NUXT_API_BASE_URL` | `https://API` |
| `NUXT_KRATOS_PUBLIC_URL` | `https://API/.ory` |

**technology-site** (gaming-site the same with its own values)

| Name | Value |
|---|---|
| `NUXT_API_BASE_URL` | `https://API` |
| `NUXT_API_CLIENT_ID` | `site-technology` (gaming: `site-gaming`) |
| `NUXT_API_CLIENT_SECRET` *(secret)* | `TECH_SITE_CLIENT_SECRET` from the VPS `.env` |
| `NUXT_PUBLIC_SITE_URL` | `https://TECH` |
| `NUXT_PUBLIC_SITE_NAME` | the site's display name |
| `NUXT_REVALIDATE_SECRET` *(secret)* | a fresh secret — only used once cache revalidation exists (§10) |

## 7. First login

1. Open `https://ADMIN` → sign in with `SUPER_ADMIN_USERNAME` /
   `SUPER_ADMIN_PASSWORD`.
2. Platform screen → each site → **invite** its first admin. You get a one-time
   sign-up link to send them.
3. That admin signs in and creates the site's categories; then authors.
4. Upload a cover image on a draft — this proves the R2 CORS rule and the
   media token. Publish it, open it on the site, and paste the article URL into
   Facebook's Sharing Debugger to check the preview.

## 8. Routine deploys — push a version tag

Decided 2026-12-16: production deploys **only** from a version tag on `main`,
and production secrets live in the GitHub **`production` environment**, not on
the server. `.github/workflows/deploy.yml`:

```bash
git checkout main && git pull && git tag v1.4.0 && git push origin v1.4.0
```

1. **guard** — the tag must point at a commit on `main`; anything else stops.
2. **images** — tests, then `artical-api/-worker/-ops` built from exactly that
   commit and tagged with its SHA (`core-engine-images.yml`, called).
3. **backend** — renders `.env` from the environment
   (`infrastructure/deploy/render-env.sh`), installs it on the VPS
   (`install-env.sh`), checks out the tagged commit there, runs `deploy.sh`
   with `IMAGE_TAG=<sha>`, then checks `https://API/health/ready`.
4. **backoffice** — builds the admin for Workers and runs `wrangler deploy`
   on `ADMIN`, passing both `NUXT_*` vars (wrangler deletes vars it is not given).

The server's `.env` is now **generated**: edit the GitHub environment, then
tag (or re-run) a deploy. A hand edit on the VPS survives only until the next
deploy. The previous file is kept as `.env.prev`.

**Values that can never change** — `POSTGRES_USER`, `POSTGRES_PASSWORD`,
`POSTGRES_DB`, `KRATOS_CIPHER_SECRET`. `install-env.sh` compares them with the
installed file and refuses the whole deploy, naming the key, if a GitHub secret
differs. A mistyped secret is a failed deploy, not an outage. Changing one on
purpose is a manual operation on the server.

Every value is written single-quoted, which Compose reads literally — a `$`
in a secret stays a `$`. (Unquoted, Compose turns `$$` into `$`; that is how
the first admin password changed on its way into Kratos.)

### 8.1 The `production` environment

Settings → Environments → `production`.

| Variables | Value |
|---|---|
| `VPS_HOST` / `VPS_USER` | the VPS IP / `deploy` |
| `VPS_KNOWN_HOSTS` | `ssh-keyscan -t ed25519 <ip>` output, **checked against the fingerprint you already trust** |
| `API_ORIGIN` | `https://API` |
| `ADMIN_ORIGIN` | `https://ADMIN` |
| `TECH_SITE_DOMAIN` / `GAMING_SITE_DOMAIN` | bare hostnames |
| `POSTGRES_USER` / `POSTGRES_DB` | `artical` / `artical` |
| `S3_ENDPOINT` / `S3_BUCKET` / `MEDIA_PUBLIC_BASE_URL` | §3.1, §3.3 |
| `BACKUP_S3_BUCKET` | §3.2 |
| `BACKUP_HOUR_UTC` / `BACKUP_RETENTION_DAYS` | optional — `19` / `14` |
| `KRATOS_SMTP_FROM` / `UMAMI_ADMIN_USERNAME` | `no-reply@<domain>` / `admin` |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare dashboard |

| Secrets | Value |
|---|---|
| `VPS_SSH_KEY` | private half of a key **used only by GitHub**, its public half in `deploy`'s `authorized_keys` — revocable without locking you out |
| `CLOUDFLARE_API_TOKEN` | API token, template *Edit Cloudflare Workers*, this account and zone only |
| `POSTGRES_PASSWORD`, `KRATOS_CIPHER_SECRET` | **copied from the server's existing `.env`** — never newly generated after the first deploy |
| `KRATOS_COOKIE_SECRET`, `HYDRA_SYSTEM_SECRET`, `UMAMI_APP_SECRET`, `UMAMI_ADMIN_PASSWORD`, `TECH_SITE_CLIENT_SECRET`, `GAMING_SITE_CLIENT_SECRET`, `DB_APP_PASSWORD`, `DB_SYSTEM_PASSWORD` | from the existing `.env` (changing the cookie secret logs everyone out; the site client secrets must match the sites' Workers) |
| `HYDRA_ISSUER_URL` *(variable)* | `https://API/` |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | §3.3 |
| `CLOUDFLARE_TUNNEL_TOKEN` | §3.4 |
| `KRATOS_SMTP_URI` | §5.7 |

`SUPER_ADMIN_*` are not here on purpose: only `deploy.sh --bootstrap` reads
them, and CI never bootstraps.

### 8.2 Rollback

Actions → **deploy** → *Run workflow* → under *Use workflow from*, pick the
earlier **tag**. It redeploys that commit, rebuilding its images, so it works
even after cleanup has deleted the old ones (§4). Migrations are
additive-first (`core-engine/docs/database-and-migrations.md`), so older code
runs against a newer schema; a migration is never rolled back automatically.

### 8.3 By hand (break-glass)

GitHub down, or debugging on the box: `cd ~/artical-manager &&
infrastructure/deploy/deploy.sh` still works against the installed `.env`.
`DEPLOY_SKIP_PULL=1` uses images already on the server (how the first deploy
ran, before images existed in GHCR).

## 9. Backups and restore

The `backup` service dumps `artical`, `kratos` and `umami` every night at
`BACKUP_HOUR_UTC` (19:00 UTC = 02:00 Phnom Penh) into
`artical-backups/<YYYY-MM-DD>/<db>.dump`, plus `globals.sql` (roles), and
deletes days older than `BACKUP_RETENTION_DAYS`.

Run one now (do this once right after the first deploy, and check the bucket):
```bash
docker compose --env-file infrastructure/env/.env -f infrastructure/compose/docker-compose.yml -f infrastructure/compose/docker-compose.prod.yml run --rm backup now
```

**Restore** one database (example: `artical` from a given day) — stop the
writers first so nothing lands mid-restore:
```bash
DC="docker compose --env-file infrastructure/env/.env -f infrastructure/compose/docker-compose.yml -f infrastructure/compose/docker-compose.prod.yml"
$DC stop api worker
$DC run --rm --entrypoint sh backup -c '
  apk add --no-cache rclone >/dev/null
  export RCLONE_CONFIG_S_TYPE=s3 RCLONE_CONFIG_S_PROVIDER=Cloudflare \
    RCLONE_CONFIG_S_ENDPOINT=$BACKUP_S3_ENDPOINT \
    RCLONE_CONFIG_S_ACCESS_KEY_ID=$BACKUP_S3_ACCESS_KEY_ID \
    RCLONE_CONFIG_S_SECRET_ACCESS_KEY=$BACKUP_S3_SECRET_ACCESS_KEY
  rclone cat S:$BACKUP_S3_BUCKET/2026-12-31/artical.dump | pg_restore --clean --if-exists --no-owner -d artical'
$DC start api worker
```
This exact restore path was tested (dump → bucket → `pg_restore` into a fresh
database). **Restore into a scratch database once before launch** — an
untested backup is a hypothesis.

## 10. Known gaps and risks

Read these before launch; none blocks the first deploy.

1. **Pages are not cached on the server.** The sites' `isr` route rules are
   only implemented by Nitro's Vercel and Netlify presets — on Cloudflare (and
   on the Node server used in dev) they do nothing. Every page view renders in
   the Worker and calls the API through the Tunnel. Consequences: the backend
   sees read traffic, and **the sites go down with the VPS** — the "sites keep
   serving during an outage" property in root `CLAUDE.md` §4 does not hold yet.
   The fix is a decision, not a toggle: `swr` route rules with Nitro's cache
   on Workers KV (free plan: 1,000 writes/day), and the revalidation route the
   API calls on publish (`websites/CLAUDE.md`, proposal §2.3).
2. **Workers free plan allows 10 ms CPU per request.** Server-rendering a Nuxt
   page can exceed that; the symptom is Cloudflare error **1102** on some page
   views. Watch the Worker's metrics after launch. Options if it happens:
   Workers Paid ($5/mo, 30 s CPU), or run the three Nuxt apps as Node
   containers on the VPS — there is room in 2 GB.
3. **Recovery email** needs a real `KRATOS_SMTP_URI`.
4. **The VPS is in the US** (InterServer). Readers are unaffected once pages
   are cached (gap 1); authors in Asia pay ~200 ms per backoffice request.
5. **Disk is ~30 GB.** Logs are capped (10 MB × 3 per container) and deploys
   prune images, but check `df -h` now and then.
6. **Umami's own UI is not reachable** in production (no port, no route). The
   backoffice dashboard is the readership view. To inspect Umami directly,
   temporarily publish `127.0.0.1:3300:3000` and use an SSH tunnel.

## 11. Troubleshooting

| Symptom | Look at |
|---|---|
| `deploy.sh` stops with `required variable X is missing` | `.env` — the message names the variable |
| `https://API` doesn't answer | `docker compose ... logs cloudflared` — a wrong token loops on *Unauthorized*; Tunnel route must be `kong:8000` |
| Login page renders, submitting goes nowhere | `ADMIN_ORIGIN` must exactly match the backoffice URL; check `docker compose ... logs ory-config` |
| Upload fails in the browser | R2 CORS rule (§3.1) must list `https://ADMIN` |
| Images 404 on the site | `MEDIA_PUBLIC_BASE_URL` must be the custom domain with no bucket segment |
| Site pages 401/500 | Worker `NUXT_API_CLIENT_SECRET` must equal the VPS `TECH_SITE_CLIENT_SECRET` / `GAMING_SITE_CLIENT_SECRET` (or the secret regenerated in the backoffice) |
| Backoffice 503 `ACCESS_UNAVAILABLE` | Keto is down: `docker compose ... logs keto` |
| Everyone 403 `NO_ROLE` after a deploy | `keto:backfill` did not run, or Keto's database was reset |
| A container restarts | `docker compose ... logs <service> --tail 100` |

`docker compose ...` above always means:
`docker compose --env-file infrastructure/env/.env -f infrastructure/compose/docker-compose.yml -f infrastructure/compose/docker-compose.prod.yml`.
