import type { PlatformAdmin } from '../domain/platform-admin';
import type {
  NewPlatformAdmin,
  PlatformAdminChanges,
  PlatformAdminRepository,
} from '../application/ports';

/** In-memory repository for application tests. Not exported from the lib index. */
export class FakePlatformAdminRepository implements PlatformAdminRepository {
  /** Method names in call order, so a test can assert ordering. */
  calls: string[] = [];
  /** Makes the next `create` fail, as a database outage would. */
  failCreateWith: Error | null = null;

  constructor(public rows: PlatformAdmin[] = []) {}

  async findByKratosIdentityId(identityId: string): Promise<PlatformAdmin | null> {
    return this.rows.find(r => r.kratosIdentityId === identityId) ?? null;
  }

  async list(): Promise<PlatformAdmin[]> {
    return [...this.rows].sort((a, b) => a.name.localeCompare(b.name));
  }

  async findById(id: string): Promise<PlatformAdmin | null> {
    return this.rows.find(r => r.id === id) ?? null;
  }

  async create(admin: NewPlatformAdmin): Promise<void> {
    this.calls.push('create');
    if (this.failCreateWith) {
      const error = this.failCreateWith;
      this.failCreateWith = null;
      throw error;
    }
    this.rows.push({ ...admin, isActive: true, createdAt: new Date('2026-12-17T00:00:00Z') });
  }

  async update(id: string, changes: PlatformAdminChanges): Promise<void> {
    const row = await this.findById(id);
    if (row) Object.assign(row, changes);
  }

  async setActive(id: string, active: boolean): Promise<void> {
    this.calls.push('setActive');
    const row = await this.findById(id);
    if (row) row.isActive = active;
  }

  async existsWithUsername(username: string): Promise<boolean> {
    return this.rows.some(r => r.username === username);
  }
}
