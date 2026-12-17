import { describe, it, expect } from 'vitest';
import { asTenantId } from '@core/shared';
import { KetoAccessDirectory } from './keto-access.directory';
import { KetoClient as RealKetoClient, type KetoClient, type RelationTuple, type TupleDelta } from './keto.client';

const T = asTenantId('tenant-1');
const OTHER = asTenantId('tenant-2');

const author = (tenant: string, relation: string, id: string): RelationTuple => ({
  namespace: 'Tenant', object: tenant, relation, subject: { namespace: 'Author', object: id },
});
const operator = (relation: string, id: string): RelationTuple => ({
  namespace: 'Platform', object: 'main', relation, subject: { namespace: 'PlatformAdmin', object: id },
});

/** A stub that serves `list` from a tuple set (honouring the filter) and records patches and puts. */
function setup(store: RelationTuple[]) {
  const patches: TupleDelta[][] = [];
  const puts: RelationTuple[] = [];
  const keto = {
    list: async (f: { namespace: string; object?: string; relation?: string; subject?: { namespace: string; object: string } }) =>
      store.filter(t =>
        t.namespace === f.namespace
        && (f.object === undefined || t.object === f.object)
        && (f.relation === undefined || t.relation === f.relation)
        && (!f.subject || (t.subject.namespace === f.subject.namespace && t.subject.object === f.subject.object))),
    patch: async (d: TupleDelta[]) => { patches.push(d); },
    put: async (t: RelationTuple) => { puts.push(t); },
  } as unknown as KetoClient;
  return { patches, puts, dir: new KetoAccessDirectory(keto) };
}

describe('KetoAccessDirectory reads', () => {
  it('roleOf picks the highest of several tuples, and null for none', async () => {
    const { dir } = setup([author(T, 'contributors', 'a1'), author(T, 'editors', 'a1'), author(OTHER, 'admin', 'a1')]);
    expect(await dir.roleOf(T, 'a1')).toBe('editor');
    expect(await dir.roleOf(T, 'nobody')).toBeNull();
  });

  it('rolesFor maps each author of the site to their highest role', async () => {
    const { dir } = setup([
      author(T, 'admin', 'a1'), author(T, 'editors', 'a1'), author(T, 'contributors', 'a2'),
      { namespace: 'Tenant', object: T, relation: 'platform', subject: { namespace: 'Platform', object: 'main' } },
      author(OTHER, 'admin', 'a3'),
    ]);
    expect([...(await dir.rolesFor(T))]).toEqual([['a1', 'admin'], ['a2', 'contributor']]);
  });

  it('adminOf returns the admin author or null', async () => {
    const { dir } = setup([author(T, 'admin', 'a1')]);
    expect(await dir.adminOf(T)).toBe('a1');
    expect(await dir.adminOf(OTHER)).toBeNull();
  });

  it('platformTierOf gives super_admin over admin', async () => {
    const { dir } = setup([operator('admins', 'p1'), operator('super_admins', 'p1'), operator('admins', 'p2')]);
    expect(await dir.platformTierOf('p1')).toBe('super_admin');
    expect(await dir.platformTierOf('p2')).toBe('admin');
    expect(await dir.platformTierOf('p3')).toBeNull();
  });
});

describe('KetoAccessDirectory platform tiers', () => {
  it('platformTiers merges both relations, super_admin winning, ignoring other subjects', async () => {
    const { dir } = setup([
      operator('admins', 'p1'), operator('super_admins', 'p1'), operator('admins', 'p2'),
      operator('super_admins', 'p3'), author(T, 'admin', 'a1'),
    ]);
    expect([...(await dir.platformTiers())]).toEqual([
      ['p1', 'super_admin'], ['p2', 'admin'], ['p3', 'super_admin'],
    ]);
  });

  it('platformTiers pages through next_page_token', async () => {
    const tokens: (string | null)[] = [];
    const fetchFake = (async (url: string) => {
      const token = new URL(url).searchParams.get('page_token');
      tokens.push(token);
      const first = !token;
      return new Response(JSON.stringify({
        relation_tuples: [{
          namespace: 'Platform', object: 'main', relation: first ? 'admins' : 'super_admins',
          subject_set: { namespace: 'PlatformAdmin', object: first ? 'p1' : 'p2', relation: '' },
        }],
        next_page_token: first ? 'page-2' : '',
      }), { status: 200 });
    }) as unknown as typeof fetch;
    const dir = new KetoAccessDirectory(
      new RealKetoClient({ readUrl: 'http://r', writeUrl: 'http://w', fetch: fetchFake }),
    );

    expect([...(await dir.platformTiers())]).toEqual([['p1', 'admin'], ['p2', 'super_admin']]);
    expect(tokens).toEqual([null, 'page-2']);
  });

  it('setPlatformTier sends ONE patch deleting the other relation and inserting this one', async () => {
    const { dir, patches } = setup([operator('admins', 'p1')]);

    await dir.setPlatformTier('p1', 'super_admin');
    await dir.setPlatformTier('p1', 'admin');

    expect(patches).toEqual([
      [
        { action: 'delete', tuple: operator('admins', 'p1') },
        { action: 'insert', tuple: operator('super_admins', 'p1') },
      ],
      [
        { action: 'delete', tuple: operator('super_admins', 'p1') },
        { action: 'insert', tuple: operator('admins', 'p1') },
      ],
    ]);
  });
});

