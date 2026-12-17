import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { asTenantId } from '@core/shared';
import {
  ACCESS_DIRECTORY,
  AUTHOR_REPOSITORY,
  type AccessDirectory,
  type AuthorRepository,
} from '@core/author';
import {
  PLATFORM_ADMIN_REPOSITORY,
  type PlatformAdminRepository,
} from '@core/platform-admin';
import type { Principal } from '../principal';

/**
 * The single header this API trusts. Oathkeeper sets it after validating the
 * Kratos session; Kong strips any client-supplied copy before Oathkeeper runs.
 *
 * That stripping is what makes this trustworthy — NOT the fact that the request
 * arrived on an internal network, because there isn't one. The frontends are on
 * a managed host and reach this API over the public internet.
 * See docs/auth-request-flow.md.
 */
const IDENTITY_HEADER = 'x-kratos-identity-id';

/** How stale `last_seen_at` may get before a request refreshes it. */
const LAST_SEEN_THROTTLE_MS = 60 * 60 * 1000;

@Injectable()
export class PrincipalGuard implements CanActivate {
  private readonly logger = new Logger(PrincipalGuard.name);

  constructor(
    @Inject(AUTHOR_REPOSITORY)
    private readonly authors: AuthorRepository,
    @Inject(PLATFORM_ADMIN_REPOSITORY)
    private readonly platformAdmins: PlatformAdminRepository,
    @Inject(ACCESS_DIRECTORY)
    private readonly access: AccessDirectory,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const identityId = req.headers[IDENTITY_HEADER];

    if (typeof identityId !== 'string' || identityId.length === 0) {
      // Unreachable in a correctly configured deployment: Oathkeeper rejects an
      // invalid session before this, and always sets the header on a valid one.
      //
      // Reaching here means the edge is misconfigured or something is talking to
      // the API directly, so it is logged at `error` — infrastructure/CLAUDE.md
      // lists this as an alarm that must page a human. Do not downgrade it to a
      // routine 401 just because the response code looks ordinary.
      this.logger.error(
        `Request to ${req.method} ${req.url} carried no identity header. `
        + 'The edge is misconfigured or is being bypassed.',
      );
      throw new UnauthorizedException('Missing identity.');
    }

    // Authors are resolved FIRST and platform admins only as a fallback. The two
    // tables cannot share an identity by construction (one person is either a
    // tenant author or a platform operator), but the database cannot express a
    // uniqueness constraint spanning two tables — so the order is what decides,
    // and it is fixed here rather than left to whichever query returns first.
    const author = await this.authors.findByKratosIdentityId(identityId);

    if (author) {
      // Deactivation takes effect on the very NEXT request, because the row is
      // read per request rather than trusted from a token claim (root CLAUDE.md
      // §5). Kratos also refuses their login and their sessions are revoked,
      // but this check is what makes the API refusal immediate — and it holds
      // even if one of those calls failed and was never retried.
      //
      // A DISTINCT code from "not provisioned": the backoffice can tell a
      // deactivated person what happened, rather than bouncing them to a login
      // page they are still able to pass.
      if (author.deactivatedAt) {
        throw new ForbiddenException({
          code: 'ACCOUNT_DEACTIVATED',
          message: 'This account has been deactivated.',
        });
      }

      // The role lives in Keto (decided 2026-12-17). An author with no role —
      // an invite whose role write failed — is refused rather than given a
      // default: guessing a role is guessing a permission. A distinct code so
      // the backoffice can say "ask your site admin", and their admin can fix it
      // by setting a role on the Authors page.
      const role = await this.access.roleOf(asTenantId(author.tenantId), author.id);
      if (!role) {
        throw new ForbiddenException({
          code: 'NO_ROLE',
          message: 'No role has been assigned to this account yet. Ask your site admin.',
        });
      }

      (req as AuthenticatedRequest).principal = {
        kind: 'author',
        authorId: author.id,
        // The ONLY legitimate source of tenant scope for this request.
        tenantId: asTenantId(author.tenantId),
        role,
        username: author.username,
        name: author.name,
      };

      // Not awaited, and throttled inside the UPDATE itself: this runs on every
      // authenticated request. It is what separates an invited author who has
      // never signed in from an active one, and gives the Authors page its
      // "last active" column — without a login hook or a second table.
      void this.authors
        .touchLastSeen(
          asTenantId(author.tenantId),
          author.id,
          new Date(Date.now() - LAST_SEEN_THROTTLE_MS),
        )
        .catch((error: unknown) => {
          this.logger.warn(
            `could not record last-seen for author ${author.id}: `
            + (error instanceof Error ? error.message : 'unknown error'),
          );
        });

      return true;
    }

    const platformAdmin
      = await this.platformAdmins.findByKratosIdentityId(identityId);

    if (platformAdmin) {
      // Deactivation takes effect on the very next request precisely because
      // this is resolved per request rather than read off a token claim.
      if (!platformAdmin.isActive) {
        throw new ForbiddenException('This account has been deactivated.');
      }

      // A row with no tier in Keto is not an operator yet. Refused, never
      // defaulted — the same reasoning as an author with no role.
      const tier = await this.access.platformTierOf(platformAdmin.id);
      if (!tier) {
        throw new ForbiddenException({
          code: 'NO_PLATFORM_TIER',
          message: 'This operator account has no platform access assigned.',
        });
      }

      (req as AuthenticatedRequest).principal = {
        kind: 'platform-admin',
        platformAdminId: platformAdmin.id,
        username: platformAdmin.username,
        name: platformAdmin.name,
        tier,
      };
      return true;
    }

    // A valid session with no matching row. 403, never auto-provisioned: the
    // identity exists but nobody assigned it to a tenant, and creating an Author
    // here would silently grant access to whichever tenant we guessed.
    // docs/auth-request-flow.md.
    this.logger.warn(
      `Identity ${identityId} authenticated but matches no author or platform admin.`,
    );
    throw new ForbiddenException('This identity is not provisioned.');
  }
}

/** Express request after the guard has run. */
export interface AuthenticatedRequest extends Request {
  principal?: Principal;
}
