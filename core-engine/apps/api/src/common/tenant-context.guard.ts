import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import type { Request } from 'express';
import type { TenantId } from '@core/shared';
import { TENANT_REPOSITORY, type TenantRepository } from '@core/tenant';

/**
 * Set by Oathkeeper on /public/v1 after Hydra verified the site's access token
 * (client-credentials grant): the token's subject, i.e. the site's OAuth2
 * client id. Resolved to a tenant through tenants.hydra_client_id — the tenant
 * id is never in the token (decided 2026-12-17; root CLAUDE.md §5).
 *
 * Kong MUST strip any client-supplied copy before Oathkeeper sets it. If a
 * caller can send this and have it survive, they can read any site.
 */
const CLIENT_ID_HEADER = 'x-oauth-client-id';

export interface TenantContext {
  tenantId: TenantId;
  name: string;
  domain: string;
  /** Umami website for this tenant, or null when analytics is not provisioned. */
  umamiWebsiteId: string | null;
}

@Injectable()
export class TenantContextGuard implements CanActivate {
  constructor(
    @Inject(TENANT_REPOSITORY) private readonly tenants: TenantRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const clientId = req.headers[CLIENT_ID_HEADER];

    if (typeof clientId !== 'string' || clientId.length === 0) {
      // Unreachable through the gateway — Oathkeeper rejects a missing or
      // invalid token before this. Reaching here means it was bypassed.
      throw new UnauthorizedException('Missing site credential.');
    }

    // A valid token whose client is not (or no longer) attached to a site,
    // e.g. a client left over from a site whose credentials were regenerated.
    const tenant = await this.tenants.findByClientId(clientId);
    if (!tenant) throw new UnauthorizedException('Unknown site client.');

    (req as Request & { tenant?: TenantContext }).tenant = {
      tenantId: tenant.id,
      name: tenant.name,
      domain: tenant.domain,
      umamiWebsiteId: tenant.umamiWebsiteId,
    };

    return true;
  }
}

export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): TenantContext => {
    const req = context.switchToHttp().getRequest<Request & { tenant?: TenantContext }>();
    if (!req.tenant) throw new UnauthorizedException('Tenant context not resolved.');
    return req.tenant;
  },
);
