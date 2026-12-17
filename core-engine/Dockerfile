# Single Dockerfile for both apps — pass --build-arg APP=api|worker.
# They share one source tree and one dependency install; only the entrypoint
# differs. See core-engine/CLAUDE.md.

FROM node:24-alpine AS base
RUN corepack enable
WORKDIR /app

# --- dependencies (cached on lockfile changes only) ---------------------------
FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# --- build --------------------------------------------------------------------
FROM base AS build
ARG APP=api
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm exec nest build ${APP}

# --- production dependencies --------------------------------------------------
FROM base AS proddeps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

# --- runtime ------------------------------------------------------------------
FROM base AS runtime
ARG APP=api
ENV NODE_ENV=production
# ARG is not available at runtime, so bake the entrypoint into an ENV.
ENV APP_ENTRY=dist/apps/${APP}/src/main.js

COPY --from=proddeps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

USER node
CMD ["sh", "-c", "node $APP_ENTRY"]

# --- ops (one-off jobs on the server) -----------------------------------------
# The runtime image carries only the compiled app — no migrations folder, no
# seed scripts, no tsx. Migrations and bootstrap seeds (site tenants, platform
# admin, analytics provisioning) run from THIS image instead, as one-off
# `docker compose run --rm ops ...` jobs. Never a long-running service.
# Build: docker build --target ops -t artical-ops .
FROM base AS ops
ENV NODE_ENV=production
# pnpm baked in for the unprivileged user: without this, Corepack downloads it
# on every `docker compose run`, and a run with no network fails outright.
ENV COREPACK_HOME=/opt/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN corepack install && chmod -R a+rX /opt/corepack
USER node
CMD ["pnpm", "run", "db:migrate"]
