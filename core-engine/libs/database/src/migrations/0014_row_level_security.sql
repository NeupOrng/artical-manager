-- Database-level tenant isolation: Postgres Row-Level Security.
-- Design: docs/proposals/multi-tenant-onboarding.md §6a. Rules:
-- core-engine/docs/tenant-isolation.md.
--
-- HAND-WRITTEN (drizzle-kit generate --custom). Drizzle cannot express FORCE
-- ROW LEVEL SECURITY, roles with BYPASSRLS, or SECURITY DEFINER functions, so
-- none of this lives in the TypeScript schema. drizzle-kit diffs against its
-- own snapshots, not the live database, so it will neither see nor drop any of
-- it.
--
-- Runs as the migration user, which owns the tables. That user is NOT used by
-- the running apps any more — see the roles below.

-- -----------------------------------------------------------------------------
-- 1. Roles
--
-- app_tenant  every API request and every tenant-scoped worker write. Subject
--             to RLS on every tenant table. NOT a superuser, NOT the owner —
--             either would bypass the policies silently.
-- app_system  BYPASSRLS. Reached only through the SYSTEM_DATABASE token, for
--             the documented cross-tenant reads (media claim/reclaim in the
--             worker, platform aggregate counts).
--
-- Created NOLOGIN without a password. migrate.ts sets LOGIN + PASSWORD from
-- DB_APP_PASSWORD / DB_SYSTEM_PASSWORD, so no secret lives in a migration.
-- Roles are cluster-wide, hence IF NOT EXISTS: a second database on the same
-- cluster (tests, a restore) must not fail here.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_tenant') THEN
    CREATE ROLE app_tenant NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_system') THEN
    CREATE ROLE app_system NOLOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO app_tenant, app_system', current_database());
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO app_tenant, app_system;
--> statement-breakpoint

-- -----------------------------------------------------------------------------
-- 2. Grants — explicit, per table. NO default privileges on purpose: a table
-- added later is unreachable by the apps until a migration grants it, which
-- fails closed. A default grant would hand app_tenant DML on a new table before
-- anyone remembered its policy. The "every tenant_id table has RLS" integration
-- test is the second net.
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON
  authors, categories, category_slug_redirects, articles, media,
  article_views, article_view_counts
TO app_tenant;
--> statement-breakpoint
-- tenants: read your own row only (policy below). Creating a site is a platform
-- action and does not go through app_tenant.
GRANT SELECT ON tenants TO app_tenant;
--> statement-breakpoint
-- platform_admins carries no tenant_id; PrincipalGuard resolves operators here.
GRANT SELECT ON platform_admins TO app_tenant;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_tenant;
--> statement-breakpoint
-- app_system: read everything (aggregates), write only what the worker's
-- cross-tenant claim/reclaim writes.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO app_system;
--> statement-breakpoint
GRANT UPDATE ON media TO app_system;
--> statement-breakpoint

-- -----------------------------------------------------------------------------
-- 3. The current tenant.
--
-- Set per TRANSACTION by withTenant() in libs/database:
--   select set_config('app.tenant_id', $1, true)    -- true = SET LOCAL
--
-- NULLIF matters: once a custom setting has been used on a connection,
-- current_setting(..., true) returns '' (not NULL) after the transaction ends,
-- and ''::uuid raises. With NULLIF an unset tenant is NULL, the policy
-- comparison is NULL, and the query sees ZERO ROWS — fails closed, no error.
--
-- STABLE + wrapped in a sub-select in the policies so Postgres evaluates it once
-- per statement, not once per row.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint

-- -----------------------------------------------------------------------------
-- 4. Policies. ENABLE turns RLS on; FORCE applies it to the table owner too, so
-- a future runtime connection made as the owner is still filtered rather than
-- silently exempt. (Superusers are exempt regardless — the apps must never
-- connect as one; database.module.ts refuses to boot if they do.)
--
-- USING filters reads/updates/deletes; WITH CHECK rejects writing a row into
-- another tenant, including moving one by updating tenant_id.
-- -----------------------------------------------------------------------------
ALTER TABLE authors ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE authors FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON authors TO app_tenant
  USING (tenant_id = (SELECT app_current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT app_current_tenant_id()));
--> statement-breakpoint

ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE categories FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON categories TO app_tenant
  USING (tenant_id = (SELECT app_current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT app_current_tenant_id()));
--> statement-breakpoint

ALTER TABLE category_slug_redirects ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE category_slug_redirects FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON category_slug_redirects TO app_tenant
  USING (tenant_id = (SELECT app_current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT app_current_tenant_id()));
--> statement-breakpoint

ALTER TABLE articles ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE articles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON articles TO app_tenant
  USING (tenant_id = (SELECT app_current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT app_current_tenant_id()));
--> statement-breakpoint

ALTER TABLE media ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE media FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON media TO app_tenant
  USING (tenant_id = (SELECT app_current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT app_current_tenant_id()));
--> statement-breakpoint

ALTER TABLE article_views ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE article_views FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON article_views TO app_tenant
  USING (tenant_id = (SELECT app_current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT app_current_tenant_id()));
--> statement-breakpoint

ALTER TABLE article_view_counts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE article_view_counts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON article_view_counts TO app_tenant
  USING (tenant_id = (SELECT app_current_tenant_id()))
  WITH CHECK (tenant_id = (SELECT app_current_tenant_id()));
--> statement-breakpoint

-- tenants: a tenant sees only itself. Read-only for app_tenant (grant above).
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON tenants TO app_tenant
  USING (id = (SELECT app_current_tenant_id()));
--> statement-breakpoint

-- app_system bypasses RLS via BYPASSRLS; FORCE does not affect that. No policy
-- needed for it.

-- -----------------------------------------------------------------------------
-- 5. Resolving WHO before WHICH TENANT.
--
-- PrincipalGuard receives a Kratos identity id and must find the author — but
-- the tenant is what it is trying to learn, so there is no app.tenant_id to set
-- yet. This narrow SECURITY DEFINER function answers exactly that one question
-- and returns ids only; the caller then loads the row inside withTenant(). It
-- runs as its owner (the migration user), so it bypasses RLS for this lookup
-- and nothing else. search_path is pinned so a caller cannot shadow `authors`.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION resolve_author_by_identity(p_identity_id uuid)
  RETURNS TABLE (author_id uuid, tenant_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT a.id, a.tenant_id FROM authors a WHERE a.kratos_identity_id = p_identity_id
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION resolve_author_by_identity(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_author_by_identity(uuid) TO app_tenant;
