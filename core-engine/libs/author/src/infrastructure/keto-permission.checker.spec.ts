import { describe, it, expect } from 'vitest';
import { asTenantId } from '@core/shared';
import { AccessServiceUnavailableError } from '../application/access-ports';
import { KetoPermissionChecker } from './keto-permission.checker';
import type { KetoClient } from './keto.client';

const T1 = asTenantId('tenant-1');
const T2 = asTenantId('tenant-2');

function setup(allowed = true) {
  const calls: unknown[][] = [];
  const keto = {
    check: async (...args: unknown[]) => {
      calls.push(args);
      return allowed;
    },
  } as unknown as KetoClient;
  return { calls, checker: new KetoPermissionChecker(keto) };
}

describe('KetoPermissionChecker', () => {
  it('asks Keto about an author on their own tenant', async () => {
    const { checker, calls } = setup();
    const ok = await checker.can(
      { kind: 'author', authorId: 'a1', tenantId: T1 },
      'articles.publish',
      { kind: 'tenant', tenantId: T1 },
    );
    expect(ok).toBe(true);
    expect(calls).toEqual([['Tenant', T1, 'articles_publish', { namespace: 'Author', object: 'a1' }]]);
  });

  it('returns false for another tenant without calling Keto', async () => {
    const { checker, calls } = setup();
    const ok = await checker.can(
      { kind: 'author', authorId: 'a1', tenantId: T1 },
      'articles.publish',
      { kind: 'tenant', tenantId: T2 },
    );
    expect(ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('returns Keto\'s false answer', async () => {
    const { checker } = setup(false);
    expect(await checker.can(
      { kind: 'author', authorId: 'a1', tenantId: T1 },
      'authors.invite',
      { kind: 'tenant', tenantId: T1 },
    )).toBe(false);
  });

  it('checks a platform admin\'s site permission on the tenant', async () => {
    const { checker, calls } = setup();
    await checker.can({ kind: 'platform-admin', platformAdminId: 'p1' }, 'site.oversee', { kind: 'tenant', tenantId: T1 });
    expect(calls).toEqual([['Tenant', T1, 'oversee', { namespace: 'PlatformAdmin', object: 'p1' }]]);
  });

  it('checks a platform permission on Platform:main', async () => {
    const { checker, calls } = setup();
    await checker.can({ kind: 'platform-admin', platformAdminId: 'p1' }, 'platform.operate', { kind: 'platform' });
    expect(calls).toEqual([['Platform', 'main', 'operate', { namespace: 'PlatformAdmin', object: 'p1' }]]);
  });

  it('redirects a platform permission asked on a tenant to Platform:main', async () => {
    const { checker, calls } = setup();
    await checker.can({ kind: 'platform-admin', platformAdminId: 'p1' }, 'platform.operate', { kind: 'tenant', tenantId: T1 });
    expect(calls).toEqual([['Platform', 'main', 'operate', { namespace: 'PlatformAdmin', object: 'p1' }]]);
  });

  it('denies an author on the platform resource, and a tenant permission there', async () => {
    const { checker, calls } = setup();
    expect(await checker.can({ kind: 'author', authorId: 'a1', tenantId: T1 }, 'platform.operate', { kind: 'platform' })).toBe(false);
    expect(await checker.can({ kind: 'platform-admin', platformAdminId: 'p1' }, 'articles.read', { kind: 'platform' })).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('propagates a Keto error instead of answering false', async () => {
    const keto = {
      check: async () => { throw new AccessServiceUnavailableError('down'); },
    } as unknown as KetoClient;
    await expect(new KetoPermissionChecker(keto).can(
      { kind: 'author', authorId: 'a1', tenantId: T1 },
      'articles.read',
      { kind: 'tenant', tenantId: T1 },
    )).rejects.toBeInstanceOf(AccessServiceUnavailableError);
  });
});
