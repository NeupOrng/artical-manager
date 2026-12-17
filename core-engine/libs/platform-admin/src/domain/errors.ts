import { DomainError } from '@core/shared';

/** Platform-admin management failures. `kind` maps to a status in the exception filter. */

export class PlatformAdminNotFoundError extends DomainError {
  readonly code = 'PLATFORM_ADMIN_NOT_FOUND';
  readonly kind = 'not-found' as const;
  constructor(identifier: string) {
    super('Platform admin not found.', { identifier });
  }
}

/** A super admin cannot change their own tier or deactivate themselves. */
export class SelfModificationError extends DomainError {
  readonly code = 'PLATFORM_ADMIN_SELF_MODIFICATION';
  readonly kind = 'forbidden' as const;
  constructor() {
    super('You cannot change your own tier or deactivate yourself. Ask another super admin.');
  }
}

/** The platform must always keep one active super admin, or nobody can appoint the next. */
export class LastSuperAdminError extends DomainError {
  readonly code = 'LAST_SUPER_ADMIN';
  readonly kind = 'conflict' as const;
  constructor() {
    super('This is the last active super admin. Appoint another one first.');
  }
}
