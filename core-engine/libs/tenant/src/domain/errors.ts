import { DomainError } from '@core/shared';

export class DomainTakenError extends DomainError {
  readonly code = 'TENANT_DOMAIN_TAKEN';
  readonly kind = 'conflict' as const;
  constructor(domain: string) {
    super('That domain already belongs to another site.', { domain });
  }
}

export class InvalidDomainError extends DomainError {
  readonly code = 'TENANT_DOMAIN_INVALID';
  readonly kind = 'invariant' as const;
  constructor(input: string) {
    super('Enter a bare hostname such as news.example.com.', { input });
  }
}

export class InvalidTenantFieldError extends DomainError {
  readonly code = 'TENANT_FIELD_INVALID';
  readonly kind = 'invariant' as const;
  constructor(readonly field: 'name' | 'nicheLabel', message: string) {
    super(message, { field });
  }
}

export class TenantNotFoundError extends DomainError {
  readonly code = 'TENANT_NOT_FOUND';
  readonly kind = 'not-found' as const;
  constructor(tenantId: string) {
    super('Site not found.', { tenantId });
  }
}

/**
 * Hydra could not issue or rotate a site's API credentials. Not a DomainError,
 * like AccessServiceUnavailableError: it maps to a 503 and means "try again".
 * Never carries a client secret.
 */
export class SiteCredentialsUnavailableError extends Error {
  constructor(reason: string) {
    super(`Site credentials service unavailable: ${reason}`);
    this.name = 'SiteCredentialsUnavailableError';
  }
}
