import { InvalidDomainError, InvalidTenantFieldError } from './errors';

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Reduces what an operator pasted ("https://News.Example.com/path") to the bare
 * hostname, or throws. Valid is RFC 1123 labels with at least one dot;
 * `localhost` is allowed for development.
 */
export function normalizeDomain(input: string): string {
  let host = input.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  host = host.split(/[/?#]/)[0] ?? '';
  host = host.replace(/\.$/, '');

  if (host === 'localhost') return host;
  if (host.length === 0 || host.length > 253 || !host.includes('.')) {
    throw new InvalidDomainError(input);
  }
  if (!host.split('.').every(label => LABEL.test(label))) {
    throw new InvalidDomainError(input);
  }
  return host;
}

function bounded(field: 'name' | 'nicheLabel', value: string, max: number, noun: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max) {
    throw new InvalidTenantFieldError(field, `The ${noun} must be 1–${max} characters.`);
  }
  return trimmed;
}

export const validateName = (value: string): string => bounded('name', value, 120, 'name');
export const validateNicheLabel = (value: string): string => bounded('nicheLabel', value, 60, 'niche label');
