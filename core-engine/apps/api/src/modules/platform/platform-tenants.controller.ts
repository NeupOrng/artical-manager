import {
  BadRequestException,
  Body,
  Controller,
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
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  ACCESS_DIRECTORY,
  AUTHOR_REPOSITORY,
  IDENTITY_PROVIDER,
  AuthorNotFoundError,
  appointSiteAdmin,
  inviteAuthor,
  type AccessDirectory,
  type AuthorRepository,
  type IdentityProvider,
} from '@core/author';
import {
  SITE_CLIENT_REGISTRY,
  TENANT_REPOSITORY,
  TenantNotFoundError,
  createTenant,
  regenerateSiteCredentials,
  updateTenant,
  type SiteClientRegistry,
  type TenantRepository,
  type TenantWithStats,
} from '@core/tenant';
import { asTenantId, newId, type TenantId } from '@core/shared';
import { PrincipalGuard } from '../../common/guards/principal.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import {
  RequirePlatformPermission,
  RequireSitePermission,
} from '../../common/decorators/permissions.decorator';
import {
  AppointAdminDto,
  AppointedAdminDto,
  CreateTenantDto,
  CreatedTenantDto,
  SiteCredentialsDto,
  TenantAdminDto,
  TenantAdminSummaryDto,
  TenantAdminListDto,
  UpdateTenantDto,
} from './dto/platform-tenant.dto';

/**
 * Creating and running sites: the operator's surface. Every route names its own
 * permission — there is no class-level default, so a handler added without one
 * is visibly unprotected in review rather than inheriting something broader.
 *
 * The site is named in the PATH (`:tenantId`); the permission guard reads the
 * same param to ask Keto about that site. It is never taken from a body.
 */
@ApiTags('platform/tenants')
@Controller('admin/v1/platform/tenants')
@UseGuards(PrincipalGuard, PermissionGuard)
export class PlatformTenantsController {
  constructor(
    @Inject(TENANT_REPOSITORY) private readonly tenants: TenantRepository,
    @Inject(AUTHOR_REPOSITORY) private readonly authors: AuthorRepository,
    @Inject(IDENTITY_PROVIDER) private readonly identities: IdentityProvider,
    @Inject(ACCESS_DIRECTORY) private readonly access: AccessDirectory,
    @Inject(SITE_CLIENT_REGISTRY) private readonly clients: SiteClientRegistry,
  ) {}

  @Get()
  @RequirePlatformPermission('platform.operate')
  @ApiOperation({
    summary: 'Every site, with its admin and credentials status',
    description:
      'Deliberately unscoped — the one read that is legitimate because the caller '
      + 'has no tenant of their own and selecting one is the point. Counts only, '
      + 'never content.',
  })
  @ApiOkResponse({ type: TenantAdminListDto })
  @ApiForbiddenResponse({ description: 'Requires platform.operate.' })
  async list(): Promise<TenantAdminListDto> {
    const rows = await this.tenants.listAllWithStats();
    return { data: await Promise.all(rows.map(row => this.toDto(row))) };
  }

  @Post()
  @RequirePlatformPermission('platform.operate')
  @ApiOperation({
    summary: 'Create a site',
    description:
      'Creates the site, its API credentials and its access entry. The client '
      + 'secret in the response is SHOWN ONCE — it is never stored and cannot be '
      + 'read back, only regenerated.',
  })
  @ApiCreatedResponse({ type: CreatedTenantDto })
  @ApiBadRequestResponse({ description: 'A field is empty, too long, or the domain is not a bare hostname.' })
  @ApiConflictResponse({ description: 'That domain already belongs to another site.' })
  @ApiForbiddenResponse({ description: 'Requires platform.operate.' })
  @ApiServiceUnavailableResponse({ description: 'Credentials or access service did not respond.' })
  async create(@Body() dto: CreateTenantDto): Promise<CreatedTenantDto> {
    const { tenantId, clientId, clientSecret } = await createTenant(
      {
        tenants: this.tenants,
        clients: this.clients,
        access: this.access,
        newId: () => newId<string>(),
      },
      dto,
    );

    return {
      tenant: await this.load(tenantId),
      credentials: { clientId, clientSecret },
    };
  }

  @Patch(':tenantId')
  @RequireSitePermission('site.edit_domain')
  @ApiOperation({
    summary: 'Edit a site: name, niche label, domain',
    description: 'Omitted fields are untouched. Changing the domain affects where the site is served.',
  })
  @ApiOkResponse({ type: TenantAdminDto })
  @ApiNotFoundResponse({ description: 'No such site.' })
  @ApiConflictResponse({ description: 'That domain already belongs to another site.' })
  @ApiForbiddenResponse({ description: 'Requires site.edit_domain.' })
  async update(
    @Param('tenantId', ParseUUIDPipe) tenantIdParam: string,
    @Body() dto: UpdateTenantDto,
  ): Promise<TenantAdminDto> {
    const tenantId = asTenantId(tenantIdParam);
    await updateTenant({ tenants: this.tenants }, tenantId, dto);
    return this.load(tenantId);
  }

