import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  ARTICLE_OVERSIGHT_REPOSITORY,
  ARTICLE_REPOSITORY,
  ArticleNotFoundError,
  READERSHIP_ANALYTICS,
  analyticsWindow,
  buildDashboardAnalytics,
  forceArticleToDraft,
  softDeleteArticle,
  type ArticleOversightRepository,
  type ArticleRepository,
  type OversightArticleItem,
  type ReadershipAnalytics,
} from '@core/article';
import { TENANT_REPOSITORY, TenantNotFoundError, type TenantRepository } from '@core/tenant';
import { asTenantId, type TenantId } from '@core/shared';
import { PrincipalGuard } from '../../common/guards/principal.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RequireSitePermission } from '../../common/decorators/permissions.decorator';
import { CurrentPrincipal } from '../../common/decorators/current-principal.decorator';
import type { Principal } from '../../common/principal';
import { DashboardAnalyticsDto, DashboardAnalyticsQuery } from '../dashboard/dto/dashboard-analytics.dto';
import { toAnalyticsDto } from '../dashboard/dashboard.controller';
import {
  OversightArticleDetailDto,
  OversightArticleDto,
  OversightArticleListDto,
  OversightListQuery,
} from './dto/oversight.dto';

/**
 * A super admin's read access to any site's content, plus moderation. The
 * permissions are Keto's to grant — `site.oversee` and `site.moderate` exist
 * only for super admins in the model, so nothing here compares tiers.
 *
 * Every call names the site in the path and passes it to repositories that
 * require a tenantId; nothing here is unscoped.
 */
@ApiTags('platform/oversight')
@Controller('admin/v1/platform/tenants/:tenantId')
@UseGuards(PrincipalGuard, PermissionGuard)
export class PlatformOversightController {
  constructor(
    @Inject(ARTICLE_OVERSIGHT_REPOSITORY) private readonly oversight: ArticleOversightRepository,
    @Inject(ARTICLE_REPOSITORY) private readonly articles: ArticleRepository,
    @Inject(TENANT_REPOSITORY) private readonly tenants: TenantRepository,
    @Inject(READERSHIP_ANALYTICS) private readonly readership: ReadershipAnalytics,
  ) {}

  @Get('articles')
  @RequireSitePermission('site.oversee')
  @ApiOperation({
    summary: 'A site\'s articles, any status',
    description: 'Read-only. Soft-deleted articles are included unless filtered, flagged `deleted`.',
  })
  @ApiOkResponse({ type: OversightArticleListDto })
  @ApiNotFoundResponse({ description: 'No such site.' })
  @ApiForbiddenResponse({ description: 'Requires site.oversee.' })
  async list(
    @Param('tenantId', ParseUUIDPipe) tenantIdParam: string,
    @Query() query: OversightListQuery,
  ): Promise<OversightArticleListDto> {
    const tenantId = await this.requireTenant(tenantIdParam);
    const { items, total } = await this.oversight.listForOversight(tenantId, {
      status: query.status,
      search: query.search,
      limit: query.limit,
      offset: query.offset,
    });
    return { data: items.map(toItemDto), total };
  }

  @Get('articles/:articleId')
  @RequireSitePermission('site.oversee')
  @ApiOperation({ summary: 'One article in full, including its content and deletion state' })
  @ApiOkResponse({ type: OversightArticleDetailDto })
  @ApiNotFoundResponse({ description: 'No such site or article.' })
  @ApiForbiddenResponse({ description: 'Requires site.oversee.' })
  async detail(
    @Param('tenantId', ParseUUIDPipe) tenantIdParam: string,
    @Param('articleId', ParseUUIDPipe) articleId: string,
  ): Promise<OversightArticleDetailDto> {
    const tenantId = await this.requireTenant(tenantIdParam);
    const a = await this.oversight.findForOversight(tenantId, articleId);
    if (!a) throw new ArticleNotFoundError(articleId);
    return {
      id: a.id,
      title: a.title,
      slug: a.slug,
      status: a.status,
      excerpt: a.excerpt,
      coverImage: a.coverImage,
      publishedAt: a.publishedAt?.toISOString() ?? null,
      updatedAt: a.updatedAt.toISOString(),
      authorId: a.authorId,
      authorName: a.authorName,
      categoryId: a.categoryId,
      categoryName: a.categoryName,
      content: a.content,
      deletedAt: a.deletedAt?.toISOString() ?? null,
      deleted: a.deletedAt !== null,
      deletedByPlatformAdminId: a.deletedByPlatformAdminId,
    };
  }

