import type { TenantId } from '@core/shared';
import type { AuthorRole } from '../domain/author';

export const ACCESS_DIRECTORY = Symbol('ACCESS_DIRECTORY');

export type PlatformTier = 'super_admin' | 'admin';

/** Roles a site admin may hand out. `admin` is appointed by an operator only. */
export type MemberRole = Exclude<AuthorRole, 'admin'>;

/**
 * Keto is unreachable, slow, or refused for a reason this application cannot
 * resolve. Not a DomainError: it maps to a 503 and means "try again". Never
 * carries tuple contents.
 */
export class AccessServiceUnavailableError extends Error {
  constructor(reason: string) {
    super(`Access service unavailable: ${reason}`);
    this.name = 'AccessServiceUnavailableError';
  }
}

/**
 * Who holds which role. Keto is the ONLY authority for roles; Postgres keeps
 * membership and active state. Implemented by `keto-access.directory.ts`.
 *
 * Every write is ONE atomic patch, so a site never has two admins and an author
 * never has two roles. Failures throw AccessServiceUnavailableError.
 */
export interface AccessDirectory {
  /** Highest wins if several tuples exist. Null means no role. */
  roleOf(tenantId: TenantId, authorId: string): Promise<AuthorRole | null>;

  /** authorId → role for the whole site, highest wins. Authors with no role are absent. */
  rolesFor(tenantId: TenantId): Promise<Map<string, AuthorRole>>;

  /** The author holding `admin` on this site, or null. */
  adminOf(tenantId: TenantId): Promise<string | null>;

  /**
   * Replaces this author's role on this site. Deletes every admin / editors /
   * contributors tuple of THIS author and inserts the new one, atomically.
   * Never touches an admin tuple belonging to someone else.
   */
  setMemberRole(tenantId: TenantId, authorId: string, role: MemberRole): Promise<void>;

  /**
   * Makes this author the site's one admin. A different current admin becomes an
   * editor, in the same atomic write. No-op when they already are the only admin.
   */
  appointAdmin(tenantId: TenantId, authorId: string): Promise<{ previousAdminId: string | null }>;

  /** super_admins beats admins. Null when not a platform admin. */
  platformTierOf(platformAdminId: string): Promise<PlatformTier | null>;

  /** platformAdminId → tier for every platform operator. super_admin wins if both exist. */
  platformTiers(): Promise<Map<string, PlatformTier>>;

  /**
   * Gives this operator exactly one tier: deletes the other tier's tuple and
   * inserts this one, in ONE atomic patch.
   */
  setPlatformTier(platformAdminId: string, tier: PlatformTier): Promise<void>;

  /** Writes `Tenant:<id>#platform@Platform:main`. Idempotent. */
  attachTenant(tenantId: TenantId): Promise<void>;
}
