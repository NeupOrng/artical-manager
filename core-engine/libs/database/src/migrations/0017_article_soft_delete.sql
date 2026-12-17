ALTER TABLE "articles" DROP CONSTRAINT "articles_tenant_slug_key";--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "deleted_by_platform_admin_id" uuid;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_deleted_by_platform_admin_id_platform_admins_id_fk" FOREIGN KEY ("deleted_by_platform_admin_id") REFERENCES "public"."platform_admins"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "articles_tenant_slug_key" ON "articles" USING btree ("tenant_id","slug") WHERE "articles"."deleted_at" is null;--> statement-breakpoint
-- Hand-added: the two columns move together — deleted iff someone deleted it.
ALTER TABLE "articles" ADD CONSTRAINT "articles_deleted_pair_check"
  CHECK (("deleted_at" IS NULL) = ("deleted_by_platform_admin_id" IS NULL));
--> statement-breakpoint
-- Hand-added: platform operators create and edit sites (2026-12-17). Writes go
-- through app_tenant scoped to THAT site (withTenant(newId) for a create), so
-- the existing tenants policy — id = app_current_tenant_id(), which also acts
-- as WITH CHECK — confines every write to the one row in scope. Column-level
-- UPDATE: id, umami_website_id and the fb_* columns stay unwritable here.
GRANT INSERT ON tenants TO app_tenant;
--> statement-breakpoint
GRANT UPDATE (name, domain, niche_label, hydra_client_id, updated_at) ON tenants TO app_tenant;
