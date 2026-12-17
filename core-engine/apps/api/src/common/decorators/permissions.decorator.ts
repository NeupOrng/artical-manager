import { SetMetadata } from '@nestjs/common';
import type { Permission, PlatformPermission, SiteOperatorPermission } from '@core/author';

/**
 * Every protected endpoint names WHAT it does; Keto decides WHO may
 * (infrastructure/ory/keto/namespaces.keto.ts, decided 2026-12-17). Three
 * shapes, because there are three places a site can come from:
 *
 *   @RequirePermission           a tenant author, on the site in their SESSION
 *   @RequirePlatformPermission   an operator, on the platform itself
 *   @RequireSitePermission       an operator, on the site named in the PATH
 *
 * None of these is tenant isolation. That is Row-Level Security plus the
 * repositories' predicates — another tenant's id is a 404, not a 403.
 */

export const PERMISSION_KEY = 'permission';

/** A tenant author acting on their own site. Operators are refused. */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(PERMISSION_KEY, permission);

export const PLATFORM_PERMISSION_KEY = 'platform_permission';

/** An operator acting on the platform (Platform:main). Authors are refused. */
export const RequirePlatformPermission = (permission: PlatformPermission) =>
  SetMetadata(PLATFORM_PERMISSION_KEY, permission);

export const SITE_PERMISSION_KEY = 'site_permission';

export interface SitePermissionMeta {
  permission: SiteOperatorPermission | 'settings.manage';
  /** Route param holding the tenant id. */
  param: string;
}

/**
 * An operator acting on ONE named site (Tenant:<path param>). The path is the
 * legitimate source of the site here — the operator has no tenant of their own
 * and choosing one is the point. Authors are refused: they never name a site.
 */
export const RequireSitePermission = (
  permission: SitePermissionMeta['permission'],
  param = 'tenantId',
) => SetMetadata(SITE_PERMISSION_KEY, { permission, param } satisfies SitePermissionMeta);
