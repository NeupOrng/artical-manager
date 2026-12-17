import type { TenantId } from '@core/shared';
import type { AdminArticleListItem } from './ports';

export const ARTICLE_OVERSIGHT_REPOSITORY = Symbol('ARTICLE_OVERSIGHT_REPOSITORY');

export type OversightStatusFilter = 'draft' | 'published' | 'deleted';

export interface OversightListOptions {
  /**
   * 'deleted' means soft-deleted rows only. Omitted means every row INCLUDING
   * deleted ones. 'draft' / 'published' exclude deleted rows.
   */
  status?: OversightStatusFilter;
  /** Case-insensitive match on the title. */
  search?: string;
  limit: number;
  offset: number;
}

export interface OversightArticleItem {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'published';
  authorId: string;
  authorName: string;
  authorUsername: string | null;
  categoryName: string | null;
  publishedAt: Date | null;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface OversightArticleDetail extends AdminArticleListItem {
  content: unknown;
  deletedAt: Date | null;
  deletedByPlatformAdminId: string | null;
}

export type SoftDeleteResult = 'deleted' | 'already_deleted' | 'not_found';

/**
 * Platform-admin moderation reads and the soft delete. Deliberately NOT part of
 * ArticleRepository: the site-facing surfaces inject that one and must not be
 * able to reach rows it hides. Every method still takes a required tenantId —
 * the operator chooses which site to look at, the query never goes unscoped.
 */
export interface ArticleOversightRepository {
  /** Newest `updatedAt` first. */
  listForOversight(
    tenantId: TenantId,
    options: OversightListOptions,
  ): Promise<{ items: OversightArticleItem[]; total: number }>;

  /** Returns soft-deleted rows too. */
  findForOversight(
    tenantId: TenantId,
    articleId: string,
  ): Promise<OversightArticleDetail | null>;

  /**
   * Soft-deletes in one UPDATE that also forces status to draft, so a deleted
   * article can never be published. Idempotent: a second call reports
   * 'already_deleted' and changes nothing.
   */
  softDelete(
    tenantId: TenantId,
    articleId: string,
    platformAdminId: string,
    at: Date,
  ): Promise<SoftDeleteResult>;
}
