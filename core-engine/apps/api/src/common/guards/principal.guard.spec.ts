import { describe, it, expect, beforeEach } from 'vitest';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { asTenantId } from '@core/shared';
import type { Author } from '@core/author';
import { FakeAccessDirectory, FakeAuthorRepository } from '@core/author/testing/fakes';
import type { PlatformAdmin } from '@core/platform-admin';
import { FakePlatformAdminRepository } from '@core/platform-admin/testing/fakes';
import { PrincipalGuard, type AuthenticatedRequest } from './principal.guard';

/**
 * Unit tests against in-memory port fakes — no database, per the testing
 * convention in core-engine/CLAUDE.md.
 *
 * This guard is the point where an edge-validated identity becomes a tenant
 * scope, so the cases that matter are the refusals, not the happy path.
 */

const TECH = '0198f000-0000-7000-8000-000000000001';

const anAuthor = (over: Partial<Author> = {}): Author => ({
  id: 'author-1',
  tenantId: asTenantId(TECH),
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

const aPlatformAdmin = (over: Partial<PlatformAdmin> = {}): PlatformAdmin => ({
  id: 'pa-1',
  kratosIdentityId: 'identity-p',
  username: 'superadmin',
  name: 'Platform Owner',
  email: 'superadmin@example.test',
  isActive: true,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  ...over,
});

/** Authors keyed by Kratos identity id, as the guard looks them up. */
const authorsBy = (byIdentity: Record<string, Author> = {}) =>
  new FakeAuthorRepository(
    Object.entries(byIdentity).map(([identityId, a]) => ({ ...a, kratosIdentityId: identityId })),
  );

/** A directory where the default author is an editor of TECH. */
const directoryWithEditor = () => {
  const directory = new FakeAccessDirectory();
  directory.grant(asTenantId(TECH), 'author-1', 'editor');
  return directory;
};

class FakePlatformAdmins extends FakePlatformAdminRepository {
  constructor(private readonly byIdentity: Record<string, PlatformAdmin> = {}) {
    super();
  }
  override findByKratosIdentityId(id: string): Promise<PlatformAdmin | null> {
    return Promise.resolve(this.byIdentity[id] ?? null);
  }
}

function contextFor(headers: Record<string, string>): {
  ctx: ExecutionContext;
  req: AuthenticatedRequest;
} {
  const req = { headers, method: 'GET', url: '/admin/v1/me' } as unknown as
    AuthenticatedRequest;

  const ctx = {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;

  return { ctx, req };
}

let directory: FakeAccessDirectory;

const guardFor = (
  authors: FakeAuthorRepository,
  platformAdmins: FakePlatformAdmins = new FakePlatformAdmins(),
) => new PrincipalGuard(authors, platformAdmins, directory);

beforeEach(() => {
  directory = directoryWithEditor();
});

describe('PrincipalGuard', () => {
  describe('when the identity header is absent', () => {
    it('rejects with 401', async () => {
      const { ctx } = contextFor({});
      await expect(guardFor(authorsBy()).canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });

    it('rejects an empty header rather than treating it as an identity', async () => {
      // A blank header is not a subject. Falling through here would look up the
      // empty string and, on a table with a blank row, authenticate as it.
      const { ctx } = contextFor({ 'x-kratos-identity-id': '' });
      await expect(guardFor(authorsBy()).canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('when the identity resolves to an author', () => {
    it('attaches an author principal carrying the tenant and the directory role', async () => {
      const { ctx, req } = contextFor({ 'x-kratos-identity-id': 'identity-a' });

      await expect(guardFor(authorsBy({ 'identity-a': anAuthor() })).canActivate(ctx)).resolves.toBe(true);
      expect(req.principal).toEqual({
        kind: 'author',
        authorId: 'author-1',
        tenantId: TECH,
        role: 'editor',
        username: 'mara-okonkwo',
        name: 'Mara Okonkwo',
      });
    });

    it('takes the role from the directory, not from the author row', async () => {
      directory = new FakeAccessDirectory();
      directory.grant(asTenantId(TECH), 'author-1', 'admin');
      const { ctx, req } = contextFor({ 'x-kratos-identity-id': 'identity-a' });

      await guardFor(authorsBy({ 'identity-a': anAuthor() })).canActivate(ctx);

      expect(req.principal).toMatchObject({ role: 'admin' });
    });

    it('takes the tenant from the resolved row, not from client input', async () => {
      // The classic impersonation attempt: supply a tenant alongside the
      // identity. The header must be ignored entirely — docs/tenant-isolation.md.
      const { ctx, req } = contextFor({
        'x-kratos-identity-id': 'identity-a',
        'x-tenant-id': '0198f000-0000-7000-8000-000000000002',
      });

      await guardFor(authorsBy({ 'identity-a': anAuthor() })).canActivate(ctx);
      expect(req.principal).toMatchObject({ tenantId: TECH });
    });

    it('refuses an author with no role, with a code distinct from "not provisioned"', async () => {
      directory = new FakeAccessDirectory();
      const { ctx, req } = contextFor({ 'x-kratos-identity-id': 'identity-a' });

      const error = await guardFor(authorsBy({ 'identity-a': anAuthor() }))
        .canActivate(ctx)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({ code: 'NO_ROLE' });
      expect(req.principal).toBeUndefined();
    });

    it('propagates a directory failure rather than refusing or allowing', async () => {
      const outage = new Error('keto unreachable');
      directory.failOn.roleOf = outage;
      const { ctx, req } = contextFor({ 'x-kratos-identity-id': 'identity-a' });

      const error = await guardFor(authorsBy({ 'identity-a': anAuthor() }))
        .canActivate(ctx)
        .catch((e: unknown) => e);

      expect(error).toBe(outage);
      expect(req.principal).toBeUndefined();
    });
  });

  describe('when the identity resolves to a platform admin', () => {
    it('attaches a principal with the directory tier, no tenant and no role', async () => {
      directory.tiers.set('pa-1', 'super_admin');
      const guard = guardFor(authorsBy(), new FakePlatformAdmins({ 'identity-p': aPlatformAdmin() }));

      const { ctx, req } = contextFor({ 'x-kratos-identity-id': 'identity-p' });
      await expect(guard.canActivate(ctx)).resolves.toBe(true);

      expect(req.principal).toEqual({
        kind: 'platform-admin',
        platformAdminId: 'pa-1',
        username: 'superadmin',
        name: 'Platform Owner',
        tier: 'super_admin',
      });
      // The absence is the point: nothing can read a tenant off this principal,
      // so no tenant-scoped repository can be called on their behalf.
      expect(req.principal).not.toHaveProperty('tenantId');
      expect(req.principal).not.toHaveProperty('role');
    });

    it('refuses an operator with no tier, with its own code', async () => {
      const guard = guardFor(authorsBy(), new FakePlatformAdmins({ 'identity-p': aPlatformAdmin() }));
      const { ctx, req } = contextFor({ 'x-kratos-identity-id': 'identity-p' });

      const error = await guard.canActivate(ctx).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({ code: 'NO_PLATFORM_TIER' });
      expect(req.principal).toBeUndefined();
    });

    it('refuses a deactivated platform admin without consulting the directory', async () => {
      directory.tiers.set('pa-1', 'super_admin');
      const guard = guardFor(
        authorsBy(),
        new FakePlatformAdmins({ 'identity-p': aPlatformAdmin({ isActive: false }) }),
      );

      const { ctx } = contextFor({ 'x-kratos-identity-id': 'identity-p' });
      // Immediately, on the next request — not at the next token expiry. This
      // is the whole reason the principal is resolved per request.
      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
      expect(directory.calls).toEqual([]);
    });

    it('propagates a directory failure rather than refusing or allowing', async () => {
      const outage = new Error('keto unreachable');
      directory.failOn.platformTierOf = outage;
      const guard = guardFor(authorsBy(), new FakePlatformAdmins({ 'identity-p': aPlatformAdmin() }));
      const { ctx } = contextFor({ 'x-kratos-identity-id': 'identity-p' });

      await expect(guard.canActivate(ctx)).rejects.toBe(outage);
    });
  });

  describe('when the identity matches nothing', () => {
    it('refuses with 403 and does NOT auto-provision', async () => {
      const authors = authorsBy();
      const guard = guardFor(authors);

      const { ctx, req } = contextFor({ 'x-kratos-identity-id': 'stranger' });

      // A valid Kratos session proves an identity exists, not that anyone
      // assigned it to a tenant. Creating an Author here would silently grant
      // access to whichever tenant we guessed — docs/auth-request-flow.md.
      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
      expect(req.principal).toBeUndefined();
      expect(authors.rows).toEqual([]);
    });
  });

  describe('resolution order', () => {
    it('prefers the author when an identity somehow matches both tables', async () => {
      // No database constraint can span two tables, so the order is fixed in
      // code rather than left to whichever query happens to return first.
      directory.tiers.set('pa-1', 'super_admin');
      const guard = guardFor(
        authorsBy({ both: anAuthor() }),
        new FakePlatformAdmins({ both: aPlatformAdmin() }),
      );

      const { ctx, req } = contextFor({ 'x-kratos-identity-id': 'both' });
      await guard.canActivate(ctx);

      expect(req.principal?.kind).toBe('author');
    });
  });
});

describe('a deactivated author', () => {
  const deactivated = () =>
    authorsBy({ 'identity-1': anAuthor({ deactivatedAt: new Date('2026-09-20T00:00:00Z') }) });

  it('is refused, with a code the backoffice can tell apart from "not provisioned"', async () => {
    const { ctx } = contextFor({ 'x-kratos-identity-id': 'identity-1' });

    const error = await guardFor(deactivated()).canActivate(ctx).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getResponse()).toMatchObject({ code: 'ACCOUNT_DEACTIVATED' });
  });

  it('is refused without the directory being consulted', async () => {
    const { ctx } = contextFor({ 'x-kratos-identity-id': 'identity-1' });

    await guardFor(deactivated()).canActivate(ctx).catch(() => undefined);

    expect(directory.calls).toEqual([]);
  });

  it('never gets a tenant scope attached to the request', async () => {
    const { ctx, req } = contextFor({ 'x-kratos-identity-id': 'identity-1' });

    await guardFor(deactivated()).canActivate(ctx).catch(() => undefined);

    expect(req.principal).toBeUndefined();
  });
});

describe('recording last-seen', () => {
  it('is fire-and-forget, so a failure cannot refuse a valid request', async () => {
    const authors = authorsBy({ 'identity-1': anAuthor() });
    authors.touchLastSeen = () => Promise.reject(new Error('database gone'));
    const { ctx, req } = contextFor({ 'x-kratos-identity-id': 'identity-1' });

    await expect(guardFor(authors).canActivate(ctx)).resolves.toBe(true);
    expect(req.principal).toMatchObject({ kind: 'author' });
  });

  it('asks for a refresh only of values older than an hour', async () => {
    const authors = authorsBy({ 'identity-1': anAuthor() });
    const calls: Date[] = [];
    authors.touchLastSeen = (_tenantId, _authorId, staleBefore?: Date) => {
      if (staleBefore) calls.push(staleBefore);
      return Promise.resolve();
    };

    await guardFor(authors).canActivate(contextFor({ 'x-kratos-identity-id': 'identity-1' }).ctx);

    expect(calls).toHaveLength(1);
    const ageMs = Date.now() - calls[0]!.getTime();
    expect(ageMs).toBeGreaterThanOrEqual(59 * 60 * 1000);
    expect(ageMs).toBeLessThanOrEqual(61 * 60 * 1000);
  });
});
