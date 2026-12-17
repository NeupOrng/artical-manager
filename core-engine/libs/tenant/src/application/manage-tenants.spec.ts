import { describe, it, expect } from 'vitest';
import { asTenantId } from '@core/shared';
import type { AccessDirectory } from '@core/author';
import { FakeSiteClientRegistry, FakeTenantRepository } from '../testing/fakes';
import { TenantNotFoundError } from '../domain/errors';
import {
  createTenant,
  regenerateSiteCredentials,
  updateSiteSettings,
  updateTenant,
} from './manage-tenants';

const id = asTenantId('11111111-1111-1111-1111-111111111111');

function setup(opts: { failAttach?: boolean } = {}) {
  const tenants = new FakeTenantRepository();
  const clients = new FakeSiteClientRegistry();
  const attached: string[] = [];
  const access = {
    attachTenant: async (t: string) => {
      if (opts.failAttach) throw new Error('keto down');
      attached.push(t);
    },
  } as unknown as AccessDirectory;
  return { tenants, clients, access, attached, newId: () => id as string };
}

const input = { name: ' Tech ', domain: 'https://Tech.Example.com/', nicheLabel: 'Technology' };

describe('createTenant', () => {
  it('creates row, client, link and Keto tuple in order', async () => {
    const d = setup();
    const out = await createTenant(d, input);

    expect(out).toEqual({ tenantId: id, clientId: `site-${id}`, clientSecret: 'secret-1' });
    expect(d.clients.calls).toEqual([{ method: 'create', clientId: `site-${id}`, siteName: 'Tech' }]);
    expect(d.tenants.rows).toEqual([{
      id,
      name: 'Tech',
      domain: 'tech.example.com',
      nicheLabel: 'Technology',
      umamiWebsiteId: null,
      hydraClientId: `site-${id}`,
    }]);
    expect(d.attached).toEqual([id]);
  });

  it('propagates a client failure, leaves the row and does not attach', async () => {
    const d = setup();
    d.clients.failOn('create');

    await expect(createTenant(d, input)).rejects.toThrow('fake create failed');
    expect(d.attached).toEqual([]);
    expect(d.tenants.rows).toHaveLength(1);
    expect(d.tenants.rows[0]!.hydraClientId).toBeNull();
  });

  it('propagates an attach failure', async () => {
    const d = setup({ failAttach: true });
    await expect(createTenant(d, input)).rejects.toThrow('keto down');
  });
});

describe('updates', () => {
  const row = { id, name: 'A', domain: 'a.example.com', nicheLabel: 'N', umamiWebsiteId: null, hydraClientId: null };

  it('updateTenant normalizes the domain', async () => {
    const tenants = new FakeTenantRepository([row]);
    await updateTenant({ tenants }, id, { domain: 'HTTP://B.example.com/x' });
    expect(tenants.updates).toEqual([{ tenantId: id, changes: { domain: 'b.example.com' } }]);
  });

  it('updateSiteSettings never passes a domain, even from an untyped caller', async () => {
    const tenants = new FakeTenantRepository([row]);
    await updateSiteSettings({ tenants }, id, { name: ' New ', domain: 'evil.example.com' } as never);
    expect(tenants.updates).toEqual([{ tenantId: id, changes: { name: 'New' } }]);
    expect(tenants.rows[0]!.domain).toBe('a.example.com');
  });
});

describe('regenerateSiteCredentials', () => {
  const base = { id, name: 'A', domain: 'a.example.com', nicheLabel: 'N', umamiWebsiteId: null };

  it('creates the client when the site has none', async () => {
    const tenants = new FakeTenantRepository([{ ...base, hydraClientId: null }]);
    const clients = new FakeSiteClientRegistry();
    const out = await regenerateSiteCredentials({ tenants, clients }, id);

    expect(out).toEqual({ clientId: `site-${id}`, clientSecret: 'secret-1' });
    expect(clients.calls).toEqual([{ method: 'create', clientId: `site-${id}`, siteName: 'A' }]);
    expect(tenants.rows[0]!.hydraClientId).toBe(`site-${id}`);
  });

  it('rotates when a client exists', async () => {
    const tenants = new FakeTenantRepository([{ ...base, hydraClientId: 'site-technology' }]);
    const clients = new FakeSiteClientRegistry();
    const out = await regenerateSiteCredentials({ tenants, clients }, id);

    expect(out).toEqual({ clientId: 'site-technology', clientSecret: 'secret-1' });
    expect(clients.calls).toEqual([{ method: 'rotateSecret', clientId: 'site-technology', siteName: 'A' }]);
  });

  it('throws TenantNotFoundError for an unknown site', async () => {
    const clients = new FakeSiteClientRegistry();
    await expect(
      regenerateSiteCredentials({ tenants: new FakeTenantRepository(), clients }, id),
    ).rejects.toBeInstanceOf(TenantNotFoundError);
    expect(clients.calls).toEqual([]);
  });
});
