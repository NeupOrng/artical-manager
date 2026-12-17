import { isValidUsername, normaliseUsername, type Author } from './author';
import { InvalidAuthorUsernameError, SelfDeactivationError } from './errors';

/**
 * The rules about ACCESS to a site: who may lose it and what an author's status
 * is. Pure — no clock, no I/O.
 *
 * These are business rules, NOT permissions. Permissions are Keto's
 * (domain/permissions.ts names them).
 */

export type AuthorStatus = 'active' | 'invited' | 'deactivated';

/**
 * Derived, never stored — a stored status would be a second source of truth for
 * two timestamps that already say everything.
 *
 * `invited` means the account exists but has never made an authenticated
 * request, which is how an unaccepted invite looks without asking Kratos
 * whether a password exists yet.
 */
export function statusOf(author: Pick<Author, 'deactivatedAt' | 'lastSeenAt'>): AuthorStatus {
  if (author.deactivatedAt) return 'deactivated';
  return author.lastSeenAt ? 'active' : 'invited';
}

export function isActive(author: Pick<Author, 'deactivatedAt'>): boolean {
  return author.deactivatedAt === null;
}

/** Normalises then validates, so `  Mara ` and `mara` cannot become two authors. */
export function normaliseAndValidateUsername(value: string): string {
  const username = normaliseUsername(value);
  if (!isValidUsername(username)) throw new InvalidAuthorUsernameError(value);
  return username;
}

/**
 * Deactivation is refused for yourself only. There is no last-admin rule: the
 * site admin cannot be demoted at site level, and a platform operator appoints
 * a replacement.
 */
export function assertCanDeactivate(input: {
  target: Pick<Author, 'id'>;
  actorId: string;
}): void {
  if (input.actorId === input.target.id) throw new SelfDeactivationError();
}
