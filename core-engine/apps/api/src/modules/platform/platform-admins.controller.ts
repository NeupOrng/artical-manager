import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  ACCESS_DIRECTORY,
  IDENTITY_PROVIDER,
  type AccessDirectory,
  type IdentityProvider,
} from '@core/author';
import {
  PLATFORM_ADMIN_REPOSITORY,
  PlatformAdminNotFoundError,
  changePlatformTier,
  deactivatePlatformAdmin,
  invitePlatformAdmin,
  listPlatformAdmins,
  reactivatePlatformAdmin,
  reissuePlatformAdminInvite,
  type PlatformAdminManagementDeps,
  type PlatformAdminRepository,
  type PlatformAdminWithTier,
} from '@core/platform-admin';
import { newId } from '@core/shared';
import { PrincipalGuard } from '../../common/guards/principal.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RequirePlatformPermission } from '../../common/decorators/permissions.decorator';
import { CurrentPrincipal } from '../../common/decorators/current-principal.decorator';
import type { Principal } from '../../common/principal';
import {
  ChangePlatformTierDto,
  InvitePlatformAdminDto,
  InvitedPlatformAdminDto,
  PlatformAdminDto,
  PlatformAdminListDto,
} from './dto/platform-admin.dto';
import { AdminInviteLinkDto } from './dto/platform-tenant.dto';

/**
 * Managing the operators themselves — super admins only. The permission is on
 * every handler, none on the class, and there is no tier comparison here: Keto
 * is the whole enforcement.
 */
@ApiTags('platform/admins')
@Controller('admin/v1/platform/admins')
@UseGuards(PrincipalGuard, PermissionGuard)
export class PlatformAdminsController {
  private readonly deps: PlatformAdminManagementDeps;

  constructor(
    @Inject(PLATFORM_ADMIN_REPOSITORY) admins: PlatformAdminRepository,
    @Inject(IDENTITY_PROVIDER) identities: IdentityProvider,
    @Inject(ACCESS_DIRECTORY) access: AccessDirectory,
  ) {
    this.deps = { admins, identities, access, newId: () => newId<string>() };
  }

  @Get()
  @RequirePlatformPermission('platform.manage_platform_admins')
  @ApiOperation({ summary: 'Every platform admin, active or not' })
  @ApiOkResponse({ type: PlatformAdminListDto })
  @ApiForbiddenResponse({ description: 'Requires platform.manage_platform_admins.' })
  async list(): Promise<PlatformAdminListDto> {
    return { data: (await listPlatformAdmins(this.deps)).map(toDto) };
  }

  @Post()
  @RequirePlatformPermission('platform.manage_platform_admins')
  @ApiOperation({
    summary: 'Invite a platform admin',
    description:
      'Creates a login with NO password and returns a single-use link for '
      + 'setting one. Shown once.',
  })
  @ApiCreatedResponse({ type: InvitedPlatformAdminDto })
  @ApiConflictResponse({ description: 'Username taken, or that email already has an account.' })
  @ApiForbiddenResponse({ description: 'Requires platform.manage_platform_admins.' })
  @ApiServiceUnavailableResponse({ description: 'The identity or access service did not respond. Retry.' })
  async invite(@Body() dto: InvitePlatformAdminDto): Promise<InvitedPlatformAdminDto> {
    const { platformAdminId, invite } = await invitePlatformAdmin(this.deps, dto);
    return {
      admin: await this.detail(platformAdminId),
      invite: { link: invite.link, expiresAt: invite.expiresAt.toISOString() },
    };
  }

  @Patch(':platformAdminId')
  @RequirePlatformPermission('platform.manage_platform_admins')
  @ApiOperation({
    summary: 'Change an operator\'s tier',
    description: 'Not your own, and never the last active super admin.',
  })
  @ApiOkResponse({ type: PlatformAdminDto })
  @ApiNotFoundResponse({ description: 'No such platform admin.' })
  @ApiConflictResponse({ description: 'LAST_SUPER_ADMIN — would leave no active super admin.' })
  @ApiForbiddenResponse({ description: 'Requires platform.manage_platform_admins; or your own account (PLATFORM_ADMIN_SELF_MODIFICATION).' })
  async changeTier(
    @CurrentPrincipal() principal: Principal,
    @Param('platformAdminId', ParseUUIDPipe) platformAdminId: string,
    @Body() dto: ChangePlatformTierDto,
  ): Promise<PlatformAdminDto> {
    await changePlatformTier(this.deps, {
      actorId: actorId(principal),
      targetId: platformAdminId,
      tier: dto.tier,
    });
    return this.detail(platformAdminId);
  }

  @Post(':platformAdminId/deactivate')
  @RequirePlatformPermission('platform.manage_platform_admins')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Withdraw an operator\'s access',
    description: 'Refused on their next request; the login is disabled and sessions ended.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No such platform admin.' })
  @ApiConflictResponse({ description: 'LAST_SUPER_ADMIN — would leave no active super admin.' })
  @ApiForbiddenResponse({ description: 'Requires platform.manage_platform_admins; or your own account (PLATFORM_ADMIN_SELF_MODIFICATION).' })
  async deactivate(
    @CurrentPrincipal() principal: Principal,
    @Param('platformAdminId', ParseUUIDPipe) platformAdminId: string,
  ): Promise<void> {
    await deactivatePlatformAdmin(this.deps, {
      actorId: actorId(principal),
      targetId: platformAdminId,
    });
  }

  @Post(':platformAdminId/reactivate')
  @RequirePlatformPermission('platform.manage_platform_admins')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Restore access. They sign in again; sessions are not restored.' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No such platform admin.' })
  @ApiForbiddenResponse({ description: 'Requires platform.manage_platform_admins.' })
  async reactivate(
    @Param('platformAdminId', ParseUUIDPipe) platformAdminId: string,
  ): Promise<void> {
    await reactivatePlatformAdmin(this.deps, { targetId: platformAdminId });
  }

  @Post(':platformAdminId/invite-link')
  @RequirePlatformPermission('platform.manage_platform_admins')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'A fresh invite link for an operator who has not set a password' })
  @ApiOkResponse({ type: AdminInviteLinkDto })
  @ApiNotFoundResponse({ description: 'No such platform admin.' })
  @ApiForbiddenResponse({ description: 'Requires platform.manage_platform_admins.' })
  async reissue(
    @Param('platformAdminId', ParseUUIDPipe) platformAdminId: string,
  ): Promise<AdminInviteLinkDto> {
    const invite = await reissuePlatformAdminInvite(this.deps, { targetId: platformAdminId });
    return { link: invite.link, expiresAt: invite.expiresAt.toISOString() };
  }

  private async detail(id: string): Promise<PlatformAdminDto> {
    const row = (await listPlatformAdmins(this.deps)).find(a => a.id === id);
    if (!row) throw new PlatformAdminNotFoundError(id);
    return toDto(row);
  }
}

/**
 * The permission guard has already refused every non-operator, so the throw is
 * unreachable in practice; it narrows the union without a cast.
 */
function actorId(principal: Principal): string {
  if (principal.kind !== 'platform-admin') {
    throw new ForbiddenException('Platform administrator access required.');
  }
  return principal.platformAdminId;
}

function toDto(a: PlatformAdminWithTier): PlatformAdminDto {
  return {
    id: a.id,
    username: a.username,
    name: a.name,
    email: a.email,
    tier: a.tier,
    isActive: a.isActive,
    createdAt: a.createdAt.toISOString(),
  };
}
