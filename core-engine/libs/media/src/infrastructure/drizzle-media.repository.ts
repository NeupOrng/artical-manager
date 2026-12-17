import { Inject, Injectable } from '@nestjs/common';
import { and, eq, desc, isNull, lt, sql } from 'drizzle-orm';
import {
  DATABASE,
  SYSTEM_DATABASE,
  type Database,
  media as mediaTable,
  withTenant,
} from '@core/database';
import { asMediaId, asTenantId, type MediaId, type TenantId } from '@core/shared';
import type { Media, MediaStatus } from '../domain/media';
import type { MediaRepository } from '../application/ports';

@Injectable()
export class DrizzleMediaRepository implements MediaRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SYSTEM_DATABASE) private readonly systemDb: Database,
  ) {}

  async create(tenantId: TenantId, item: Media): Promise<void> {
    return withTenant(this.db, tenantId, async (tx) => {
      await tx.insert(mediaTable).values({
        id: item.id,
        tenantId,
        url: item.url,
        objectKey: item.objectKey,
        type: item.type,
        size: item.size,
        originalFilename: item.originalFilename,
        width: item.width,
        height: item.height,
        status: item.status,
        variants: item.variants,
      });
    });
  }

  async findById(tenantId: TenantId, mediaId: MediaId): Promise<Media | null> {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(mediaTable)
        .where(
          and(
            eq(mediaTable.tenantId, tenantId),
            eq(mediaTable.id, mediaId),
            isNull(mediaTable.deletedAt),
          ),
        )
        .limit(1);

      return row ? toDomain(row) : null;
    });
  }

  async list(
    tenantId: TenantId,
    limit: number,
    offset: number,
  ): Promise<{ data: Media[]; total: number }> {
    const where = and(eq(mediaTable.tenantId, tenantId), isNull(mediaTable.deletedAt));

    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(mediaTable)
        .where(where)
        .orderBy(desc(mediaTable.createdAt))
        .limit(limit)
        .offset(offset);

      const [count] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(mediaTable)
        .where(where);

      return { data: rows.map(toDomain), total: count?.total ?? 0 };
    });
  }

  async markReady(
    tenantId: TenantId,
    mediaId: MediaId,
    variants: Media['variants'],
    dimensions: { width: number; height: number },
  ): Promise<void> {
    return withTenant(this.db, tenantId, async (tx) => {
      await tx
        .update(mediaTable)
        .set({
          status: 'ready',
          variants,
          width: dimensions.width,
          height: dimensions.height,
          processingError: null,
          updatedAt: new Date(),
        })
        .where(and(eq(mediaTable.tenantId, tenantId), eq(mediaTable.id, mediaId)));
    });
  }

  async markFailed(tenantId: TenantId, mediaId: MediaId, reason: string): Promise<void> {
    return withTenant(this.db, tenantId, async (tx) => {
      await tx
        .update(mediaTable)
        .set({ status: 'failed', processingError: reason, updatedAt: new Date() })
        .where(and(eq(mediaTable.tenantId, tenantId), eq(mediaTable.id, mediaId)));
    });
  }

  // SYSTEM_DATABASE: cross-tenant by design (worker sweep). app_system bypasses RLS; see database.module.ts.
  async claimPending(
    limit: number,
  ): Promise<{ tenantId: TenantId; mediaId: MediaId }[]> {
    // One short transaction: the UPDATE claims the rows and returns them.
    // Processing happens afterwards, outside any transaction — holding one
    // open for seconds of image work would pin a connection and block vacuum.
    const rows = await this.systemDb.execute<{ id: string; tenant_id: string }>(sql`
      UPDATE ${mediaTable}
      SET status = 'processing', updated_at = now()
      WHERE id IN (
        SELECT id FROM ${mediaTable}
        WHERE status = 'pending' AND deleted_at IS NULL
        ORDER BY created_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, tenant_id
    `);

    return Array.from(rows).map((r) => ({
      tenantId: asTenantId(r.tenant_id),
      mediaId: asMediaId(r.id),
    }));
  }

  // SYSTEM_DATABASE: cross-tenant by design (worker sweep). app_system bypasses RLS; see database.module.ts.
  async reclaimStuck(olderThanMs: number): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanMs);

    const rows = await this.systemDb
      .update(mediaTable)
      .set({ status: 'pending', updatedAt: new Date() })
      .where(and(eq(mediaTable.status, 'processing'), lt(mediaTable.updatedAt, cutoff)))
      .returning({ id: mediaTable.id });

    return rows.length;
  }

  async softDelete(tenantId: TenantId, mediaId: MediaId): Promise<void> {
    // Soft delete only. Articles may still reference the URL, ISR pages may be
    // serving it, and Facebook may have it cached — a reaper job handles
    // orphaned objects deliberately. See docs/media-and-uploads.md.
    return withTenant(this.db, tenantId, async (tx) => {
      await tx
        .update(mediaTable)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(mediaTable.tenantId, tenantId), eq(mediaTable.id, mediaId)));
    });
  }

  async countForTenant(tenantId: TenantId): Promise<number> {
    // Same predicate as list(): tenant AND not soft-deleted. If these ever
    // disagree, the dashboard tile and the library page show different numbers
    // for the same thing, which reads as a bug in whichever the user looked at
    // second.
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(mediaTable)
        .where(and(eq(mediaTable.tenantId, tenantId), isNull(mediaTable.deletedAt)));

      return row?.total ?? 0;
    });
  }
}

function toDomain(row: typeof mediaTable.$inferSelect): Media {
  return {
    id: asMediaId(row.id),
    tenantId: asTenantId(row.tenantId),
    url: row.url,
    objectKey: row.objectKey,
    type: row.type,
    size: row.size,
    originalFilename: row.originalFilename,
    width: row.width,
    height: row.height,
    status: row.status as MediaStatus,
    variants: row.variants,
  };
}
