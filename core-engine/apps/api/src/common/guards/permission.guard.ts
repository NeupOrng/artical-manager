import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  PERMISSION_CHECKER,
  type AnyPermission,
  type Permission,
  type PermissionChecker,
  type PlatformPermission,
} from '@core/author';
import { asTenantId } from '@core/shared';
import {
  PERMISSION_KEY,
  PLATFORM_PERMISSION_KEY,
  SITE_PERMISSION_KEY,
  type SitePermissionMeta,
} from '../decorators/permissions.decorator';
import type { AuthenticatedRequest } from './principal.guard';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Enforces the three permission decorators by asking Keto through the
 * PermissionChecker port. Runs after PrincipalGuard, which resolves the
 * principal per request, so a role change or deactivation takes effect on the
 * very next call (root CLAUDE.md §5).
 *
 * FAILS CLOSED. A Keto outage surfaces as AccessServiceUnavailableError → 503
 * (access-exception.filter.ts), never as an allow.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(PERMISSION_CHECKER) private readonly permissions: PermissionChecker,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const tenantPermission = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION_KEY, targets);
    const platformPermission
      = this.reflector.getAllAndOverride<PlatformPermission | undefined>(PLATFORM_PERMISSION_KEY, targets);
    const site = this.reflector.getAllAndOverride<SitePermissionMeta | undefined>(SITE_PERMISSION_KEY, targets);

    // No annotation: open to any resolved principal (e.g. /me, the dashboard).
    if (!tenantPermission && !platformPermission && !site) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const principal = req.principal;
    if (!principal) {
      throw new InternalServerErrorException('PermissionGuard ran before PrincipalGuard.');
    }

    // A class-level platform permission AND a method-level site permission may
    // both apply (the operator surface): every one present must pass.
    if (platformPermission) {
      if (principal.kind !== 'platform-admin') {
        throw new ForbiddenException('Platform administrator access required.');
      }
      await this.require(
        { kind: 'platform-admin', platformAdminId: principal.platformAdminId },
        platformPermission,
        { kind: 'platform' },
      );
    }

    if (site) {
      if (principal.kind !== 'platform-admin') {
        throw new ForbiddenException('Platform administrator access required.');
      }
      const raw = req.params[site.param];
      // A malformed id is a 404 from the handler's lookup in spirit; refusing
      // it here keeps a non-UUID from ever reaching Keto as an object id.
      if (typeof raw !== 'string' || !UUID.test(raw)) {
        throw new ForbiddenException('Unknown site.');
      }
      await this.require(
        { kind: 'platform-admin', platformAdminId: principal.platformAdminId },
        site.permission,
        { kind: 'tenant', tenantId: asTenantId(raw) },
      );
    }

    if (tenantPermission) {
      if (principal.kind !== 'author') {
        throw new ForbiddenException(
          'This endpoint operates on tenant data and requires a tenant author.',
        );
      }
      await this.require(
        { kind: 'author', authorId: principal.authorId, tenantId: principal.tenantId },
        tenantPermission,
        { kind: 'tenant', tenantId: principal.tenantId },
      );
    }

    return true;
  }

  private async require(
    subject: Parameters<PermissionChecker['can']>[0],
    permission: AnyPermission,
    resource: Parameters<PermissionChecker['can']>[2],
  ): Promise<void> {
    if (await this.permissions.can(subject, permission, resource)) return;
    // Names the permission, not the role that would grant it: the client is
    // told what it may not do; the role model stays Keto's business.
    throw new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'You do not have permission to do that.',
      details: { permission },
    });
  }
}
