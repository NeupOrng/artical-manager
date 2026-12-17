import {
  IdentityConflictError,
  INVITE_TTL,
  normaliseAndValidateUsername,
  type AccessDirectory,
  type IdentityProvider,
  type IssuedRecoveryLink,
  type PlatformTier,
} from '@core/author';
import type { PlatformAdmin } from '../domain/platform-admin';
import {
  LastSuperAdminError,
  PlatformAdminNotFoundError,
  SelfModificationError,
} from '../domain/errors';
import type { PlatformAdminRepository } from './ports';

/**
 * Platform-admin management for super admins. Permissions are checked by the
 * transport layer; the rules here hold whoever is asking.
 *
 * The row (Postgres) holds membership and active state; the TIER lives only in
 * Keto, so nothing here ever stores it on the row.
 */
export interface PlatformAdminManagementDeps {
  admins: PlatformAdminRepository;
  identities: IdentityProvider;
  access: AccessDirectory;
  newId: () => string;
}

export type PlatformAdminWithTier = PlatformAdmin & { tier: PlatformTier | null };

const normaliseEmail = (email: string) => email.trim().toLowerCase();

async function requireAdmin(
  deps: PlatformAdminManagementDeps,
  id: string,
): Promise<PlatformAdmin> {
  const admin = await deps.admins.findById(id);
  if (!admin) throw new PlatformAdminNotFoundError(id);
  return admin;
}

/** Active rows intersected with the Keto super_admins list. */
async function activeSuperAdminIds(deps: PlatformAdminManagementDeps): Promise<Set<string>> {
  const [rows, tiers] = await Promise.all([deps.admins.list(), deps.access.platformTiers()]);
  return new Set(rows.filter(r => r.isActive && tiers.get(r.id) === 'super_admin').map(r => r.id));
}

/** Refuses to take away the only remaining active super admin. */
async function assertNotLastSuperAdmin(
  deps: PlatformAdminManagementDeps,
  targetId: string,
): Promise<void> {
  const supers = await activeSuperAdminIds(deps);
  if (supers.has(targetId) && supers.size <= 1) throw new LastSuperAdminError();
}

export async function listPlatformAdmins(
  deps: PlatformAdminManagementDeps,
): Promise<PlatformAdminWithTier[]> {
  const [rows, tiers] = await Promise.all([deps.admins.list(), deps.access.platformTiers()]);
  return rows.map(row => ({ ...row, tier: tiers.get(row.id) ?? null }));
}

/**
 * Creates a login with no password, the row, and the tier tuple, then returns a
 * one-time link the new operator uses to set their own password.
 *
 * ORDER: identity → Keto tuple → row → link. `platform_admins` cannot be deleted
 * from (the API role has no DELETE), so a failure AFTER the row exists could not
 * be rolled back. The tuple is written before the row so that a Keto failure
 * leaves no row; the identity is deleted on any failure before the row lands.
 * A tuple left behind by a failed row insert points at an id nobody holds and
 * is ignored, because every count intersects the tuples with the rows.
 * The link goes last: one issued earlier would let someone set a password for
 * an account the API does not recognise.
 */
export async function invitePlatformAdmin(
  deps: PlatformAdminManagementDeps,
  input: { username: string; name: string; email: string; tier: PlatformTier },
): Promise<{ platformAdminId: string; invite: IssuedRecoveryLink }> {
  const username = normaliseAndValidateUsername(input.username);
  const email = normaliseEmail(input.email);
  const name = input.name.trim();

  // For a clean error; the unique index is what actually decides.
  if (await deps.admins.existsWithUsername(username)) throw new IdentityConflictError('username');

  const { identityId } = await deps.identities.create({ username, email, name });
  const platformAdminId = deps.newId();

  try {
    await deps.access.setPlatformTier(platformAdminId, input.tier);
    await deps.admins.create({ id: platformAdminId, kratosIdentityId: identityId, username, name, email });
  }
  catch (error) {
    // Best effort: the original failure is the one worth reporting.
    await deps.identities.delete(identityId).catch(() => undefined);
    throw error;
  }

  const invite = await deps.identities.issueRecoveryLink(identityId, INVITE_TTL);
  return { platformAdminId, invite };
}

/** A fresh link for an operator who has not set a password yet. */
export async function reissuePlatformAdminInvite(
  deps: PlatformAdminManagementDeps,
  input: { targetId: string },
): Promise<IssuedRecoveryLink> {
  const target = await requireAdmin(deps, input.targetId);
  return deps.identities.issueRecoveryLink(target.kratosIdentityId, INVITE_TTL);
}

/** One Keto patch moves the operator between tiers; nobody holds both. */
export async function changePlatformTier(
  deps: PlatformAdminManagementDeps,
  input: { actorId: string; targetId: string; tier: PlatformTier },
): Promise<void> {
  // Before any I/O: a refused request must leave nothing behind.
  if (input.actorId === input.targetId) throw new SelfModificationError();
  await requireAdmin(deps, input.targetId);

  if (input.tier === 'admin') await assertNotLastSuperAdmin(deps, input.targetId);
  await deps.access.setPlatformTier(input.targetId, input.tier);
}

/**
 * ORDER: our row first, because PrincipalGuard refuses inactive operators on the
 * next request. The identity steps follow and are idempotent, so a retry after a
 * failure completes them — which is why an already-inactive target does not
 * return early. The tier tuple stays: the guard checks is_active before Keto.
 */
export async function deactivatePlatformAdmin(
  deps: PlatformAdminManagementDeps,
  input: { actorId: string; targetId: string },
): Promise<void> {
  if (input.actorId === input.targetId) throw new SelfModificationError();
  const target = await requireAdmin(deps, input.targetId);

  if (target.isActive) {
    await assertNotLastSuperAdmin(deps, target.id);
    await deps.admins.setActive(target.id, false);
  }

  await deps.identities.setActive(target.kratosIdentityId, false);
  await deps.identities.revokeSessions(target.kratosIdentityId);
}

/** Restores access. Sessions are not restored — they sign in again. */
export async function reactivatePlatformAdmin(
  deps: PlatformAdminManagementDeps,
  input: { targetId: string },
): Promise<void> {
  const target = await requireAdmin(deps, input.targetId);

  if (!target.isActive) await deps.admins.setActive(target.id, true);
  await deps.identities.setActive(target.kratosIdentityId, true);
}
