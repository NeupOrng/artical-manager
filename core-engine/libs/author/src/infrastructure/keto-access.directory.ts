import { Inject, Injectable } from '@nestjs/common';
import type { TenantId } from '@core/shared';
import type { AuthorRole } from '../domain/author';
import type {
  AccessDirectory,
  MemberRole,
  PlatformTier,
} from '../application/access-ports';
import {
  KETO_CLIENT,
  KetoClient,
  type RelationTuple,
  type TupleDelta,
} from './keto.client';

const PLATFORM = { namespace: 'Platform', object: 'main' } as const;

const RELATION_OF: Record<AuthorRole, string> = {
  admin: 'admin',
  editor: 'editors',
  contributor: 'contributors',
};
const ROLE_OF: Record<string, AuthorRole> = {
  admin: 'admin',
  editors: 'editor',
  contributors: 'contributor',
};
const TIER_RELATION: Record<PlatformTier, string> = {
  super_admin: 'super_admins',
  admin: 'admins',
};

const operatorTuple = (platformAdminId: string, tier: PlatformTier): RelationTuple => ({
  ...PLATFORM,
  relation: TIER_RELATION[tier],
  subject: { namespace: 'PlatformAdmin', object: platformAdminId },
});

const RANK: Record<AuthorRole, number> = { admin: 3, editor: 2, contributor: 1 };
const ROLE_RELATIONS = Object.keys(ROLE_OF);

const highest = (roles: AuthorRole[]): AuthorRole | null =>
  roles.reduce<AuthorRole | null>((best, r) => (best && RANK[best] >= RANK[r] ? best : r), null);

const authorTuple = (tenantId: TenantId, authorId: string, role: AuthorRole): RelationTuple => ({
  namespace: 'Tenant',
  object: tenantId,
  relation: RELATION_OF[role],
  subject: { namespace: 'Author', object: authorId },
});

/** AccessDirectory over Keto. Every write is a single atomic PATCH. */
@Injectable()
export class KetoAccessDirectory implements AccessDirectory {
  constructor(@Inject(KETO_CLIENT) private readonly keto: KetoClient) {}

  async roleOf(tenantId: TenantId, authorId: string): Promise<AuthorRole | null> {
    const tuples = await this.keto.list({
      namespace: 'Tenant',
      object: tenantId,
      subject: { namespace: 'Author', object: authorId },
    });
    return highest(this.rolesIn(tuples));
  }

  async rolesFor(tenantId: TenantId): Promise<Map<string, AuthorRole>> {
    const tuples = await this.keto.list({ namespace: 'Tenant', object: tenantId });
    const result = new Map<string, AuthorRole>();
    for (const t of tuples) {
      const role = this.roleFrom(t);
      if (!role) continue;
      const current = result.get(t.subject.object);
      if (!current || RANK[role] > RANK[current]) result.set(t.subject.object, role);
    }
    return result;
  }

  async adminOf(tenantId: TenantId): Promise<string | null> {
    const tuples = await this.keto.list({
      namespace: 'Tenant',
      object: tenantId,
      relation: 'admin',
    });
    return tuples.find(t => t.subject.namespace === 'Author')?.subject.object ?? null;
  }

  async setMemberRole(tenantId: TenantId, authorId: string, role: MemberRole): Promise<void> {
    const existing = await this.ownRoleTuples(tenantId, authorId);
    await this.keto.patch([
      ...existing.map((tuple): TupleDelta => ({ action: 'delete', tuple })),
      { action: 'insert', tuple: authorTuple(tenantId, authorId, role) },
    ]);
  }

  async appointAdmin(
    tenantId: TenantId,
    authorId: string,
  ): Promise<{ previousAdminId: string | null }> {
    const admins = await this.keto.list({
      namespace: 'Tenant',
      object: tenantId,
      relation: 'admin',
    });
    const others = admins
      .filter(t => t.subject.namespace === 'Author' && t.subject.object !== authorId)
      .map(t => t.subject.object);
    const alreadyAdmin = admins.some(t => t.subject.object === authorId);

    if (alreadyAdmin && others.length === 0) return { previousAdminId: null };

    const deltas: TupleDelta[] = [];
    for (const previous of others) {
      deltas.push({ action: 'delete', tuple: authorTuple(tenantId, previous, 'admin') });
      // The demoted admin keeps access as an editor, in the same atomic write.
      deltas.push({ action: 'insert', tuple: authorTuple(tenantId, previous, 'editor') });
    }
    for (const tuple of await this.ownRoleTuples(tenantId, authorId)) {
      deltas.push({ action: 'delete', tuple });
    }
    deltas.push({ action: 'insert', tuple: authorTuple(tenantId, authorId, 'admin') });

    await this.keto.patch(deltas);
    return { previousAdminId: others[0] ?? null };
  }

  async platformTierOf(platformAdminId: string): Promise<PlatformTier | null> {
    const tuples = await this.keto.list({
      ...PLATFORM,
      subject: { namespace: 'PlatformAdmin', object: platformAdminId },
    });
    const relations = new Set(tuples.map(t => t.relation));
    if (relations.has('super_admins')) return 'super_admin';
    if (relations.has('admins')) return 'admin';
    return null;
  }

  async platformTiers(): Promise<Map<string, PlatformTier>> {
    // KetoClient.list pages through next_page_token.
    const tuples = await this.keto.list(PLATFORM);
    const result = new Map<string, PlatformTier>();
    for (const t of tuples) {
      if (t.subject.namespace !== 'PlatformAdmin') continue;
      if (t.relation === TIER_RELATION.super_admin) result.set(t.subject.object, 'super_admin');
      else if (t.relation === TIER_RELATION.admin && !result.has(t.subject.object)) {
        result.set(t.subject.object, 'admin');
      }
    }
    return result;
  }

  async setPlatformTier(platformAdminId: string, tier: PlatformTier): Promise<void> {
    const other: PlatformTier = tier === 'super_admin' ? 'admin' : 'super_admin';
    await this.keto.patch([
      { action: 'delete', tuple: operatorTuple(platformAdminId, other) },
      { action: 'insert', tuple: operatorTuple(platformAdminId, tier) },
    ]);
  }

  async attachTenant(tenantId: TenantId): Promise<void> {
    await this.keto.put({
      namespace: 'Tenant',
      object: tenantId,
      relation: 'platform',
      subject: { namespace: 'Platform', object: PLATFORM.object },
    });
  }

  /** This author's own admin / editors / contributors tuples on the site. */
  private async ownRoleTuples(tenantId: TenantId, authorId: string): Promise<RelationTuple[]> {
    const tuples = await this.keto.list({
      namespace: 'Tenant',
      object: tenantId,
      subject: { namespace: 'Author', object: authorId },
    });
    return tuples.filter(t => ROLE_RELATIONS.includes(t.relation));
  }

  private rolesIn(tuples: RelationTuple[]): AuthorRole[] {
    return tuples.map(t => this.roleFrom(t)).filter((r): r is AuthorRole => r !== null);
  }

  private roleFrom(t: RelationTuple): AuthorRole | null {
    if (t.subject.namespace !== 'Author') return null;
    return ROLE_OF[t.relation] ?? null;
  }
}
