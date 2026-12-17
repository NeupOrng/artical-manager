import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  withTenant,
  articles,
  authors,
  media,
  type AuthorRow,
  type MediaVariant,
} from '@core/database';
import { asTenantId, type TenantId } from '@core/shared';
import type { Author } from '../domain/author';
import { statusOf } from '../domain/access';
import type {
  AuthorChanges,
  AuthorRepository,
  AuthorWithUsage,
  NewAuthor,
} from '../application/ports';

/**
 * Row → domain mapping lives here so Drizzle row types never leak into the
 * domain layer. Row shapes change when the schema does; the domain owns its own.
 */
/**
 * Prefers the square `avatar` rendition and falls back to the original.
 *
 * The fallback matters: derivatives are produced by a background sweep, so a
 * freshly uploaded avatar is `pending` for a few seconds. Returning the
 * original in that window shows the right face slightly heavier, rather than
 * showing nothing.
 */
function resolveAvatarUrl(
  variants: Record<string, MediaVariant> | null,
  originalUrl: string | null,
): string | null {
  if (!originalUrl) return null;
  return variants?.avatar?.url ?? originalUrl;
}

function toDomain(
  row: AuthorRow,
  avatar: { variants: Record<string, MediaVariant>; url: string } | null,
): Author {
  return {
    avatarUrl: resolveAvatarUrl(avatar?.variants ?? null, avatar?.url ?? null),
    id: row.id,
    tenantId: asTenantId(row.tenantId),
    kratosIdentityId: row.kratosIdentityId,
    username: row.username,
    name: row.name,
    email: row.email,
    quote: row.quote,
    telegram: row.telegram,
    contactPublic: row.contactPublic,
    deactivatedAt: row.deactivatedAt,
    lastSeenAt: row.lastSeenAt,
  };
}

