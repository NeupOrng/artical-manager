import { describe, it, expect } from 'vitest';
import { asTenantId } from '@core/shared';
import type { Author } from './author';
import {
  assertCanDeactivate,
  isActive,
  normaliseAndValidateUsername,
  statusOf,
} from './access';
import { InvalidAuthorUsernameError, SelfDeactivationError } from './errors';

const author = (over: Partial<Author> = {}): Author => ({
  id: 'author-1',
  tenantId: asTenantId('tenant-1'),
  kratosIdentityId: 'identity-1',
  username: 'mara-okonkwo',
  name: 'Mara Okonkwo',
  email: 'mara@example.test',
  quote: null,
  telegram: null,
  contactPublic: false,
  avatarUrl: null,
  deactivatedAt: null,
  lastSeenAt: new Date('2026-09-01T00:00:00Z'),
  ...over,
});

describe('statusOf', () => {
  it('is invited until the first authenticated request', () => {
    expect(statusOf(author({ lastSeenAt: null }))).toBe('invited');
    expect(statusOf(author())).toBe('active');
  });

  it('is deactivated regardless of whether they ever signed in', () => {
    const at = new Date('2026-09-10T00:00:00Z');
    expect(statusOf(author({ deactivatedAt: at }))).toBe('deactivated');
    expect(statusOf(author({ deactivatedAt: at, lastSeenAt: null }))).toBe('deactivated');
  });
});

describe('isActive', () => {
  it('is about access, not about having signed in', () => {
    expect(isActive(author({ lastSeenAt: null }))).toBe(true);
    expect(isActive(author({ deactivatedAt: new Date() }))).toBe(false);
  });
});

describe('normaliseAndValidateUsername', () => {
  it('normalises before validating', () => {
    expect(normaliseAndValidateUsername('  Mara-Okonkwo ')).toBe('mara-okonkwo');
  });

  it('refuses anything that would need encoding in a URL', () => {
    for (const bad of ['mara okonkwo', 'maré', 'ab', '-mara', 'mara/okonkwo']) {
      expect(() => normaliseAndValidateUsername(bad)).toThrow(InvalidAuthorUsernameError);
    }
  });
});

describe('assertCanDeactivate', () => {
  it('refuses deactivating yourself', () => {
    expect(() => assertCanDeactivate({ target: author(), actorId: 'author-1' }))
      .toThrow(SelfDeactivationError);
  });

  it('allows deactivating someone else', () => {
    expect(() => assertCanDeactivate({ target: author(), actorId: 'someone-else' })).not.toThrow();
  });
});
