import type { TenantId } from '@core/shared';
import type { Tenant } from '../domain/tenant';
import { DomainTakenError, TenantNotFoundError } from '../domain/errors';
import type { TenantRepository, TenantWithStats } from '../application/ports';
import type { SiteClientRegistry } from '../application/site-client-ports';

/** In-memory ports for application tests. Not exported from the lib index. */
export class FakeTenantRepository implements TenantRepository {
  constructor(public rows: Tenant[] = []) {}

  async findById(tenantId: TenantId): Promise<Tenant | null> {
    return this.rows.find(t => t.id === tenantId) ?? null;
  }

  async findByClientId(clientId: string): Promise<Tenant | null> {
    return this.rows.find(t => t.hydraClientId === clientId) ?? null;
  }

  async listAllWithStats(): Promise<TenantWithStats[]> {
    return this.rows.map(t => ({
      id: t.id,
      name: t.name,
      domain: t.domain,
      nicheLabel: t.nicheLabel,
      authorCount: 0,
      publishedCount: 0,
      draftCount: 0,
      umamiWebsiteId: t.umamiWebsiteId,
      hydraClientId: t.hydraClientId,
    }));
  }

  async create(tenant: { id: TenantId; name: string; domain: string; nicheLabel: string }): Promise<void> {
    if (this.rows.some(t => t.domain === tenant.domain)) throw new DomainTakenError(tenant.domain);
    this.rows.push({ ...tenant, umamiWebsiteId: null, hydraClientId: null });
  }

  /** Every call, in order, so tests can assert exactly which keys were passed. */
  updates: { tenantId: TenantId; changes: Record<string, unknown> }[] = [];

  async update(
    tenantId: TenantId,
    changes: { name?: string; domain?: string; nicheLabel?: string },
  ): Promise<void> {
    this.updates.push({ tenantId, changes });
    const i = this.rows.findIndex(t => t.id === tenantId);
    if (i < 0) throw new TenantNotFoundError(tenantId);
    if (changes.domain && this.rows.some(t => t.id !== tenantId && t.domain === changes.domain)) {
      throw new DomainTakenError(changes.domain);
    }
    this.rows[i] = { ...this.rows[i]!, ...changes };
  }

  async setHydraClientId(tenantId: TenantId, clientId: string | null): Promise<void> {
    const i = this.rows.findIndex(t => t.id === tenantId);
    if (i < 0) throw new TenantNotFoundError(tenantId);
    this.rows[i] = { ...this.rows[i]!, hydraClientId: clientId };
  }
}

type RegistryMethod = 'create' | 'rotateSecret' | 'delete';

export class FakeSiteClientRegistry implements SiteClientRegistry {
  calls: { method: RegistryMethod; clientId: string; siteName?: string }[] = [];
  private failing = new Set<RegistryMethod>();

  failOn(method: RegistryMethod): this {
    this.failing.add(method);
    return this;
  }

  async create(clientId: string, siteName: string): Promise<{ clientSecret: string }> {
    return this.record('create', clientId, siteName);
  }

  async rotateSecret(clientId: string, siteName: string): Promise<{ clientSecret: string }> {
    return this.record('rotateSecret', clientId, siteName);
  }

  async delete(clientId: string): Promise<void> {
    await this.record('delete', clientId);
  }

  private async record(method: RegistryMethod, clientId: string, siteName?: string) {
    this.calls.push({ method, clientId, siteName });
    if (this.failing.has(method)) throw new Error(`fake ${method} failed`);
    return { clientSecret: `secret-${this.calls.length}` };
  }
}
