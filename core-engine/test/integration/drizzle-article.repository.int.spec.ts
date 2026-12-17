import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { asTenantId } from '@core/shared';
import * as schema from '@core/database';
import { DrizzleArticleRepository } from '@core/article/infrastructure/drizzle-article.repository';
import { DrizzleArticleOversightRepository } from '@core/article/infrastructure/drizzle-article-oversight.repository';
import { appUrl } from './helpers/db';

/**
 * Tenant isolation test. Required for every repository method — this is the one
 * place where missing coverage is a defect rather than a judgment call, because
 * what it protects is cross-customer data separation.
 *
 * Runs against the seeded local database, which deliberately gives BOTH tenants
 * an article at the slug `shared-slug-across-tenants`. Run `task db:seed:demo` first.
 */
const TECH = asTenantId('0198f000-0000-7000-8000-000000000001');
const GAMING = asTenantId('0198f000-0000-7000-8000-000000000002');
const SHARED_SLUG = 'shared-slug-across-tenants';

const url =
  process.env.DATABASE_URL ??
  'postgres://artical:change-me-locally@localhost:5432/artical';

let client: postgres.Sql;
// The repository runs as app_tenant — the API's role — so these tests exercise
// Row-Level Security. `client` (the owner) is for fixtures and ground truth.
let appClient: postgres.Sql;
let repo: DrizzleArticleRepository;
let oversight: DrizzleArticleOversightRepository;

beforeAll(() => {
  client = postgres(url, { max: 2, onnotice: () => {} });
  appClient = postgres(appUrl(), { max: 2, onnotice: () => {} });
  repo = new DrizzleArticleRepository(drizzle(appClient, { schema }));
  oversight = new DrizzleArticleOversightRepository(drizzle(appClient, { schema }));
});

afterAll(async () => {
  await Promise.all([client.end(), appClient.end()]);
});

describe('DrizzleArticleRepository — tenant isolation', () => {
  it("findPublishedBySlug returns only the calling tenant's article", async () => {
    const tech = await repo.findPublishedBySlug(TECH, SHARED_SLUG);
    const gaming = await repo.findPublishedBySlug(GAMING, SHARED_SLUG);

    expect(tech).not.toBeNull();
    expect(gaming).not.toBeNull();

    // Same slug, different rows. A query by slug alone would return whichever
    // row Postgres felt like, and would appear to work indefinitely.
    //
    // Asserted on ids rather than title text on purpose: the seed carries real
    // fixture prose that changes as the sites are designed, and a test that
    // breaks on copy edits gets deleted rather than fixed.
    expect(tech!.id).not.toBe(gaming!.id);

    // And each id is genuinely unreachable from the other tenant.
    expect(await repo.findById(GAMING, tech!.id)).toBeNull();
    expect(await repo.findById(TECH, gaming!.id)).toBeNull();
  });

  it("listPublished never returns another tenant's rows", async () => {
    const techList = await repo.listPublished(TECH, { page: 1, perPage: 100 });
    const gamingList = await repo.listPublished(GAMING, { page: 1, perPage: 100 });

    expect(techList.data.length).toBeGreaterThan(0);
    expect(gamingList.data.length).toBeGreaterThan(0);

    const gamingIds = new Set(gamingList.data.map((a) => a.id));
    const overlap = techList.data.filter((a) => gamingIds.has(a.id));

    expect(overlap).toEqual([]);
  });
});

describe('DrizzleArticleRepository — published-only enforcement', () => {
  it('does not return drafts by slug', async () => {
    expect(
      await repo.findPublishedBySlug(TECH, 'a-draft-nobody-should-see'),
    ).toBeNull();
  });

  it('excludes drafts from the list', async () => {
    const { data, total } = await repo.listPublished(TECH, { page: 1, perPage: 100 });

    expect(data.some((a) => a.slug === 'a-draft-nobody-should-see')).toBe(false);
    expect(total).toBe(data.length);
  });
});

