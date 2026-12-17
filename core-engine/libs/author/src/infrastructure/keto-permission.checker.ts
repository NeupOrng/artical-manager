import { Inject, Injectable } from '@nestjs/common';
import { ketoPermit, type AnyPermission } from '../domain/permissions';
import type {
  PermissionChecker,
  PermissionResource,
  PermissionSubject,
} from '../application/permission-ports';
import { KETO_CLIENT, KetoClient, type SubjectRef } from './keto.client';

const PLATFORM_OBJECT = 'main';

/**
 * Answers permission questions from Keto — the authority for roles. A Keto
 * failure propagates as AccessServiceUnavailableError and is never turned into
 * `false`.
 *
 * Deliberately NOT where tenant isolation is enforced (RLS and repositories
 * are); the tenant comparison for authors is a cheap guard that also saves a
 * network call.
 */
@Injectable()
export class KetoPermissionChecker implements PermissionChecker {
  constructor(@Inject(KETO_CLIENT) private readonly keto: KetoClient) {}

  async can(
    subject: PermissionSubject,
    permission: AnyPermission,
    resource: PermissionResource,
  ): Promise<boolean> {
    const { namespace, permit } = ketoPermit(permission);

    if (subject.kind === 'author') {
      if (resource.kind !== 'tenant') return false;
      if (resource.tenantId !== subject.tenantId) return false;
      if (namespace !== 'Tenant') return false;
      return this.keto.check('Tenant', resource.tenantId, permit, {
        namespace: 'Author',
        object: subject.authorId,
      });
    }

    const ref: SubjectRef = { namespace: 'PlatformAdmin', object: subject.platformAdminId };

    if (resource.kind === 'platform') {
      if (namespace !== 'Platform') return false;
      return this.keto.check('Platform', PLATFORM_OBJECT, permit, ref);
    }

    if (namespace === 'Platform') {
      return this.keto.check('Platform', PLATFORM_OBJECT, permit, ref);
    }
    return this.keto.check('Tenant', resource.tenantId, permit, ref);
  }
}
