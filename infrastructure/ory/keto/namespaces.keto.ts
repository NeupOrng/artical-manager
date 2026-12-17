// Ory Permission Language — THE permission model. Decided 2026-12-17
// (docs/proposals/multi-tenant-onboarding.md §4): Keto is the authority for
// roles; Postgres keeps membership (authors.tenant_id) and active state.
//
// NestJS asks one question per request through KetoPermissionChecker:
//   is <subject> allowed <permit> on <Platform:main | Tenant:<id>> ?
// The permit names below are the ONLY vocabulary it uses; they mirror the
// Permission union in libs/author/src/domain/permissions.ts with '.' → '_'.
//
// Subjects are typed subject sets with an empty relation:
//   Author:<authors.id>                 tenant people
//   PlatformAdmin:<platform_admins.id>  operators
// Row ids, not Kratos identity ids — PrincipalGuard has already resolved the row.
//
// Tuples (written by the API, never by hand outside `task keto:backfill`):
//   Platform:main#super_admins@PlatformAdmin:<id>
//   Platform:main#admins@PlatformAdmin:<id>
//   Tenant:<id>#platform@Platform:main           written when the site is created
//   Tenant:<id>#admin@Author:<id>                exactly one — see appointSiteAdmin
//   Tenant:<id>#editors@Author:<id>
//   Tenant:<id>#contributors@Author:<id>
//
// No Article namespace yet: no permission depends on WHICH article (the
// contributor "mine" scope is a query filter). Add it in the same change as the
// first per-article rule — a relation nothing checks only drifts.

import { Namespace, Context } from '@ory/keto-namespace-types'

class Author implements Namespace {}

class PlatformAdmin implements Namespace {}

class Platform implements Namespace {
  related: {
    super_admins: PlatformAdmin[]
    admins: PlatformAdmin[]
  }

  permits = {
    // Every super admin is also a platform admin.
    operate: (ctx: Context): boolean =>
      this.related.admins.includes(ctx.subject) ||
      this.related.super_admins.includes(ctx.subject),

    manage_platform_admins: (ctx: Context): boolean =>
      this.related.super_admins.includes(ctx.subject),

    // Read any site's content + force-draft / soft-delete. NOT platform admins.
    oversee_content: (ctx: Context): boolean =>
      this.related.super_admins.includes(ctx.subject),
  }
}

class Tenant implements Namespace {
  related: {
    platform: Platform[]
    admin: Author[]
    editors: Author[]
    contributors: Author[]
  }

  permits = {
    // --- operator actions on a site -----------------------------------------
    edit_domain: (ctx: Context): boolean =>
      this.related.platform.traverse((p) => p.permits.operate(ctx)),
    appoint_admin: (ctx: Context): boolean =>
      this.related.platform.traverse((p) => p.permits.operate(ctx)),
    manage_credentials: (ctx: Context): boolean =>
      this.related.platform.traverse((p) => p.permits.operate(ctx)),
    oversee: (ctx: Context): boolean =>
      this.related.platform.traverse((p) => p.permits.oversee_content(ctx)),
    moderate: (ctx: Context): boolean =>
      this.related.platform.traverse((p) => p.permits.oversee_content(ctx)),

    // --- site admin, or any operator ----------------------------------------
    settings_manage: (ctx: Context): boolean =>
      this.related.admin.includes(ctx.subject) ||
      this.related.platform.traverse((p) => p.permits.operate(ctx)),

    // --- the editorial ladder: contributor ⊂ editor ⊂ admin -----------------
    // Kept as three helper permits so each Permission below is one line and a
    // role cannot gain something the role above it lacks.
    is_admin: (ctx: Context): boolean =>
      this.related.admin.includes(ctx.subject),
    is_editor: (ctx: Context): boolean =>
      this.related.editors.includes(ctx.subject) ||
      this.related.admin.includes(ctx.subject),
    is_member: (ctx: Context): boolean =>
      this.related.contributors.includes(ctx.subject) ||
      this.related.editors.includes(ctx.subject) ||
      this.related.admin.includes(ctx.subject),

    dashboard_read: (ctx: Context): boolean => this.permits.is_member(ctx),
    articles_read: (ctx: Context): boolean => this.permits.is_member(ctx),
    articles_write: (ctx: Context): boolean => this.permits.is_member(ctx),
    categories_read: (ctx: Context): boolean => this.permits.is_member(ctx),
    media_read: (ctx: Context): boolean => this.permits.is_member(ctx),
    media_upload: (ctx: Context): boolean => this.permits.is_member(ctx),
    media_delete: (ctx: Context): boolean => this.permits.is_member(ctx),

    articles_publish: (ctx: Context): boolean => this.permits.is_editor(ctx),
    articles_delete: (ctx: Context): boolean => this.permits.is_editor(ctx),
    categories_manage: (ctx: Context): boolean => this.permits.is_editor(ctx),

    authors_read: (ctx: Context): boolean => this.permits.is_admin(ctx),
    authors_invite: (ctx: Context): boolean => this.permits.is_admin(ctx),
    authors_update: (ctx: Context): boolean => this.permits.is_admin(ctx),
    authors_deactivate: (ctx: Context): boolean => this.permits.is_admin(ctx),
  }
}
