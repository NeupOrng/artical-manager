ALTER TABLE "tenants" ADD COLUMN "hydra_client_id" varchar(128);--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_hydra_client_id_unique" UNIQUE("hydra_client_id");--> statement-breakpoint
-- Hand-added: resolve a site from its Hydra client id BEFORE any tenant is
-- known (TenantContextGuard on /public/v1). app_tenant cannot read `tenants`
-- without app.tenant_id set (RLS, migration 0014), so this narrow SECURITY
-- DEFINER function answers exactly that one question and returns the id only.
-- Same pattern as resolve_author_by_identity. search_path pinned.
CREATE OR REPLACE FUNCTION resolve_tenant_by_client(p_client_id text)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$ SELECT t.id FROM tenants t WHERE t.hydra_client_id = p_client_id $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION resolve_tenant_by_client(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_tenant_by_client(text) TO app_tenant;