  @Get('dashboard')
  @RequireSitePermission('site.oversee')
  @ApiOperation({
    summary: 'A site\'s analytics dashboard',
    description:
      'The same payload as GET /admin/v1/dashboard/analytics, computed for the '
      + 'named site over the whole site (no "mine" scoping).',
  })
  @ApiOkResponse({ type: DashboardAnalyticsDto })
  @ApiNotFoundResponse({ description: 'No such site.' })
  @ApiForbiddenResponse({ description: 'Requires site.oversee.' })
  async dashboard(
    @CurrentPrincipal() principal: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantIdParam: string,
    @Query() query: DashboardAnalyticsQuery,
  ): Promise<DashboardAnalyticsDto> {
    const tenantId = asTenantId(tenantIdParam);
    const tenant = await this.tenants.findById(tenantId);
    if (!tenant) throw new TenantNotFoundError(tenantId);

    const now = new Date();
    const result = await buildDashboardAnalytics(
      { articles: this.articles, readership: this.readership },
      {
        // role 'admin' = whole-site scope; the author id is only a viewer label.
        viewer: {
          tenantId,
          authorId: principal.kind === 'platform-admin' ? principal.platformAdminId : '',
          role: 'admin',
        },
        site: tenant.umamiWebsiteId
          ? { tenantId, websiteId: tenant.umamiWebsiteId, hostname: tenant.domain }
          : null,
        window: analyticsWindow(query.range, now, query.tz),
        now,
      },
    );
    return toAnalyticsDto(result);
  }

  @Post('articles/:articleId/force-draft')
  @RequireSitePermission('site.moderate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Pull a published article back to draft',
    description: 'Changes status only, never content. Idempotent on a draft.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No such site, or no such (undeleted) article.' })
  @ApiForbiddenResponse({ description: 'Requires site.moderate.' })
  async forceDraft(
    @Param('tenantId', ParseUUIDPipe) tenantIdParam: string,
    @Param('articleId', ParseUUIDPipe) articleId: string,
  ): Promise<void> {
    await forceArticleToDraft(
      { articles: this.articles },
      { tenantId: asTenantId(tenantIdParam), articleId },
    );
  }

  @Delete('articles/:articleId')
  @RequireSitePermission('site.moderate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Soft-delete an article',
    description: 'Forces it to draft in the same write, so a deleted article can never be public. Idempotent.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No such site or article.' })
  @ApiForbiddenResponse({ description: 'Requires site.moderate.' })
  async remove(
    @CurrentPrincipal() principal: Principal,
    @Param('tenantId', ParseUUIDPipe) tenantIdParam: string,
    @Param('articleId', ParseUUIDPipe) articleId: string,
  ): Promise<void> {
    if (principal.kind !== 'platform-admin') {
      // Unreachable: site.moderate refuses every non-operator first.
      throw new ArticleNotFoundError(articleId);
    }
    await softDeleteArticle(
      { oversight: this.oversight },
      {
        tenantId: asTenantId(tenantIdParam),
        articleId,
        platformAdminId: principal.platformAdminId,
        now: new Date(),
      },
    );
  }

  private async requireTenant(tenantIdParam: string): Promise<TenantId> {
    const tenantId = asTenantId(tenantIdParam);
    if (!await this.tenants.findById(tenantId)) throw new TenantNotFoundError(tenantId);
    return tenantId;
  }
}

function toItemDto(a: OversightArticleItem): OversightArticleDto {
  return {
    id: a.id,
    title: a.title,
    slug: a.slug,
    status: a.status,
    authorId: a.authorId,
    authorName: a.authorName,
    authorUsername: a.authorUsername,
    categoryName: a.categoryName,
    publishedAt: a.publishedAt?.toISOString() ?? null,
    updatedAt: a.updatedAt.toISOString(),
    deletedAt: a.deletedAt?.toISOString() ?? null,
    deleted: a.deletedAt !== null,
  };
}
