#!/usr/bin/env bash
# Prints the production .env for the VPS from environment variables — in CI,
# the GitHub `production` environment's secrets and variables, mapped in by
# .github/workflows/deploy.yml. Nothing here holds a value; it only decides
# which names must be present and how they are written.
#
#   infrastructure/deploy/render-env.sh > .env.incoming
#
# Every value is written single-quoted. Docker Compose takes single-quoted
# values literally, so a `$` inside a secret stays a `$`. Unquoted, Compose
# interpolates it: `$$` silently becomes `$` (this is how the first platform
# admin password got changed on its way into Kratos, 2026-12-16). A value that
# itself contains a single quote or a newline cannot be written that way, so it
# is refused rather than mangled.
#
# A missing required value fails here, naming it, before anything reaches the
# server.

set -euo pipefail

# Values with no safe default. A missing one stops the deploy.
REQUIRED=(
  IMAGE_PREFIX IMAGE_TAG
  ADMIN_ORIGIN TECH_SITE_DOMAIN GAMING_SITE_DOMAIN
  POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB
  DB_APP_PASSWORD DB_SYSTEM_PASSWORD
  S3_ENDPOINT S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY S3_BUCKET MEDIA_PUBLIC_BASE_URL
  BACKUP_S3_BUCKET BACKUP_S3_ACCESS_KEY_ID BACKUP_S3_SECRET_ACCESS_KEY
  CLOUDFLARE_TUNNEL_TOKEN
  TECH_SITE_CLIENT_SECRET GAMING_SITE_CLIENT_SECRET HYDRA_ISSUER_URL
  KRATOS_COOKIE_SECRET KRATOS_CIPHER_SECRET HYDRA_SYSTEM_SECRET
  KRATOS_SMTP_URI KRATOS_SMTP_FROM
  UMAMI_APP_SECRET UMAMI_ADMIN_USERNAME UMAMI_ADMIN_PASSWORD
)

# Written when set, otherwise left to the compose file's own default.
OPTIONAL=(BACKUP_HOUR_UTC BACKUP_RETENTION_DAYS)

# Named by the base compose file but unused in production (MinIO does not run;
# the SUPER_ADMIN_* values are read only by `deploy.sh --bootstrap`, which CI
# never runs). Written as fixed values so compose has nothing to warn about.
FIXED=(
  "MINIO_ROOT_USER=unused" "MINIO_ROOT_PASSWORD=unused" "MINIO_BUCKET=unused"
  "SUPER_ADMIN_USERNAME=" "SUPER_ADMIN_EMAIL=" "SUPER_ADMIN_NAME=" "SUPER_ADMIN_PASSWORD="
)

# KRATOS_CIPHER_SECRET: Kratos refuses to start unless it is exactly 32 chars.
EXACT_LENGTH_KRATOS_CIPHER_SECRET=32

missing=()
for name in "${REQUIRED[@]}"; do
  [[ -n "${!name:-}" ]] || missing+=("$name")
done
if ((${#missing[@]})); then
  echo "render-env: missing required value(s): ${missing[*]}" >&2
  echo "  Set them in GitHub -> Settings -> Environments -> production." >&2
  exit 1
fi

emit() { # name value
  local name="$1" value="$2"
  if [[ "$value" == *"'"* || "$value" == *$'\n'* ]]; then
    echo "render-env: $name contains a single quote or a newline; it cannot be written safely." >&2
    exit 1
  fi
  printf "%s='%s'\n" "$name" "$value"
}

cipher="${KRATOS_CIPHER_SECRET}"
if ((${#cipher} != EXACT_LENGTH_KRATOS_CIPHER_SECRET)); then
  echo "render-env: KRATOS_CIPHER_SECRET must be exactly 32 characters (got ${#cipher})." >&2
  exit 1
fi

echo "# Written by infrastructure/deploy/render-env.sh from the GitHub 'production'"
echo "# environment. Edits made here are overwritten by the next tag deploy."
for name in "${REQUIRED[@]}"; do emit "$name" "${!name}"; done
for name in "${OPTIONAL[@]}"; do
  [[ -n "${!name:-}" ]] && emit "$name" "${!name}"
done
for pair in "${FIXED[@]}"; do emit "${pair%%=*}" "${pair#*=}"; done
