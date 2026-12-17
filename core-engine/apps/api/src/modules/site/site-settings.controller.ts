import { Body, Controller, Get, Inject, Patch, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  TENANT_REPOSITORY,
  TenantNotFoundError,
  updateSiteSettings,
  type TenantRepository,
} from '@core/tenant';
import { PrincipalGuard } from '../../common/guards/principal.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { CurrentAuthor } from '../../common/decorators/current-principal.decorator';
import type { AuthorPrincipal } from '../../common/principal';
import { SiteSettingsDto, UpdateSiteSettingsDto } from './dto/site-settings.dto';

/** A site admin's own site. The site comes from the SESSION, never the request. */
@ApiTags('site')
@Controller('admin/v1/site')
@UseGuards(PrincipalGuard, PermissionGuard)
export class SiteSettingsController {
  constructor(@Inject(TENANT_REPOSITORY) private readonly tenants: TenantRepository) {}

  @Get('settings')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'This site\'s settings' })
  @ApiOkResponse({ type: SiteSettingsDto })
  @ApiForbiddenResponse({ description: 'Requires settings.manage (the site admin).' })
  async get(@CurrentAuthor() actor: AuthorPrincipal): Promise<SiteSettingsDto> {
    return this.read(actor);
  }

  @Patch('settings')
  @RequirePermission('settings.manage')
  @ApiOperation({
    summary: 'Edit the site\'s name and niche label',
    description: 'The domain is not editable here; sending it is a 400.',
  })
  @ApiOkResponse({ type: SiteSettingsDto })
  @ApiBadRequestResponse({ description: 'Empty or too long, or an unknown field such as domain.' })
  @ApiForbiddenResponse({ description: 'Requires settings.manage (the site admin).' })
  async update(
    @CurrentAuthor() actor: AuthorPrincipal,
    @Body() dto: UpdateSiteSettingsDto,
  ): Promise<SiteSettingsDto> {
    await updateSiteSettings({ tenants: this.tenants }, actor.tenantId, dto);
    return this.read(actor);
  }

  private async read(actor: AuthorPrincipal): Promise<SiteSettingsDto> {
    const tenant = await this.tenants.findById(actor.tenantId);
    if (!tenant) throw new TenantNotFoundError(actor.tenantId);
    return { name: tenant.name, nicheLabel: tenant.nicheLabel, domain: tenant.domain };
  }
}
