-- Super admins manage platform admins from the backoffice (2026-12-17). The
-- API connects as app_tenant, which so far could only READ platform_admins
-- (the principal guard). platform_admins has no tenant_id and no RLS: it is
-- the platform's own table, and every write is gated in the API by
-- Platform#manage_platform_admins (Keto). Column-level UPDATE: id,
-- kratos_identity_id and username are never rewritten.
GRANT INSERT ON platform_admins TO app_tenant;
--> statement-breakpoint
GRANT UPDATE (name, email, is_active, updated_at) ON platform_admins TO app_tenant;
