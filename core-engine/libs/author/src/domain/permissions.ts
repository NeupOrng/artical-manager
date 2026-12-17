/**
 * The vocabulary of "what may be done", named by the action rather than the role.
 *
 * Keto is the authority for WHO holds each of these (decided 2026-12-17,
 * docs/proposals/multi-tenant-onboarding.md §4). The role ladder lives in the
 * Ory Permission Language file `infrastructure/ory/keto/namespaces.keto.ts`, not
 * here. This file only names the permissions and maps each to its Keto permit;
 * a test reads the OPL file so the two cannot drift.
 */

/** Permissions a tenant's own people hold, checked on `Tenant:<id>`. */
export const PERMISSIONS = [
  'dashboard.read',
  'articles.read',
  'articles.write',
  'articles.publish',
  'articles.delete',
  'categories.read',
  'categories.manage',
  'media.read',
  'media.upload',
  'media.delete',
  'authors.read',
  'authors.invite',
  'authors.update',
  'authors.deactivate',
  'settings.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** Operator actions on one site, checked on `Tenant:<id>`. */
export const SITE_OPERATOR_PERMISSIONS = [
  'site.edit_domain',
  'site.appoint_admin',
  'site.manage_credentials',
  'site.oversee',
  'site.moderate',
] as const;

export type SiteOperatorPermission = (typeof SITE_OPERATOR_PERMISSIONS)[number];

/** Platform-wide actions, checked on `Platform:main`. */
export const PLATFORM_PERMISSIONS = [
  'platform.operate',
  'platform.manage_platform_admins',
  'platform.oversee_content',
] as const;

export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

export type AnyPermission = Permission | SiteOperatorPermission | PlatformPermission;

/**
 * Which Keto namespace a permission is asked of, and the permit's name there.
 * `platform.x` → Platform#x; `site.x` → Tenant#x; everything else is a tenant
 * permission with '.' → '_' (`articles.publish` → `articles_publish`).
 */
export function ketoPermit(p: AnyPermission): { namespace: 'Tenant' | 'Platform'; permit: string } {
  if (p.startsWith('platform.')) return { namespace: 'Platform', permit: p.slice('platform.'.length) };
  if (p.startsWith('site.')) return { namespace: 'Tenant', permit: p.slice('site.'.length) };
  return { namespace: 'Tenant', permit: p.replace('.', '_') };
}
