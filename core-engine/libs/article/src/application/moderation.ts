import type { TenantId } from '@core/shared';
import { ArticleNotFoundError } from '../domain/errors';
import type { ArticleRepository } from './ports';
import type { ArticleOversightRepository } from './oversight-ports';

/**
 * Loads through ArticleRepository.findById, which hides soft-deleted rows, so a
 * deleted article is not found here. Changes status only — never content.
 */
export async function forceArticleToDraft(
  deps: { articles: ArticleRepository },
  input: { tenantId: TenantId; articleId: string },
): Promise<void> {
  const article = await deps.articles.findById(input.tenantId, input.articleId);
  if (!article) throw new ArticleNotFoundError(input.articleId);

  article.forceDraft();
  await deps.articles.update(input.tenantId, article);
}

/** Idempotent: deleting an already-deleted article succeeds quietly. */
export async function softDeleteArticle(
  deps: { oversight: ArticleOversightRepository },
  input: { tenantId: TenantId; articleId: string; platformAdminId: string; now: Date },
): Promise<void> {
  const result = await deps.oversight.softDelete(
    input.tenantId,
    input.articleId,
    input.platformAdminId,
    input.now,
  );
  if (result === 'not_found') throw new ArticleNotFoundError(input.articleId);
}