  @Post(':tenantId/credentials/regenerate')
  @RequireSitePermission('site.manage_credentials')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Issue a new API secret for a site',
    description:
      'The old secret stops working immediately; redeploy the site with the new '
      + 'one. The secret is SHOWN ONCE. A site with no credentials yet gets them '
      + 'created.',
  })
  @ApiOkResponse({ type: SiteCredentialsDto })
  @ApiNotFoundResponse({ description: 'No such site.' })
  @ApiForbiddenResponse({ description: 'Requires site.manage_credentials.' })
  @ApiServiceUnavailableResponse({ description: 'The credentials service did not respond. Retry.' })
  async regenerate(
    @Param('tenantId', ParseUUIDPipe) tenantIdParam: string,
  ): Promise<SiteCredentialsDto> {
    return regenerateSiteCredentials(
      { tenants: this.tenants, clients: this.clients },
      asTenantId(tenantIdParam),
    );
  }

  @Post(':tenantId/admin')
  @RequireSitePermission('site.appoint_admin')
  @ApiOperation({
    summary: 'Appoint a site\'s admin',
    description:
      'Send exactly one of `authorId` (promote an existing author of this site) '
      + 'or `invite` (create a new person as admin; the response carries their '
      + 'one-time sign-up link). The previous admin becomes an editor.',
  })
  @ApiCreatedResponse({ type: AppointedAdminDto })
  @ApiBadRequestResponse({ description: 'Both or neither of authorId and invite were sent.' })
  @ApiNotFoundResponse({ description: 'No such site, or no such author on it.' })
  @ApiConflictResponse({ description: 'Username taken, email in use, or the author is deactivated.' })
  @ApiForbiddenResponse({ description: 'Requires site.appoint_admin.' })
  @ApiServiceUnavailableResponse({ description: 'The identity or access service did not respond. Retry.' })
  async appointAdmin(
    @Param('tenantId', ParseUUIDPipe) tenantIdParam: string,
    @Body() dto: AppointAdminDto,
  ): Promise<AppointedAdminDto> {
    // Defence in depth: the DTO validator already refuses both-or-neither.
    if ((dto.authorId === undefined) === (dto.invite === undefined)) {
      throw new BadRequestException('Send exactly one of authorId or invite.');
    }

    const tenantId = asTenantId(tenantIdParam);
    if (!await this.tenants.findById(tenantId)) throw new TenantNotFoundError(tenantId);
    const deps = { authors: this.authors, identities: this.identities, access: this.access };

    if (dto.authorId !== undefined) {
      const { previousAdminId } = await appointSiteAdmin(deps, { tenantId, authorId: dto.authorId });
      return { admin: await this.requireSummary(tenantId, dto.authorId), previousAdminId };
    }

    // inviteAuthor appoints but does not report who was replaced.
    const previousAdminId = await this.access.adminOf(tenantId);
    const { authorId, invite } = await inviteAuthor(deps, {
      tenantId,
      username: dto.invite!.username,
      name: dto.invite!.name,
      email: dto.invite!.email,
      role: 'admin',
      grantedBy: 'platform',
    });
    return {
      admin: await this.requireSummary(tenantId, authorId),
      previousAdminId,
      invite: { link: invite.link, expiresAt: invite.expiresAt.toISOString() },
    };
  }

  private async load(tenantId: TenantId): Promise<TenantAdminDto> {
    const rows = await this.tenants.listAllWithStats();
    const row = rows.find(t => t.id === tenantId);
    if (!row) throw new TenantNotFoundError(tenantId);
    return this.toDto(row);
  }

  private async toDto(t: TenantWithStats): Promise<TenantAdminDto> {
    const adminId = await this.access.adminOf(t.id);
    return {
      id: t.id,
      name: t.name,
      domain: t.domain,
      nicheLabel: t.nicheLabel,
      hydraClientId: t.hydraClientId,
      admin: adminId ? await this.summaryOf(t.id, adminId) : null,
      authorCount: t.authorCount,
      publishedCount: t.publishedCount,
      draftCount: t.draftCount,
    };
  }

  /** Null when Keto names an admin whose row is gone — shown as "no admin", not a failed list. */
  private async summaryOf(tenantId: TenantId, authorId: string): Promise<TenantAdminSummaryDto | null> {
    const author = await this.authors.findById(tenantId, authorId);
    return author ? { authorId, username: author.username, name: author.name } : null;
  }

  private async requireSummary(tenantId: TenantId, authorId: string): Promise<TenantAdminSummaryDto> {
    const summary = await this.summaryOf(tenantId, authorId);
    if (!summary) throw new AuthorNotFoundError(authorId);
    return summary;
  }
}
