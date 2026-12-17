import { describe, it, expect, beforeEach } from 'vitest';
import { ForbiddenException, InternalServerErrorException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { asTenantId } from '@core/shared';
import type {
  AnyPermission,
  Permission,
  PermissionChecker,
  PermissionResource,
  PermissionSubject,
  PlatformPermission,
} from '@core/author';
import { FakePermissionChecker } from '@core/author/testing/fakes';
import { PermissionGuard } from './permission.guard';
import {
  PERMISSION_KEY,
  PLATFORM_PERMISSION_KEY,
  SITE_PERMISSION_KEY,
  type SitePermissionMeta,
} from '../decorators/permissions.decorator';
import type { AuthenticatedRequest } from './principal.guard';
import type { Principal } from '../principal';

/**
 * The guard decides WHICH question to ask Keto (subject, permission, resource)
 * and refuses principals of the wrong kind; the answer itself is the checker's.
 * The checker is a fake that records nothing but the triples it was told to
 * allow, plus a recording wrapper for "was it asked, and with what".
 */

const TECH = asTenantId('0198f000-0000-7000-8000-000000000001');
const GAMING = '0198f000-0000-7000-8000-000000000002';

const author: Principal = {
  kind: 'author',
  authorId: 'author-1',
  tenantId: TECH,
  role: 'editor',
  username: 'mara-okonkwo',
  name: 'Mara Okonkwo',
};

const platformAdmin: Principal = {
  kind: 'platform-admin',
  platformAdminId: 'pa-1',
  username: 'superadmin',
  name: 'Platform Owner',
  tier: 'super_admin',
};

const authorSubject: PermissionSubject = { kind: 'author', authorId: 'author-1', tenantId: TECH };
const operatorSubject: PermissionSubject = { kind: 'platform-admin', platformAdminId: 'pa-1' };

interface Metadata {
  permission?: Permission;
  platform?: PlatformPermission;
  site?: SitePermissionMeta;
  /** Metadata placed on the class rather than the handler. */
  onClass?: { platform?: PlatformPermission };
  params?: Record<string, string>;
}

/** A context carrying metadata the way the three decorators set it. */
function contextFor(principal: Principal | undefined, metadata: Metadata = {}): ExecutionContext {
  const handler = () => undefined;
  class Controller {}
  if (metadata.permission) Reflect.defineMetadata(PERMISSION_KEY, metadata.permission, handler);
  if (metadata.platform) Reflect.defineMetadata(PLATFORM_PERMISSION_KEY, metadata.platform, handler);
  if (metadata.site) Reflect.defineMetadata(SITE_PERMISSION_KEY, metadata.site, handler);
  if (metadata.onClass?.platform) {
    Reflect.defineMetadata(PLATFORM_PERMISSION_KEY, metadata.onClass.platform, Controller);
  }

  const req = { principal, params: metadata.params ?? {} } as unknown as AuthenticatedRequest;
  return {
    getHandler: () => handler,
    getClass: () => Controller,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

interface Asked {
  subject: PermissionSubject;
  permission: AnyPermission;
  resource: PermissionResource;
}

let checker: FakePermissionChecker;
let asked: Asked[];
let guard: PermissionGuard;

function buildGuard(inner: PermissionChecker) {
  return new PermissionGuard(new Reflector(), {
    can: async (subject, permission, resource) => {
      asked.push({ subject, permission, resource });
      return inner.can(subject, permission, resource);
    },
  });
}

beforeEach(() => {
  checker = new FakePermissionChecker();
  asked = [];
  guard = buildGuard(checker);
});

describe('PermissionGuard', () => {
  it('lets an unannotated route through without asking the checker', async () => {
    await expect(guard.canActivate(contextFor(author))).resolves.toBe(true);
    await expect(guard.canActivate(contextFor(platformAdmin))).resolves.toBe(true);
    expect(asked).toEqual([]);
  });

  it('fails loudly when it runs without PrincipalGuard', async () => {
    // A wiring mistake, not a permission decision: refusing with a 403 here
    // would look like a permissions bug and be debugged in the wrong place.
    await expect(guard.canActivate(contextFor(undefined, { permission: 'articles.read' })))
      .rejects.toBeInstanceOf(InternalServerErrorException);
  });

  describe('@RequirePermission', () => {
    it('allows an author when the checker allows, asking about their own tenant', async () => {
      checker.allow(authorSubject, 'articles.publish', { kind: 'tenant', tenantId: TECH });

      await expect(guard.canActivate(contextFor(author, { permission: 'articles.publish' })))
        .resolves.toBe(true);
      expect(asked).toEqual([
        {
          subject: authorSubject,
          permission: 'articles.publish',
          resource: { kind: 'tenant', tenantId: TECH },
        },
      ]);
    });

    it('refuses with FORBIDDEN naming the permission when the checker denies', async () => {
      const error = await guard
        .canActivate(contextFor(author, { permission: 'articles.publish' }))
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'FORBIDDEN',
        details: { permission: 'articles.publish' },
      });
    });

    it('refuses a platform admin without asking the checker — they have no tenant', async () => {
      await expect(guard.canActivate(contextFor(platformAdmin, { permission: 'articles.read' })))
        .rejects.toBeInstanceOf(ForbiddenException);
      expect(asked).toEqual([]);
    });
  });

  describe('@RequirePlatformPermission', () => {
    it('refuses an author without asking the checker', async () => {
      await expect(guard.canActivate(contextFor(author, { platform: 'platform.operate' })))
        .rejects.toBeInstanceOf(ForbiddenException);
      expect(asked).toEqual([]);
    });

    it('checks a platform admin against the platform resource', async () => {
      checker.allow(operatorSubject, 'platform.operate', { kind: 'platform' });

      await expect(guard.canActivate(contextFor(platformAdmin, { platform: 'platform.operate' })))
        .resolves.toBe(true);
      expect(asked).toEqual([
        { subject: operatorSubject, permission: 'platform.operate', resource: { kind: 'platform' } },
      ]);
    });

    it('refuses a platform admin the checker denies', async () => {
      const error = await guard
        .canActivate(contextFor(platformAdmin, { platform: 'platform.manage_platform_admins' }))
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'FORBIDDEN',
        details: { permission: 'platform.manage_platform_admins' },
      });
    });
  });

  describe('@RequireSitePermission', () => {
    const site: SitePermissionMeta = { permission: 'site.appoint_admin', param: 'tenantId' };

    it('checks a platform admin against the site named in the route param', async () => {
      checker.allow(operatorSubject, 'site.appoint_admin', { kind: 'tenant', tenantId: asTenantId(GAMING) });

      await expect(
        guard.canActivate(contextFor(platformAdmin, { site, params: { tenantId: GAMING } })),
      ).resolves.toBe(true);
      expect(asked).toEqual([
        {
          subject: operatorSubject,
          permission: 'site.appoint_admin',
          resource: { kind: 'tenant', tenantId: GAMING },
        },
      ]);
    });

    it('reads the site from the configured param name', async () => {
      checker.allow(operatorSubject, 'site.oversee', { kind: 'tenant', tenantId: asTenantId(GAMING) });

      await expect(
        guard.canActivate(contextFor(platformAdmin, {
          site: { permission: 'site.oversee', param: 'siteId' },
          params: { siteId: GAMING, tenantId: TECH },
        })),
      ).resolves.toBe(true);
    });

    it('refuses a non-UUID param without asking the checker', async () => {
      await expect(
        guard.canActivate(contextFor(platformAdmin, { site, params: { tenantId: 'not-a-uuid' } })),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(guard.canActivate(contextFor(platformAdmin, { site, params: {} })))
        .rejects.toBeInstanceOf(ForbiddenException);
      expect(asked).toEqual([]);
    });

    it('refuses an author, who never names a site', async () => {
      await expect(
        guard.canActivate(contextFor(author, { site, params: { tenantId: TECH } })),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(asked).toEqual([]);
    });

    it('refuses a platform admin the checker denies for that site', async () => {
      checker.allow(operatorSubject, 'site.appoint_admin', { kind: 'tenant', tenantId: TECH });

      const error = await guard
        .canActivate(contextFor(platformAdmin, { site, params: { tenantId: GAMING } }))
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'FORBIDDEN',
        details: { permission: 'site.appoint_admin' },
      });
    });
  });

  describe('a class-level platform permission with a method-level site permission', () => {
    const metadata = (params: Record<string, string> = { tenantId: GAMING }): Metadata => ({
      onClass: { platform: 'platform.operate' },
      site: { permission: 'site.appoint_admin', param: 'tenantId' },
      params,
    });

    it('checks both when both pass', async () => {
      checker.allow(operatorSubject, 'platform.operate', { kind: 'platform' });
      checker.allow(operatorSubject, 'site.appoint_admin', { kind: 'tenant', tenantId: asTenantId(GAMING) });

      await expect(guard.canActivate(contextFor(platformAdmin, metadata()))).resolves.toBe(true);
      expect(asked.map(a => a.permission)).toEqual(['platform.operate', 'site.appoint_admin']);
    });

    it('refuses when the second check denies, after the first has passed', async () => {
      checker.allow(operatorSubject, 'platform.operate', { kind: 'platform' });

      const error = await guard
        .canActivate(contextFor(platformAdmin, metadata()))
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'FORBIDDEN',
        details: { permission: 'site.appoint_admin' },
      });
      expect(asked.map(a => a.permission)).toEqual(['platform.operate', 'site.appoint_admin']);
    });

    it('refuses on the first denial without reaching the second', async () => {
      await expect(guard.canActivate(contextFor(platformAdmin, metadata())))
        .rejects.toBeInstanceOf(ForbiddenException);
      expect(asked.map(a => a.permission)).toEqual(['platform.operate']);
    });
  });

  it('fails closed: a checker error propagates instead of allowing', async () => {
    const outage = new Error('keto unreachable');
    const failing = new PermissionGuard(new Reflector(), {
      can: () => Promise.reject(outage),
    });

    await expect(failing.canActivate(contextFor(author, { permission: 'articles.read' })))
      .rejects.toBe(outage);
  });
});
