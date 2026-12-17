import type { TenantId } from '@core/shared';
import type { Article } from '../domain/article';
import type { ArticleRepository } from '../application/ports';

export interface FakeArticleRow {
  article: Article;
  deletedAt: Date | null;
  deletedByPlatformAdminId: string | null;
}

/**
 * In-memory ArticleRepository for application tests. Models what the use cases
 * depend on: tenant scoping on every call and soft-deleted rows being invisible.
 * The read-model methods are not used by any use case under test and throw.
 * Not exported from the lib index — test code imports it by path.
 */
export class FakeArticleRepository implements ArticleRepository {
  readonly rows = new Map<string, FakeArticleRow>();

  seed(article: Article, deleted?: { at: Date; by: string }): void {
    this.rows.set(article.id, {
      article,
      deletedAt: deleted?.at ?? null,
      deletedByPlatformAdminId: deleted?.by ?? null,
    });
  }

  private live(tenantId: TenantId, articleId: string): FakeArticleRow | undefined {
    const row = this.rows.get(articleId);
    if (!row || row.article.tenantId !== tenantId || row.deletedAt) return undefined;
    return row;
  }

  async findById(tenantId: TenantId, articleId: string): Promise<Article | null> {
    return this.live(tenantId, articleId)?.article ?? null;
  }

  async create(_tenantId: TenantId, article: Article): Promise<void> {
    this.seed(article);
  }

  async update(tenantId: TenantId, article: Article): Promise<void> {
    const row = this.live(tenantId, article.id);
    if (row) row.article = article;
  }

  async delete(tenantId: TenantId, articleId: string): Promise<void> {
    if (this.live(tenantId, articleId)) this.rows.delete(articleId);
  }

  async slugExists(tenantId: TenantId, slug: string, exceptId?: string): Promise<boolean> {
    return [...this.rows.values()].some(
      (r) =>
        r.article.tenantId === tenantId &&
        !r.deletedAt &&
        r.article.slug === slug &&
        r.article.id !== exceptId,
    );
  }

  // Read models no use case under test depends on.
  listPublished = unused;
  findPublishedBySlug = unused;
  getStats = unused;
  listRecent = unused;
  listForAdmin = unused;
  findDetailById = unused;
  publishedBetween = unused;
  findPublishedBySlugs = unused;
  pipeline = unused;
}

function unused(): never {
  throw new Error('FakeArticleRepository: method not modelled');
}
