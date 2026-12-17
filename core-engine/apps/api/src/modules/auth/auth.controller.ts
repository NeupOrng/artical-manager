import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse, ApiForbiddenResponse } from '@nestjs/swagger';
import {
  PERMISSION_CHECKER,
  PERMISSIONS,
  PLATFORM_PERMISSIONS,
  type PermissionChecker,
} from '@core/author';
import { TENANT_REPOSITORY, type TenantRepository } from '@core/tenant';
import { PrincipalGuard } from '../../common/guards/principal.guard';
import { CurrentPrincipal } from '../../common/decorators/current-principal.decorator';
import type { Principal } from '../../common/principal';
import { MeDto } from './dto/me.dto';

/**
 * The endpoint the backoffice calls immediately after a Kratos login to find out
 * who it is talking to.
 *
 * This is deliberately the ONLY thing in this module. There is no login handler,
 * no logout handler, no password reset — Kratos owns all of that, and the
 * backoffice talks to it directly through its own proxy. NestJS never sees a
 * credential. core-engine/CLAUDE.md, "What NOT to do": no auth in NestJS.
 *
 * What this DOES do is close the loop that Kratos cannot: a valid session proves
 * an identity exists, not that it is provisioned as an author of some tenant.
 * PrincipalGuard is what turns the former into the latter, and a 403 here is how
 * the backoffice learns the difference.
 */
@ApiTags('auth')
@Controller('admin/v1')
@UseGuards(PrincipalGuard)
export class AuthController {
  constructor(
    @Inject(TENANT_REPOSITORY) private readonly tenants: TenantRepository,
    @Inject(PERMISSION_CHECKER) private readonly permissions: PermissionChecker,
  ) {}

  @Get('me')
  @ApiOperation({
    summary: 'The current principal',
    description:
      'Resolves the edge-validated identity to a tenant author or a platform '
      + 'admin. The backoffice calls this after login to decide what to render.',
  })
  @ApiOkResponse({ type: MeDto })
  @ApiUnauthorizedResponse({
    description:
      'No identity header. In a correct deployment this is unreachable — it '
      + 'means the gateway is misconfigured or being bypassed.',
  })
  @ApiForbiddenResponse({
    description:
      'The identity is valid but is not provisioned as an author or platform '
      + 'admin, or the account is deactivated.',
  })
  async me(@CurrentPrincipal() principal: Principal): Promise<MeDto> {
    // Narrowed on `kind` rather than reading optional fields — the union makes
    // the tenant-less case impossible to forget. See common/principal.ts.
    if (principal.kind === 'platform-admin') {
      return {
        kind: 'platform-admin',
        id: principal.platformAdminId,
        username: principal.username,
        name: principal.name,
        tenantId: null,
        tenantName: null,
        role: null,
        // A platform admin holds no TENANT permissions — they have no tenant.
        permissions: [],
        tier: principal.tier,
        // Asked of Keto, one check each, in parallel — the same answers the
        // guards will give, so the UI can never offer what the API refuses.
        platformPermissions: await this.granted(PLATFORM_PERMISSIONS, p =>
          this.permissions.can(
            { kind: 'platform-admin', platformAdminId: principal.platformAdminId },
            p,
            { kind: 'platform' },
          )),
      };
    }

    const tenant = await this.tenants.findById(principal.tenantId);

    return {
      kind: 'author',
      id: principal.authorId,
      username: principal.username,
      name: principal.name,
      tenantId: principal.tenantId,
      // Null only if the tenant row vanished under a live author, which is a
      // broken FK rather than a normal state. The chrome renders without a site
      // name instead of 500ing on every page.
      tenantName: tenant?.name ?? null,
      role: principal.role,
      // What this author may do, asked of Keto. The backoffice hides controls
      // by permission rather than by comparing role names.
      permissions: await this.granted(PERMISSIONS, p =>
        this.permissions.can(
          { kind: 'author', authorId: principal.authorId, tenantId: principal.tenantId },
          p,
          { kind: 'tenant', tenantId: principal.tenantId },
        )),
      tier: null,
      platformPermissions: [],
    };
  }

  private async granted<P extends string>(
    all: readonly P[],
    can: (p: P) => Promise<boolean>,
  ): Promise<P[]> {
    const answers = await Promise.all(all.map(can));
    return all.filter((_, i) => answers[i]);
  }
}
