import { describe, it, expect, beforeEach } from 'vitest';
import { IdentityConflictError, IdentityUnavailableError, AccessServiceUnavailableError } from '@core/author';
import { FakeAccessDirectory, FakeIdentityProvider } from '@core/author/testing/fakes';
import { FakePlatformAdminRepository } from '../testing/fakes';
import type { PlatformAdmin } from '../domain/platform-admin';
import {
  LastSuperAdminError,
  PlatformAdminNotFoundError,
  SelfModificationError,
} from '../domain/errors';
import {
  changePlatformTier,
  deactivatePlatformAdmin,
  invitePlatformAdmin,
  listPlatformAdmins,
  reactivatePlatformAdmin,
  reissuePlatformAdminInvite,
  type PlatformAdminManagementDeps,
} from './manage-platform-admins';

const admin = (id: string, over: Partial<PlatformAdmin> = {}): PlatformAdmin => ({
  id,
  kratosIdentityId: `identity-${id}`,
  username: id,
  name: `Name ${id}`,
  email: `${id}@example.test`,
  isActive: true,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  ...over,
});

let admins: FakePlatformAdminRepository;
let identities: FakeIdentityProvider;
let access: FakeAccessDirectory;
let deps: PlatformAdminManagementDeps;

beforeEach(() => {
  admins = new FakePlatformAdminRepository([admin('boss'), admin('second'), admin('plain')]);
  identities = new FakeIdentityProvider();
  for (const id of ['boss', 'second', 'plain']) {
    identities.identities.push({
      id: `identity-${id}`, username: id, email: `${id}@example.test`,
      name: `Name ${id}`, active: true, sessions: 1,
    });
  }
  access = new FakeAccessDirectory();
  access.tiers.set('boss', 'super_admin');
  access.tiers.set('plain', 'admin');
  let n = 0;
  deps = { admins, identities, access, newId: () => `new-${++n}` };
});

describe('listPlatformAdmins', () => {
  it('joins each row with its Keto tier, null when it has none', async () => {
    const list = await listPlatformAdmins(deps);
    expect(list.map(a => [a.id, a.tier])).toEqual([
      ['boss', 'super_admin'], ['plain', 'admin'], ['second', null],
    ]);
  });
});

describe('invitePlatformAdmin', () => {
  it('creates identity, tier tuple, row and link, normalising input', async () => {
    const result = await invitePlatformAdmin(deps, {
      username: '  Ada-Ops ', name: ' Ada ', email: ' ADA@Example.test ', tier: 'super_admin',
    });

    expect(result.platformAdminId).toBe('new-1');
    expect(identities.identities.at(-1)).toMatchObject({
      username: 'ada-ops', email: 'ada@example.test', name: 'Ada',
    });
    expect(admins.rows.at(-1)).toMatchObject({
      id: 'new-1', username: 'ada-ops', name: 'Ada', email: 'ada@example.test',
      kratosIdentityId: identities.identities.at(-1)!.id, isActive: true,
    });
    expect(access.tiers.get('new-1')).toBe('super_admin');
    expect(identities.links).toEqual([{ identityId: identities.identities.at(-1)!.id, expiresIn: '72h' }]);
    expect(result.invite.link).toContain(identities.identities.at(-1)!.id);
    expect(access.calls).toEqual(['setPlatformTier']);
  });

  it('rolls the identity back and leaves no row when the Keto write fails', async () => {
    access.failOn.setPlatformTier = new AccessServiceUnavailableError('PATCH down');
    const before = identities.identities.length;

    await expect(invitePlatformAdmin(deps, {
      username: 'ada-ops', name: 'Ada', email: 'ada@example.test', tier: 'admin',
    })).rejects.toBeInstanceOf(AccessServiceUnavailableError);

    expect(identities.identities).toHaveLength(before);
    expect(admins.rows.map(r => r.id)).toEqual(['boss', 'second', 'plain']);
    expect(identities.links).toEqual([]);
  });

  it('rolls the identity back when the row insert fails', async () => {
    admins.failCreateWith = new Error('db down');
    const before = identities.identities.length;

    await expect(invitePlatformAdmin(deps, {
      username: 'ada-ops', name: 'Ada', email: 'ada@example.test', tier: 'admin',
    })).rejects.toThrow('db down');

    expect(identities.identities).toHaveLength(before);
    expect(identities.links).toEqual([]);
  });

  it('lets a taken username propagate as the identity conflict', async () => {
    await expect(invitePlatformAdmin(deps, {
      username: 'boss', name: 'X', email: 'x@example.test', tier: 'admin',
    })).rejects.toMatchObject({ field: 'username' });
    expect(identities.identities).toHaveLength(3);
  });

  it('lets an email conflict from the identity service propagate', async () => {
    await expect(invitePlatformAdmin(deps, {
      username: 'fresh-one', name: 'X', email: 'boss@example.test', tier: 'admin',
    })).rejects.toBeInstanceOf(IdentityConflictError);
  });

  it('leaves the invite retryable when the link cannot be issued', async () => {
    identities.failOn.issueRecoveryLink = new IdentityUnavailableError('down');
    await expect(invitePlatformAdmin(deps, {
      username: 'ada-ops', name: 'Ada', email: 'ada@example.test', tier: 'admin',
    })).rejects.toBeInstanceOf(IdentityUnavailableError);

    const link = await reissuePlatformAdminInvite(deps, { targetId: 'new-1' });
    expect(link.link).toContain(admins.rows.at(-1)!.kratosIdentityId);
  });
});