describe('KetoAccessDirectory writes', () => {
  it('appointAdmin swaps the admins in ONE patch', async () => {
    const { dir, patches } = setup([author(T, 'admin', 'old'), author(T, 'editors', 'new')]);

    expect(await dir.appointAdmin(T, 'new')).toEqual({ previousAdminId: 'old' });

    expect(patches).toEqual([[
      { action: 'delete', tuple: author(T, 'admin', 'old') },
      { action: 'insert', tuple: author(T, 'editors', 'old') },
      { action: 'delete', tuple: author(T, 'editors', 'new') },
      { action: 'insert', tuple: author(T, 'admin', 'new') },
    ]]);
  });

  it('appointAdmin with no current admin just inserts', async () => {
    const { dir, patches } = setup([]);
    expect(await dir.appointAdmin(T, 'new')).toEqual({ previousAdminId: null });
    expect(patches).toEqual([[{ action: 'insert', tuple: author(T, 'admin', 'new') }]]);
  });

  it('appointAdmin is a no-op for the only admin', async () => {
    const { dir, patches } = setup([author(T, 'admin', 'a1')]);
    expect(await dir.appointAdmin(T, 'a1')).toEqual({ previousAdminId: null });
    expect(patches).toEqual([]);
  });

  it('setMemberRole deletes only this author\'s role tuples, never someone else\'s admin', async () => {
    const { dir, patches } = setup([
      author(T, 'admin', 'boss'), author(T, 'editors', 'a1'), author(OTHER, 'contributors', 'a1'),
      { namespace: 'Tenant', object: T, relation: 'platform', subject: { namespace: 'Platform', object: 'main' } },
    ]);

    await dir.setMemberRole(T, 'a1', 'contributor');

    expect(patches).toEqual([[
      { action: 'delete', tuple: author(T, 'editors', 'a1') },
      { action: 'insert', tuple: author(T, 'contributors', 'a1') },
    ]]);
  });

  it('attachTenant puts the platform link', async () => {
    const { dir, puts } = setup([]);
    await dir.attachTenant(T);
    expect(puts).toEqual([{
      namespace: 'Tenant', object: T, relation: 'platform',
      subject: { namespace: 'Platform', object: 'main' },
    }]);
  });
});

describe('KetoAccessDirectory through the real client', () => {
  it('re-setting the role an author already has still sends the insert', async () => {
    const bodies: { action: string; relation_tuple: { relation: string } }[][] = [];
    const fetchFake = (async (url: string, init: RequestInit) => {
      if (init.method === 'PATCH') {
        bodies.push(JSON.parse(init.body as string));
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({
        relation_tuples: [{
          namespace: 'Tenant', object: T, relation: 'editors',
          subject_set: { namespace: 'Author', object: 'a1', relation: '' },
        }],
        next_page_token: '',
      }), { status: 200 });
    }) as unknown as typeof fetch;
    const dir = new KetoAccessDirectory(
      new RealKetoClient({ readUrl: 'http://r', writeUrl: 'http://w', fetch: fetchFake }),
    );

    await dir.setMemberRole(T, 'a1', 'editor');

    expect(bodies).toHaveLength(1);
    expect(bodies[0].map(d => [d.action, d.relation_tuple.relation])).toEqual([['insert', 'editors']]);
  });
});
