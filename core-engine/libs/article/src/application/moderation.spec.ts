import { describe, it, expect } from 'vitest';
import { asArticleId, asAuthorId, asTenantId } from '@core/shared';
import { Article } from '../domain/article';
import { ArticleNotFoundError } from '../domain/errors';
import { FakeArticleRepository } from '../testing/fake-article-repository';
import { FakeArticleOversightRepository } from '../testing/fake-article-oversight-repository';
import { forceArticleToDraft, softDeleteArticle } from './moderation';

const TENANT = asTenantId('tenant-a');
const OTHER = asTenantId('tenant-b');
const PUBLISHED_AT = new Date('2026-08-05T10:00:00Z');
const NOW = new Date('2026-12-17T09:00:00Z');

function published(id = 'a1', tenantId = TENANT): Article {
  return Article.fromProps({
    id: asArticleId(id),
    tenantId,
    authorId: asAuthorId('au1'),
    categoryId: null,
    title: 'Title',
    slug: `slug-${id}`,
    content: {},
    excerpt: 'Excerpt',
    coverImage: 'https://m.example.com/c.jpg',
    status: 'published',
    publishedAt: PUBLISHED_AT,
  });
}

describe('forceArticleToDraft', () => {
  it('moves a published article to draft and keeps publishedAt', async () => {
    const articles = new FakeArticleRepository();
    articles.seed(published());

    await forceArticleToDraft({ articles }, { tenantId: TENANT, articleId: 'a1' });

    const after = await articles.findById(TENANT, 'a1');
    expect(after?.status).toBe('draft');
    expect(after?.publishedAt).toEqual(PUBLISHED_AT);
  });

  it('throws not-found for an unknown id', async () => {
    const articles = new FakeArticleRepository();
    await expect(
      forceArticleToDraft({ articles }, { tenantId: TENANT, articleId: 'nope' }),
    ).rejects.toBeInstanceOf(ArticleNotFoundError);
  });

  it('throws not-found for another tenant\'s article', async () => {
    const articles = new FakeArticleRepository();
    articles.seed(published('a1', OTHER));
    await expect(
      forceArticleToDraft({ articles }, { tenantId: TENANT, articleId: 'a1' }),
    ).rejects.toBeInstanceOf(ArticleNotFoundError);
  });

  it('throws not-found for a soft-deleted article', async () => {
    const articles = new FakeArticleRepository();
    articles.seed(published(), { at: NOW, by: 'pa1' });
    await expect(
      forceArticleToDraft({ articles }, { tenantId: TENANT, articleId: 'a1' }),
    ).rejects.toBeInstanceOf(ArticleNotFoundError);
  });
});

describe('softDeleteArticle', () => {
  const input = { tenantId: TENANT, articleId: 'a1', platformAdminId: 'pa1', now: NOW };

  it('deletes, forces draft, and hides the article from the site', async () => {
    const articles = new FakeArticleRepository();
    articles.seed(published());
    const oversight = new FakeArticleOversightRepository(articles);

    await softDeleteArticle({ oversight }, input);

    expect(await articles.findById(TENANT, 'a1')).toBeNull();
    const detail = await oversight.findForOversight(TENANT, 'a1');
    expect(detail?.deletedAt).toEqual(NOW);
    expect(detail?.deletedByPlatformAdminId).toBe('pa1');
    expect(detail?.status).toBe('draft');
  });

  it('throws not-found for an unknown article', async () => {
    const oversight = new FakeArticleOversightRepository(new FakeArticleRepository());
    await expect(softDeleteArticle({ oversight }, input)).rejects.toBeInstanceOf(
      ArticleNotFoundError,
    );
  });

  it('is idempotent when already deleted', async () => {
    const articles = new FakeArticleRepository();
    articles.seed(published());
    const oversight = new FakeArticleOversightRepository(articles);

    await softDeleteArticle({ oversight }, input);
    await expect(softDeleteArticle({ oversight }, input)).resolves.toBeUndefined();
  });
});