describe('soft-deleted articles (moderation)', () => {
  const tag = randomUUID().slice(0, 8);
  const slug = `moderation-${tag}`;
  const articleIds: string[] = [];
  const adminId = randomUUID();
  let authorId: string;
  let deletedId: string;

  async function insertArticle(id: string, status: 'draft' | 'published'): Promise<void> {
    articleIds.push(id);
    await client`
      insert into articles (id, tenant_id, author_id, title, slug, content, excerpt, cover_image, status, published_at)
      values (${id}, ${TECH}, ${authorId}, ${`Moderation ${tag}`}, ${slug}, '{}'::jsonb,
              'excerpt', 'https://m.example.com/c.jpg', ${status},
              ${status === 'published' ? new Date() : null})
    `;
  }

  beforeAll(async () => {
    const [author] = await client<{ id: string }[]>`
      select id from authors where tenant_id = ${TECH} limit 1
    `;
    authorId = author!.id;
    await client`
      insert into platform_admins (id, kratos_identity_id, username, name, email)
      values (${adminId}, ${randomUUID()}, ${`mod-${tag}`}, 'Moderator', ${`mod-${tag}@example.com`})
    `;
    deletedId = randomUUID();
    await insertArticle(deletedId, 'published');
  });

  afterAll(async () => {
    await client`delete from articles where id in ${client(articleIds)}`;
    await client`delete from platform_admins where id = ${adminId}`;
  });

  it('is visible to oversight before deletion, as published', async () => {
    const found = await oversight.findForOversight(TECH, deletedId);
    expect(found?.status).toBe('published');
    expect(found?.deletedAt).toBeNull();
    expect(await repo.slugExists(TECH, slug)).toBe(true);
  });

  it('softDelete returns deleted, then already_deleted', async () => {
    const at = new Date('2026-12-17T09:00:00Z');
    expect(await oversight.softDelete(TECH, deletedId, adminId, at)).toBe('deleted');
    expect(await oversight.softDelete(TECH, deletedId, adminId, new Date())).toBe(
      'already_deleted',
    );

    const found = await oversight.findForOversight(TECH, deletedId);
    expect(found?.deletedAt).toEqual(at);
    expect(found?.deletedByPlatformAdminId).toBe(adminId);
    // A deleted article is never left published.
    expect(found?.status).toBe('draft');
  });

  it('is absent from findById, listForAdmin, slugExists and stats', async () => {
    expect(await repo.findById(TECH, deletedId)).toBeNull();
    expect(await repo.findDetailById(TECH, deletedId)).toBeNull();
    expect(await repo.slugExists(TECH, slug)).toBe(false);

    const list = await repo.listForAdmin(TECH, {
      page: 1,
      perPage: 100,
      search: `Moderation ${tag}`,
    });
    expect(list.data).toEqual([]);
    expect(list.total).toBe(0);

    const [truth] = await client<{ total: number }[]>`
      select count(*)::int as total from articles
      where tenant_id = ${TECH} and deleted_at is null
    `;
    const stats = await repo.getStats(TECH, authorId);
    expect(stats.total).toBe(truth!.total);
  });

  it('listForOversight status=deleted returns it with deletedAt set', async () => {
    const { items, total } = await oversight.listForOversight(TECH, {
      status: 'deleted',
      search: `Moderation ${tag}`,
      limit: 50,
      offset: 0,
    });
    expect(total).toBe(1);
    expect(items[0]?.id).toBe(deletedId);
    expect(items[0]?.deletedAt).toBeInstanceOf(Date);

    const all = await oversight.listForOversight(TECH, {
      search: `Moderation ${tag}`,
      limit: 50,
      offset: 0,
    });
    expect(all.items.map((i) => i.id)).toContain(deletedId);

    const drafts = await oversight.listForOversight(TECH, {
      status: 'draft',
      search: `Moderation ${tag}`,
      limit: 50,
      offset: 0,
    });
    expect(drafts.items).toEqual([]);
  });

  it("another tenant cannot see or delete it: not_found", async () => {
    expect(await oversight.softDelete(GAMING, deletedId, adminId, new Date())).toBe(
      'not_found',
    );
    expect(await oversight.findForOversight(GAMING, deletedId)).toBeNull();
    const other = await oversight.listForOversight(GAMING, {
      search: `Moderation ${tag}`,
      limit: 50,
      offset: 0,
    });
    expect(other.items).toEqual([]);
  });

  it('a new article can reuse the deleted article\'s slug', async () => {
    const newId = randomUUID();
    await insertArticle(newId, 'draft');
    expect(await repo.slugExists(TECH, slug)).toBe(true);
    expect(await repo.slugExists(TECH, slug, newId)).toBe(false);
  });
});
