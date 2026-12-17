import { asTenantId, type TenantId } from '@core/shared';
import type { AccessDirectory } from '@core/author';
import { TenantNotFoundError } from '../domain/errors';
import { normalizeDomain, validateName, validateNicheLabel } from '../domain/tenant-fields';
import type { TenantRepository } from './ports';
import type { SiteClientRegistry } from './site-client-ports';

export interface CreateTenantDeps {
  tenants: TenantRepository;
  clients: SiteClientRegistry;
  access: AccessDirectory;
  newId: () => string;
}

/**
 * Creates a site: row, Hydra client, Keto parent tuple.
 *
 * NOT idempotent, and not transactional across three systems. Recovery:
 * - clients.create fails: the tenant row exists with no client. Rethrown and
 *   left in place; `regenerateSiteCredentials` creates the client.
 * - attachTenant fails: the client exists but the site is unmanageable until
 *   the Keto tuple is written. `regenerateSiteCredentials` does NOT fix this,
 *   and re-running createTenant makes a different site. Recovery is
 *   `AccessDirectory.attachTenant(tenantId)` for that id (idempotent).
 * The secret is returned only on success and is never logged.
 */
export async function createTenant(
  deps: CreateTenantDeps,
  input: { name: string; domain: string; nicheLabel: string },
): Promise<{ tenantId: TenantId; clientId: string; clientSecret: string }> {
  const name = validateName(input.name);
  const domain = normalizeDomain(input.domain);
  const nicheLabel = validateNicheLabel(input.nicheLabel);

  const tenantId = asTenantId(deps.newId());
  const clientId = `site-${tenantId}`;

  await deps.tenants.create({ id: tenantId, name, domain, nicheLabel });
  const { clientSecret } = await deps.clients.create(clientId, name);
  await deps.tenants.setHydraClientId(tenantId, clientId);
  await deps.access.attachTenant(tenantId);

  return { tenantId, clientId, clientSecret };
}

/** The platform operator's edit: may change the domain. */
export async function updateTenant(
  deps: { tenants: TenantRepository },
  tenantId: TenantId,
  changes: { name?: string; domain?: string; nicheLabel?: string },
): Promise<void> {
  await deps.tenants.update(tenantId, {
    ...(changes.name !== undefined && { name: validateName(changes.name) }),
    ...(changes.domain !== undefined && { domain: normalizeDomain(changes.domain) }),
    ...(changes.nicheLabel !== undefined && { nicheLabel: validateNicheLabel(changes.nicheLabel) }),
  });
}

/**
 * The SITE ADMIN's edit. The type has no domain field, and the object passed on
 * is rebuilt from the two allowed keys, so a domain cannot get through even
 * from an untyped caller.
 */
export async function updateSiteSettings(
  deps: { tenants: TenantRepository },
  tenantId: TenantId,
  changes: { name?: string; nicheLabel?: string },
): Promise<void> {
  await deps.tenants.update(tenantId, {
    ...(changes.name !== undefined && { name: validateName(changes.name) }),
    ...(changes.nicheLabel !== undefined && { nicheLabel: validateNicheLabel(changes.nicheLabel) }),
  });
}

/**
 * New secret for the site's Hydra client; the old one stops working at once
 * (tokens already cached by Oathkeeper/Kong die within 60 s). A site with no
 * client yet (createTenant failed midway) gets one created here.
 */
export async function regenerateSiteCredentials(
  deps: { tenants: TenantRepository; clients: SiteClientRegistry },
  tenantId: TenantId,
): Promise<{ clientId: string; clientSecret: string }> {
  const tenant = await deps.tenants.findById(tenantId);
  if (!tenant) throw new TenantNotFoundError(tenantId);

  if (tenant.hydraClientId === null) {
    const clientId = `site-${tenant.id}`;
    const { clientSecret } = await deps.clients.create(clientId, tenant.name);
    await deps.tenants.setHydraClientId(tenant.id, clientId);
    return { clientId, clientSecret };
  }

  const { clientSecret } = await deps.clients.rotateSecret(tenant.hydraClientId, tenant.name);
  return { clientId: tenant.hydraClientId, clientSecret };
}
