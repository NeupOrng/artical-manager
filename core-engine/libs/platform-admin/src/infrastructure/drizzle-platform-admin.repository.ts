import { Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  platformAdmins,
  type PlatformAdminRow,
} from '@core/database';
import type { PlatformAdmin } from '../domain/platform-admin';
import type {
  NewPlatformAdmin,
  PlatformAdminChanges,
  PlatformAdminRepository,
} from '../application/ports';

/**
 * Row → domain mapping, so Drizzle row types never reach the domain layer.
 * Explicit field-by-field rather than a spread: a column added to the table
 * should not silently become part of the domain type, and `updated_at` is
 * a storage concern nothing here needs.
 */
function toDomain(row: PlatformAdminRow): PlatformAdmin {
  return {
    id: row.id,
    kratosIdentityId: row.kratosIdentityId,
    username: row.username,
    name: row.name,
    email: row.email,
    isActive: row.isActive,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class DrizzlePlatformAdminRepository implements PlatformAdminRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async findByKratosIdentityId(identityId: string): Promise<PlatformAdmin | null> {
    // No tenant filter because this table has no tenant column. Unlike the
    // equivalent method on AuthorRepository, that needs no justification here —
    // platform_admins is not tenant-owned data.
    const [row] = await this.db
      .select()
      .from(platformAdmins)
      .where(eq(platformAdmins.kratosIdentityId, identityId))
      .limit(1);

    // Inactive rows are returned deliberately — the guard distinguishes
    // "deactivated" from "unknown". See the port.
    return row ? toDomain(row) : null;
  }

  async list(): Promise<PlatformAdmin[]> {
    const rows = await this.db.select().from(platformAdmins).orderBy(asc(platformAdmins.name));
    return rows.map(toDomain);
  }

  async findById(id: string): Promise<PlatformAdmin | null> {
    const [row] = await this.db
      .select()
      .from(platformAdmins)
      .where(eq(platformAdmins.id, id))
      .limit(1);
    return row ? toDomain(row) : null;
  }

  async create(admin: NewPlatformAdmin): Promise<void> {
    await this.db.insert(platformAdmins).values({ ...admin, isActive: true });
  }

  async update(id: string, changes: PlatformAdminChanges): Promise<void> {
    const set = {
      ...(changes.name !== undefined ? { name: changes.name } : {}),
      ...(changes.email !== undefined ? { email: changes.email } : {}),
    };
    if (Object.keys(set).length === 0) return;
    await this.db
      .update(platformAdmins)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(platformAdmins.id, id));
  }

  async setActive(id: string, active: boolean): Promise<void> {
    await this.db
      .update(platformAdmins)
      .set({ isActive: active, updatedAt: new Date() })
      .where(eq(platformAdmins.id, id));
  }

  async existsWithUsername(username: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: platformAdmins.id })
      .from(platformAdmins)
      .where(eq(platformAdmins.username, username))
      .limit(1);
    return Boolean(row);
  }
}