@Injectable()
export class DrizzleAuthorRepository implements AuthorRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async findByUsername(
    tenantId: TenantId,
    username: string,
  ): Promise<Author | null> {
    // Username alone is NOT unique — the constraint is (tenant_id, username),
    // so two tenants may each have an `editor`. Querying by username alone
    // returns the wrong tenant's author and looks correct until it doesn't.
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .select({ author: authors, avatarUrl: media.url, avatarVariants: media.variants })
        .from(authors)
        // Scoped on BOTH sides. A media row belongs to a tenant, and joining on
        // id alone would let one tenant's avatar surface under another's author
        // if an id ever leaked across. See docs/tenant-isolation.md.
        .leftJoin(
          media,
          and(eq(media.id, authors.avatarMediaId), eq(media.tenantId, tenantId)),
        )
        .where(and(eq(authors.tenantId, tenantId), eq(authors.username, username)))
        .limit(1);

      if (!row) return null;
      return toDomain(
        row.author,
        row.avatarUrl ? { url: row.avatarUrl, variants: row.avatarVariants ?? {} } : null,
      );
    });
  }

  /**
   * No tenant is known at the call — see the port for why this is the single
   * exception — but it is no longer an unscoped query. It resolves the author id
   * and tenant id through the SECURITY DEFINER function
   * `resolve_author_by_identity`, then loads the row under Row-Level Security
   * for that tenant. The avatar join is scoped to the author's OWN tenant: an
   * avatar may only ever resolve within the tenant of the author it belongs to.
   */
  async findByKratosIdentityId(identityId: string): Promise<Author | null> {
    const resolved = await this.db.execute<{ author_id: string; tenant_id: string }>(
      sql`select author_id, tenant_id from resolve_author_by_identity(${identityId}::uuid)`,
    );
    const target = Array.from(resolved)[0];
    if (!target) return null;

    const tenantId = asTenantId(target.tenant_id);
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .select({ author: authors, avatarUrl: media.url, avatarVariants: media.variants })
        .from(authors)
        .leftJoin(
          media,
          and(eq(media.id, authors.avatarMediaId), eq(media.tenantId, authors.tenantId)),
        )
        .where(and(eq(authors.id, target.author_id), eq(authors.tenantId, tenantId)))
        .limit(1);

      if (!row) return null;
      return toDomain(
        row.author,
        row.avatarUrl ? { url: row.avatarUrl, variants: row.avatarVariants ?? {} } : null,
      );
    });
  }

  async listForAdmin(tenantId: TenantId): Promise<AuthorWithUsage[]> {
    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx
        .select({
          author: authors,
          avatarUrl: media.url,
          avatarVariants: media.variants,
          // Counted across this tenant's articles only — the join carries the
          // tenant predicate, so another site's output can never be attributed
          // here even if an author id leaked.
          publishedCount: sql<number>`count(*) filter (where ${articles.status} = 'published')::int`,
          draftCount: sql<number>`count(*) filter (where ${articles.status} = 'draft')::int`,
        })
        .from(authors)
        .leftJoin(
          media,
          and(eq(media.id, authors.avatarMediaId), eq(media.tenantId, tenantId)),
        )
        .leftJoin(
          articles,
          and(
            eq(articles.authorId, authors.id),
            eq(articles.tenantId, tenantId),
            isNull(articles.deletedAt),
          ),
        )
        .where(eq(authors.tenantId, tenantId))
        .groupBy(authors.id, media.url, media.variants)
        .orderBy(authors.name);

      return rows.map((row) => {
        const author = toDomain(
          row.author,
          row.avatarUrl ? { url: row.avatarUrl, variants: row.avatarVariants ?? {} } : null,
        );
        return {
          ...author,
          status: statusOf(author),
          publishedCount: Number(row.publishedCount),
          draftCount: Number(row.draftCount),
        };
      });
    });
  }

  async create(tenantId: TenantId, author: NewAuthor): Promise<void> {
    return withTenant(this.db, tenantId, async (tx) => {
      await tx.insert(authors).values({
        id: author.id,
        tenantId,
        kratosIdentityId: author.kratosIdentityId,
        username: author.username,
        name: author.name,
        email: author.email,
      });
    });
  }

  async update(
    tenantId: TenantId,
    authorId: string,
    changes: AuthorChanges,
  ): Promise<void> {
    return withTenant(this.db, tenantId, async (tx) => {
      await tx
        .update(authors)
        .set({ ...changes, updatedAt: new Date() })
        .where(and(eq(authors.tenantId, tenantId), eq(authors.id, authorId)));
    });
  }

  async setDeactivated(
    tenantId: TenantId,
    authorId: string,
    at: Date | null,
  ): Promise<void> {
    return withTenant(this.db, tenantId, async (tx) => {
      await tx
        .update(authors)
        .set({ deactivatedAt: at, updatedAt: new Date() })
        .where(and(eq(authors.tenantId, tenantId), eq(authors.id, authorId)));
    });
  }

  async existsWithUsername(tenantId: TenantId, username: string): Promise<boolean> {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .select({ id: authors.id })
        .from(authors)
        .where(and(eq(authors.tenantId, tenantId), eq(authors.username, username)))
        .limit(1);
      return Boolean(row);
    });
  }

  async touchLastSeen(
    tenantId: TenantId,
    authorId: string,
    staleBefore: Date,
  ): Promise<void> {
    // The staleness test is part of the UPDATE rather than a read followed by a
    // write: two concurrent requests would otherwise both decide to write.
    return withTenant(this.db, tenantId, async (tx) => {
      await tx
        .update(authors)
        .set({ lastSeenAt: new Date() })
        .where(
          and(
            eq(authors.tenantId, tenantId),
            eq(authors.id, authorId),
            or(isNull(authors.lastSeenAt), lt(authors.lastSeenAt, staleBefore)),
          ),
        );
    });
  }

  async findById(tenantId: TenantId, authorId: string): Promise<Author | null> {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .select({ author: authors, avatarUrl: media.url, avatarVariants: media.variants })
        .from(authors)
        .leftJoin(
          media,
          and(eq(media.id, authors.avatarMediaId), eq(media.tenantId, tenantId)),
        )
        .where(and(eq(authors.tenantId, tenantId), eq(authors.id, authorId)))
        .limit(1);

      if (!row) return null;
      return toDomain(
        row.author,
        row.avatarUrl ? { url: row.avatarUrl, variants: row.avatarVariants ?? {} } : null,
      );
    });
  }
}
