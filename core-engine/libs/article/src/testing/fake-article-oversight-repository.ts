import type { TenantId } from '@core/shared';
import type {
  ArticleOversightRepository,
  OversightArticleDetail,
  OversightArticleItem,
  OversightListOptions,
  SoftDeleteResult,
} from '../application/oversight-ports';
import type { FakeArticleRepository } from './fake-article-repository';

/**
 * In-memory oversight repository sharing its rows with a FakeArticleRepository,
 * so a soft delete done here is invisible there — the property the real pair
 * has. Not exported from the lib index.
 */
export class FakeArticleOversightRepository implements ArticleOversightRepository {
  constructor(private readonly store: FakeArticleRepository) {}

  async listForOversight(
    tenantId: TenantId,
    options: OversightListOptions,
  ): Promise<{ items: OversightArticleItem[]; total: number }> {
    const term = options.search?.trim().toLowerCase();
    const matched = [...this.store.rows.values()]
      .filter((r) => r.article.tenantId === tenantId)
      .filter((r) => {
        if (options.status === 'deleted') return r.deletedAt !== null;
        if (options.status) return !r.deletedAt && r.article.status === options.status;
        return true;
      })
      .filter((r) => !term || r.article.title.toLowerCase().includes(term));

    const items = matched
      .slice(options.offset, options.offset + options.limit)
      .map(({ article, deletedAt }) => ({
        id: article.id,
        title: article.title,
        slug: article.slug,
        status: article.status,
        authorId: article.authorId,
        authorName: '',
        authorUsername: null,
        categoryName: null,
        publishedAt: article.publishedAt,
        updatedAt: new Date(0),
        deletedAt,
      }));
    return { items, total: matched.length };
  }

  async findForOversight(
    tenantId: TenantId,
    articleId: string,
  ): Promise<OversightArticleDetail | null> {
    const row = this.store.rows.get(articleId);
    if (!row || row.article.tenantId !== tenantId) return null;
    const p = row.article.toProps();
    return {
      id: p.id,
      title: p.title,
      slug: p.slug,
      status: p.status,
      excerpt: p.excerpt,
      coverImage: p.coverImage,
      content: p.content,
      publishedAt: p.publishedAt,
      updatedAt: new Date(0),
      authorId: p.authorId,
      authorName: '',
      categoryId: p.categoryId,
      categoryName: null,
      deletedAt: row.deletedAt,
      deletedByPlatformAdminId: row.deletedByPlatformAdminId,
    };
  }

  async softDelete(
    tenantId: TenantId,
    articleId: string,
    platformAdminId: string,
    at: Date,
  ): Promise<SoftDeleteResult> {
    const row = this.store.rows.get(articleId);
    if (!row || row.article.tenantId !== tenantId) return 'not_found';
    if (row.deletedAt) return 'already_deleted';
    row.article.forceDraft();
    row.deletedAt = at;
    row.deletedByPlatformAdminId = platformAdminId;
    return 'deleted';
  }
}
