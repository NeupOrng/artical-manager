#!/usr/bin/env bash
# Replaces the VPS .env with a freshly rendered one (from render-env.sh), but
# only if doing so cannot break data that already exists. Run from anywhere
# inside the checkout on the server:
#
#   infrastructure/deploy/install-env.sh infrastructure/env/.env.incoming
#
# Some values only take effect once and can never change afterwards:
#
#   POSTGRES_USER / POSTGRES_PASSWORD / POSTGRES_DB
#       applied when the Postgres volume is first created; a different value
#       later does not change the database, it just stops everything connecting
#   KRATOS_CIPHER_SECRET
#       encrypts data at rest; a different value makes it unreadable
#
# If the incoming file disagrees with the installed one on any of these, nothing
# is installed and the deploy stops, naming the key. That turns a mistyped
# GitHub secret into a failed deploy instead of an outage. Changing one of them
# on purpose is a manual operation on the server, never a side effect.
#
# The previous file is kept as .env.prev for a one-step rollback.

set -euo pipefail
cd "$(dirname "$0")/../.."

INCOMING="${1:?usage: install-env.sh <rendered .env>}"
TARGET="${ENV_FILE:-infrastructure/env/.env}"
IMMUTABLE=(POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB KRATOS_CIPHER_SECRET)

[[ -s "$INCOMING" ]] || { echo "install-env: $INCOMING is missing or empty" >&2; exit 1; }

# The value of KEY in FILE, with one layer of surrounding quotes removed, so a
# hand-written unquoted file and a rendered single-quoted one compare equal.
value_of() {
  local line v
  line="$(grep -m1 "^$1=" "$2" || true)"
  v="${line#*=}"
  if [[ ${#v} -ge 2 && ( ( "${v:0:1}" == "'" && "${v: -1}" == "'" ) || ( "${v:0:1}" == '"' && "${v: -1}" == '"' ) ) ]]; then
    v="${v:1:${#v}-2}"
  fi
  printf '%s' "$v"
}

if [[ -f "$TARGET" ]]; then
  changed=()
  for key in "${IMMUTABLE[@]}"; do
    old="$(value_of "$key" "$TARGET")"
    new="$(value_of "$key" "$INCOMING")"
    # An installed file without the key has nothing to protect.
    if [[ -n "$old" && "$old" != "$new" ]]; then changed+=("$key"); fi
  done
  if ((${#changed[@]})); then
    echo "install-env: refusing — these would change, and must not: ${changed[*]}" >&2
    echo "  The GitHub 'production' secret must equal the value already on the server." >&2
    rm -f "$INCOMING"
    exit 1
  fi
  cp -p "$TARGET" "$TARGET.prev"
fi

install -m 600 "$INCOMING" "$TARGET"
rm -f "$INCOMING"
echo "install-env: $TARGET updated"
