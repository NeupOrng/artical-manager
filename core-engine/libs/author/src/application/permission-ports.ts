import type { TenantId } from '@core/shared';
import type { AnyPermission } from '../domain/permissions';

export const PERMISSION_CHECKER = Symbol('PERMISSION_CHECKER');

/**
 * Who is asking. A structural shape rather than the API's principal type:
 * `libs/` must not depend on `apps/` (core-engine/CLAUDE.md). Ids are row ids
 * (`authors.id`, `platform_admins.id`), never Kratos identity ids.
 */
export type PermissionSubject =
  | { kind: 'author'; authorId: string; tenantId: TenantId }
  | { kind: 'platform-admin'; platformAdminId: string };

/** What is being acted on: one site, or the platform itself. */
export type PermissionResource =
  | { kind: 'tenant'; tenantId: TenantId }
  | { kind: 'platform' };

/**
 * The one place authorization is decided. Keto is the authority.
 *
 * ASYNC because the answer is a network call. A failure to reach Keto THROWS
 * (AccessServiceUnavailableError) — it is never reported as `false`, so an outage
 * is a 503, not a silent denial that looks like a permissions bug.
 *
 * NOT tenant isolation. Isolation is Row-Level Security plus repositories that
 * scope every query, so a foreign id is a 404. This answers "may this subject do
 * this at all".
 */
export interface PermissionChecker {
  can(
    subject: PermissionSubject,
    permission: AnyPermission,
    resource: PermissionResource,
  ): Promise<boolean>;
}