describe('changePlatformTier', () => {
  it('refuses to change your own tier, before any I/O', async () => {
    await expect(changePlatformTier(deps, { actorId: 'boss', targetId: 'boss', tier: 'admin' }))
      .rejects.toBeInstanceOf(SelfModificationError);
    expect(access.calls).toEqual([]);
    expect(access.tiers.get('boss')).toBe('super_admin');
  });

  it('refuses to demote the last active super admin', async () => {
    await expect(changePlatformTier(deps, { actorId: 'plain', targetId: 'boss', tier: 'admin' }))
      .rejects.toBeInstanceOf(LastSuperAdminError);
    expect(access.tiers.get('boss')).toBe('super_admin');
  });

  it('does not count an inactive super admin towards the minimum', async () => {
    access.tiers.set('second', 'super_admin');
    admins.rows.find(r => r.id === 'second')!.isActive = false;

    await expect(changePlatformTier(deps, { actorId: 'plain', targetId: 'boss', tier: 'admin' }))
      .rejects.toBeInstanceOf(LastSuperAdminError);
  });

  it('demotes one of two super admins', async () => {
    access.tiers.set('second', 'super_admin');
    await changePlatformTier(deps, { actorId: 'second', targetId: 'boss', tier: 'admin' });
    expect(access.tiers.get('boss')).toBe('admin');
  });

  it('promotes an admin', async () => {
    await changePlatformTier(deps, { actorId: 'boss', targetId: 'plain', tier: 'super_admin' });
    expect(access.tiers.get('plain')).toBe('super_admin');
  });

  it('gives PlatformAdminNotFoundError for an unknown target', async () => {
    await expect(changePlatformTier(deps, { actorId: 'boss', targetId: 'ghost', tier: 'admin' }))
      .rejects.toBeInstanceOf(PlatformAdminNotFoundError);
  });
});

describe('deactivatePlatformAdmin', () => {
  it('refuses to deactivate yourself', async () => {
    await expect(deactivatePlatformAdmin(deps, { actorId: 'boss', targetId: 'boss' }))
      .rejects.toBeInstanceOf(SelfModificationError);
    expect(admins.rows.find(r => r.id === 'boss')!.isActive).toBe(true);
  });

  it('refuses to deactivate the last super admin', async () => {
    await expect(deactivatePlatformAdmin(deps, { actorId: 'plain', targetId: 'boss' }))
      .rejects.toBeInstanceOf(LastSuperAdminError);
    expect(admins.rows.find(r => r.id === 'boss')!.isActive).toBe(true);
    expect(identities.identities.find(i => i.id === 'identity-boss')!.active).toBe(true);
  });

  it('flips the row, disables the login and revokes sessions, keeping the tier tuple', async () => {
    await deactivatePlatformAdmin(deps, { actorId: 'boss', targetId: 'plain' });

    expect(admins.rows.find(r => r.id === 'plain')!.isActive).toBe(false);
    expect(identities.identities.find(i => i.id === 'identity-plain')).toMatchObject({
      active: false, sessions: 0,
    });
    expect(access.tiers.get('plain')).toBe('admin');
  });

  it('completes the identity steps on retry for an already-inactive target', async () => {
    admins.rows.find(r => r.id === 'plain')!.isActive = false;
    await deactivatePlatformAdmin(deps, { actorId: 'boss', targetId: 'plain' });
    expect(identities.identities.find(i => i.id === 'identity-plain')).toMatchObject({
      active: false, sessions: 0,
    });
  });

  it('gives PlatformAdminNotFoundError for an unknown target', async () => {
    await expect(deactivatePlatformAdmin(deps, { actorId: 'boss', targetId: 'ghost' }))
      .rejects.toBeInstanceOf(PlatformAdminNotFoundError);
  });
});

describe('reactivatePlatformAdmin', () => {
  it('restores the row and the login, with the tier still in place', async () => {
    await deactivatePlatformAdmin(deps, { actorId: 'boss', targetId: 'plain' });
    await reactivatePlatformAdmin(deps, { targetId: 'plain' });

    expect(admins.rows.find(r => r.id === 'plain')!.isActive).toBe(true);
    expect(identities.identities.find(i => i.id === 'identity-plain')!.active).toBe(true);
    expect(access.tiers.get('plain')).toBe('admin');
  });

  it('gives PlatformAdminNotFoundError for an unknown target', async () => {
    await expect(reactivatePlatformAdmin(deps, { targetId: 'ghost' }))
      .rejects.toBeInstanceOf(PlatformAdminNotFoundError);
  });
});

describe('reissuePlatformAdminInvite', () => {
  it('issues a link for the target identity', async () => {
    await reissuePlatformAdminInvite(deps, { targetId: 'second' });
    expect(identities.links).toEqual([{ identityId: 'identity-second', expiresIn: '72h' }]);
  });

  it('gives PlatformAdminNotFoundError for an unknown target', async () => {
    await expect(reissuePlatformAdminInvite(deps, { targetId: 'ghost' }))
      .rejects.toBeInstanceOf(PlatformAdminNotFoundError);
  });
});
