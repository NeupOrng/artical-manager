import { DomainError } from '@core/shared';

/**
 * Author-management failures. Codes are the stable contract the backoffice
 * branches on; the filter maps `kind` to a status (invariant → 422, conflict →
 * 409, not-found → 404). See docs/api-conventions.md.
 */

export class AuthorNotFoundError extends DomainError {
  readonly code = 'AUTHOR_NOT_FOUND';
  readonly kind = 'not-found' as const;
  constructor(identifier: string) {
    super('Author not found.', { identifier });
  }
}

export class InvalidAuthorUsernameError extends DomainError {
  readonly code = 'AUTHOR_USERNAME_INVALID';
  readonly kind = 'invariant' as const;
  constructor(username: string) {
    super(
      'A username must be 3–64 characters of lowercase letters, digits, hyphen '
      + 'or underscore, and start with a letter or digit.',
      { username },
    );
  }
}

/**
 * Conflict rather than invariant: the request was well formed, somebody else
 * simply has the name. Kratos keeps usernames unique across the WHOLE
 * installation, so the holder may be on another site — the message never says
 * which, and never says who.
 */
export class AuthorUsernameTakenError extends DomainError {
  readonly code = 'AUTHOR_USERNAME_TAKEN';
  readonly kind = 'conflict' as const;
  constructor(username: string) {
    super('That username is already in use.', { username });
  }
}

/** Kratos keeps recovery addresses unique installation-wide, same as usernames. */
export class AuthorEmailInUseError extends DomainError {
  readonly code = 'AUTHOR_EMAIL_IN_USE';
  readonly kind = 'conflict' as const;
  constructor() {
    super('That email address already has an account.');
  }
}

/**
 * The site admin is appointed, and replaced, only by a platform operator. A site
 * admin cannot invite another admin or demote themselves.
 */
export class AdminRoleNotAssignableError extends DomainError {
  readonly code = 'ADMIN_ROLE_NOT_ASSIGNABLE';
  readonly kind = 'forbidden' as const;
  constructor() {
    super('The site admin is appointed by a platform operator.');
  }
}

/** Deactivating yourself would end your own session mid-request. */
export class SelfDeactivationError extends DomainError {
  readonly code = 'AUTHOR_SELF_DEACTIVATION';
  readonly kind = 'conflict' as const;
  constructor() {
    super('You cannot deactivate your own account. Ask another admin.');
  }
}

/** A deactivated author is restored first, then edited — never edited in place. */
export class AuthorDeactivatedError extends DomainError {
  readonly code = 'AUTHOR_DEACTIVATED';
  readonly kind = 'conflict' as const;
  constructor() {
    super('This author is deactivated. Reactivate them before making changes.');
  }
}

/** A new invite link is only meaningful while the first one is unused. */
export class AuthorAlreadyActiveError extends DomainError {
  readonly code = 'AUTHOR_ALREADY_ACTIVE';
  readonly kind = 'conflict' as const;
  constructor() {
    super('This author has already signed in. Send them the password-reset page instead.');
  }
}
