#!/usr/bin/env bash
# Deploy (or update) the backend on the VPS. Run from anywhere inside the repo
# checkout on the server:
#
#   infrastructure/deploy/deploy.sh               routine deploy
#   infrastructure/deploy/deploy.sh --bootstrap   first deploy: also creates the
#                                                 platform admin and connects
#                                                 the sites to analytics
#
# Pulls prebuilt images (never builds), creates missing databases, runs
# migrations, starts everything. Safe to re-run. See docs/deployment.md.

set -euo pipefail

cd "$(dirname "$0")/../.."

ENV_FILE="${ENV_FILE:-infrastructure/env/.env}"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "missing $ENV_FILE — copy infrastructure/env/.env.production.example and fill it in" >&2
  exit 1
fi

dc() {
  docker compose --env-file "$ENV_FILE" \
    -f infrastructure/compose/docker-compose.yml \
    -f infrastructure/compose/docker-compose.prod.yml \
    "$@"
}

bootstrap=false
[[ "${1:-}" == "--bootstrap" ]] && bootstrap=true

step() { echo; echo "==> $*"; }

step "validating config"
dc config --quiet

# DEPLOY_SKIP_PULL=1 skips both pulls: for rehearsing with locally built images.
# DEPLOY_SKIP_GIT=1 skips only the git pull: the tag-triggered workflow
# (.github/workflows/deploy.yml) has already checked out the exact tag, detached,
# where `git pull` would fail — and must not move the checkout anyway.
if [[ "${DEPLOY_SKIP_PULL:-}" != 1 ]]; then
  if [[ "${DEPLOY_SKIP_GIT:-}" != 1 ]]; then
    step "updating the checkout"
    git pull --ff-only
  fi

  step "pulling images"
  dc pull --quiet --ignore-buildable
fi

step "creating missing databases"
dc up -d postgres
dc run --rm db-init

step "migrating"
dc run --rm ops

# Keto before any seed: seeds write role tuples, and Keto is the permission
# authority (decided 2026-12-17). keto-migrate runs as its dependency.
step "permission store (keto)"
dc up -d --wait keto

step "site tenants (idempotent)"
dc run --rm ops pnpm run db:seed:tenants

# Copies roles that predate Keto. Idempotent, and a no-op once done — but it
# MUST have run here before the release that drops authors.role.
step "keto backfill (idempotent)"
dc run --rm ops pnpm run keto:backfill

step "starting the stack"
dc up -d --remove-orphans --wait

if $bootstrap; then
  step "platform admin (idempotent)"
  dc run --rm ops pnpm run db:seed:admin
  step "analytics provisioning (idempotent)"
  dc run --rm ops pnpm run analytics:provision
fi

step "cleaning old images"
docker image prune -f >/dev/null

step "status"
dc ps --format 'table {{.Service}}\t{{.Status}}'
echo
echo "done. Health from inside: docker compose ... exec api wget -qO- http://localhost:3000/health/ready"
