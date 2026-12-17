import { describe, it, expect } from 'vitest';
import { normalizeDomain, validateName, validateNicheLabel } from './tenant-fields';
import { InvalidDomainError, InvalidTenantFieldError } from './errors';

describe('normalizeDomain', () => {
  it('strips scheme, path and case', () => {
    expect(normalizeDomain('  HTTPS://News.Example.com/a/b?x=1  ')).toBe('news.example.com');
    expect(normalizeDomain('example.com/')).toBe('example.com');
  });

  it('accepts localhost forms for dev', () => {
    expect(normalizeDomain('tech.localhost')).toBe('tech.localhost');
    expect(normalizeDomain('localhost')).toBe('localhost');
  });

  it.each(['foo', 'a..b', '', '-a.com', 'a_b.com', 'exa mple.com', 'a.com:8080'])('rejects %j', (bad) => {
    expect(() => normalizeDomain(bad)).toThrow(InvalidDomainError);
  });
});

describe('field validators', () => {
  it('trims and bounds name', () => {
    expect(validateName('  Tech  ')).toBe('Tech');
    expect(() => validateName('   ')).toThrow(InvalidTenantFieldError);
    expect(() => validateName('x'.repeat(121))).toThrow(InvalidTenantFieldError);
  });

  it('trims and bounds niche label', () => {
    expect(validateNicheLabel(' Gaming ')).toBe('Gaming');
    expect(() => validateNicheLabel('x'.repeat(61))).toThrow(InvalidTenantFieldError);
  });
});
