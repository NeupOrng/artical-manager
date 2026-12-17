import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  withTenant,
  articles,
  authors,
  categories,
} from '@core/database';
import type { TenantId } from '@core/shared';
import type {
  ArticleOversightRepository,
  OversightArticleDetail,
  OversightArticleItem,
  OversightListOptions,
  SoftDeleteResult,
} from '../application/oversight-ports';

/**
 * Platform-admin reads and the soft delete. Runs on DATABASE (the RLS-bound
 * role), never the RLS-bypassing system connection: the operator picks a tenant, and the query is
 * still scoped to it by both RLS and an explicit predicate.
 */
@Injectable()
export class DrizzleArticleOversightRepository implements ArticleOversightRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async listForOversight(
    tenantId: TenantId,
    options: OversightListOptions,
  ): Promise<{ items: OversightArticleItem[]; total: number }> {
    const filters: SQL[] = [eq(articles.tenantId, tenantId)];
    if (options.status === 'deleted') {
      filters.push(isNotNull(articles.deletedAt));
    } else if (options.status) {
      filters.push(isNull(articles.deletedAt), eq(articles.status, options.status));
    }
    if (options.search?.trim()) {
      const term = options.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
      filters.push(ilike(articles.title, `%${term}%`));
    }
    const where = and(...filters);

    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx
        .select({
          id: articles.id,
          title: articles.title,
          slug: articles.slug,
          status: articles.status,
          authorId: articles.authorId,
          authorName: authors.name,
          authorUsername: authors.username,
          categoryName: categories.name,
          publishedAt: articles.publishedAt,
          updatedAt: articles.updatedAt,
          deletedAt: articles.deletedAt,
        })
        .from(articles)
        .innerJoin(
          authors,
          and(eq(authors.id, articles.authorId), eq(authors.tenantId, tenantId)),
        )
        .leftJoin(
          categories,
          and(eq(categories.id, articles.categoryId), eq(categories.tenantId, tenantId)),
        )
        .where(where)
        .orderBy(desc(articles.updatedAt))
        .limit(options.limit)
        .offset(options.offset);

      const [count] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(articles)
        .where(where);

      return {
        items: rows.map((r) => ({
          id: r.id,
          title: r.title,
          slug: r.slug,
          status: r.status as 'draft' | 'published',
          authorId: r.authorId,
          authorName: r.authorName,
          authorUsername: r.authorUsername,
          categoryName: r.categoryName,
          publishedAt: r.publishedAt,
          updatedAt: r.updatedAt,
          deletedAt: r.deletedAt,
        })),
        total: count?.total ?? 0,
      };
    });
  }

  async findForOversight(
    tenantId: TenantId,
    articleId: string,
  ): Promise<OversightArticleDetail | null> {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .select({
          id: articles.id,
          title: articles.title,
          slug: articles.slug,
          status: articles.status,
          excerpt: articles.excerpt,
          coverImage: articles.coverImage,
          content: articles.content,
          publishedAt: articles.publishedAt,
          updatedAt: articles.updatedAt,
          authorId: articles.authorId,
          authorName: authors.name,
          categoryId: articles.categoryId,
          categoryName: categories.name,
          deletedAt: articles.deletedAt,
          deletedByPlatformAdminId: articles.deletedByPlatformAdminId,
        })
        .from(articles)
        .innerJoin(
          authors,
          and(eq(authors.id, articles.authorId), eq(authors.tenantId, tenantId)),
        )
        .leftJoin(
          categories,
          and(eq(categories.id, articles.categoryId), eq(categories.tenantId, tenantId)),
        )
        .where(and(eq(articles.tenantId, tenantId), eq(articles.id, articleId)))
        .limit(1);

      if (!row) return null;
      return { ...row, status: row.status as 'draft' | 'published' };
    });
  }

  async softDelete(
    tenantId: TenantId,
    articleId: string,
    platformAdminId: string,
    at: Date,
  ): Promise<SoftDeleteResult> {
    return withTenant(this.db, tenantId, async (tx) => {
      // status = 'draft' in the same statement: a deleted article must never be
      // left published, even for the instant between two writes.
      const updated = await tx
        .update(articles)
        .set({
          deletedAt: at,
          deletedByPlatformAdminId: platformAdminId,
          status: 'draft',
        })
        .where(
          and(
            eq(articles.tenantId, tenantId),
            eq(articles.id, articleId),
            isNull(articles.deletedAt),
          ),
        )
        .returning({ id: articles.id });

      if (updated.length > 0) return 'deleted';

      const [existing] = await tx
        .select({ id: articles.id })
        .from(articles)
        .where(and(eq(articles.tenantId, tenantId), eq(articles.id, articleId)))
        .limit(1);

      return existing ? 'already_deleted' : 'not_found';
    });
  }
}
