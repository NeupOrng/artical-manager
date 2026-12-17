import type { TenantId } from '@core/shared';
import type { Author, AuthorRole } from '../domain/author';
import type { AnyPermission } from '../domain/permissions';
import { statusOf } from '../domain/access';
import type {
  AuthorChanges,
  AuthorRepository,
  AuthorWithUsage,
  NewAuthor,
} from '../application/ports';
import type {
  AccessDirectory,
  MemberRole,
  PlatformTier,
} from '../application/access-ports';
import type {
  PermissionChecker,
  PermissionResource,
  PermissionSubject,
} from '../application/permission-ports';
import {
  IdentityConflictError,
  type IdentityProvider,
  type IdentityTraits,
  type IssuedRecoveryLink,
} from '../application/identity-ports';

/**
 * In-memory ports for application tests — no database, no Kratos, per the
 * testing convention in core-engine/CLAUDE.md. Not exported from the lib index;
 * test files import this by path.
 */

export class FakeAuthorRepository implements AuthorRepository {
  constructor(public rows: Author[] = []) {}

  async findByUsername(tenantId: TenantId, username: string): Promise<Author | null> {
    return this.rows.find(a => a.tenantId === tenantId && a.username === username) ?? null;
  }

  async findById(tenantId: TenantId, authorId: string): Promise<Author | null> {
    return this.rows.find(a => a.tenantId === tenantId && a.id === authorId) ?? null;
  }

  async findByKratosIdentityId(identityId: string): Promise<Author | null> {
    return this.rows.find(a => a.kratosIdentityId === identityId) ?? null;
  }

  async listForAdmin(tenantId: TenantId): Promise<AuthorWithUsage[]> {
    return this.rows
      .filter(a => a.tenantId === tenantId)
      .map(a => ({ ...a, status: statusOf(a), publishedCount: 0, draftCount: 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async create(tenantId: TenantId, author: NewAuthor): Promise<void> {
    this.rows.push({
      ...author,
      tenantId,
      quote: null,
      telegram: null,
      contactPublic: false,
      avatarUrl: null,
      deactivatedAt: null,
      lastSeenAt: null,
    });
  }

  async update(tenantId: TenantId, authorId: string, changes: AuthorChanges): Promise<void> {
    const row = await this.findById(tenantId, authorId);
    if (row) Object.assign(row, changes);
  }

  async setDeactivated(tenantId: TenantId, authorId: string, at: Date | null): Promise<void> {
    const row = await this.findById(tenantId, authorId);
    if (row) row.deactivatedAt = at;
  }

  async existsWithUsername(tenantId: TenantId, username: string): Promise<boolean> {
    return Boolean(await this.findByUsername(tenantId, username));
  }

  async touchLastSeen(tenantId: TenantId, authorId: string): Promise<void> {
    const row = await this.findById(tenantId, authorId);
    if (row) row.lastSeenAt = new Date();
  }
}

interface FakeIdentity {
  id: string;
  username: string;
  email: string;
  name: string;
  active: boolean;
  sessions: number;
}

/**
 * Enforces what the real identity service enforces and nothing else: usernames
 * and email addresses are unique ACROSS the whole store, not per tenant.
 */
export class FakeIdentityProvider implements IdentityProvider {
  identities: FakeIdentity[] = [];
  links: { identityId: string; expiresIn: string }[] = [];
  /** Set to make the next call of a given method fail, as an outage would. */
  failOn: Partial<Record<keyof IdentityProvider, Error>> = {};
  private sequence = 0;

  private maybeFail(method: keyof IdentityProvider) {
    const error = this.failOn[method];
    if (error) {
      delete this.failOn[method];
      throw error;
    }
  }

  async create(traits: IdentityTraits): Promise<{ identityId: string }> {
    this.maybeFail('create');
    if (this.identities.some(i => i.username === traits.username)) {
      throw new IdentityConflictError('username');
    }
    if (this.identities.some(i => i.email === traits.email)) {
      throw new IdentityConflictError('email');
    }
    const identity: FakeIdentity = {
      id: `identity-${++this.sequence}`,
      username: traits.username,
      email: traits.email,
      name: traits.name,
      active: true,
      sessions: 1,
    };
    this.identities.push(identity);
    return { identityId: identity.id };
  }

  async findByUsername(username: string): Promise<{ identityId: string; email: string } | null> {
    const found = this.identities.find(i => i.username === username);
    return found ? { identityId: found.id, email: found.email } : null;
  }

  async updateTraits(
    identityId: string,
    traits: Partial<Omit<IdentityTraits, 'username'>>,
  ): Promise<void> {
    this.maybeFail('updateTraits');
    if (traits.email && this.identities.some(i => i.email === traits.email && i.id !== identityId)) {
      throw new IdentityConflictError('email');
    }
    const identity = this.identities.find(i => i.id === identityId);
    if (identity) Object.assign(identity, traits);
  }

  async setActive(identityId: string, active: boolean): Promise<void> {
    this.maybeFail('setActive');
    const identity = this.identities.find(i => i.id === identityId);
    if (identity) identity.active = active;
  }

  async revokeSessions(identityId: string): Promise<void> {
    this.maybeFail('revokeSessions');
    const identity = this.identities.find(i => i.id === identityId);
    if (identity) identity.sessions = 0;
  }

  async issueRecoveryLink(identityId: string, expiresIn: string): Promise<IssuedRecoveryLink> {
    this.maybeFail('issueRecoveryLink');
    this.links.push({ identityId, expiresIn });
    return {
      link: `http://localhost:3001/.ory/self-service/recovery?flow=${identityId}`,
      expiresAt: new Date('2026-12-31T00:00:00Z'),
    };
  }

  async delete(identityId: string): Promise<void> {
    this.identities = this.identities.filter(i => i.id !== identityId);
  }
}

type TenantRelation = 'admin' | 'editors' | 'contributors';
const RELATION_OF: Record<AuthorRole, TenantRelation> = {
  admin: 'admin',
  editor: 'editors',
  contributor: 'contributors',
};
const ROLE_OF: Record<TenantRelation, AuthorRole> = {
  admin: 'admin',
  editors: 'editor',
  contributors: 'contributor',
};
const RANK: Record<AuthorRole, number> = { admin: 3, editor: 2, contributor: 1 };

/**
 * In-memory tuple set with the semantics of KetoAccessDirectory, including the
 * atomic swap in appointAdmin. `failOn` makes the next call of a method throw.
 */
export class FakeAccessDirectory implements AccessDirectory {
  /** `tenantId|relation|authorId` entries. */
  tuples = new Set<string>();
  tiers = new Map<string, PlatformTier>();
  attached = new Set<string>();
  failOn: Partial<Record<keyof AccessDirectory, Error>> = {};
  /** Method names in call order, so a test can assert ordering against other fakes. */
  calls: string[] = [];

  private enter(method: keyof AccessDirectory) {
    this.calls.push(method);
    const error = this.failOn[method];
    if (error) {
      delete this.failOn[method];
      throw error;
    }
  }

  private key(tenantId: TenantId, relation: TenantRelation, authorId: string) {
    return `${tenantId}|${relation}|${authorId}`;
  }

  private entries(tenantId: TenantId) {
    return [...this.tuples]
      .map(k => k.split('|') as [string, TenantRelation, string])
      .filter(([t]) => t === tenantId);
  }

  /**
   * Keto's semantics, not a kinder one: inserts first, then deletes, and a
   * delete cancelled by an insert of the same tuple is dropped.
   */
  private apply(deltas: { action: 'insert' | 'delete'; key: string }[]) {
    const inserted = new Set(deltas.filter(d => d.action === 'insert').map(d => d.key));
    for (const d of deltas) if (d.action === 'insert') this.tuples.add(d.key);
    for (const d of deltas) {
      if (d.action === 'delete' && !inserted.has(d.key)) this.tuples.delete(d.key);
    }
  }

  private ownKeys(tenantId: TenantId, authorId: string) {
    return this.entries(tenantId)
      .filter(([, , who]) => who === authorId)
      .map(([, relation, who]) => this.key(tenantId, relation, who));
  }

  /** Test setup helper: grant a role directly. */
  grant(tenantId: TenantId, authorId: string, role: AuthorRole) {
    this.tuples.add(this.key(tenantId, RELATION_OF[role], authorId));
  }

  async roleOf(tenantId: TenantId, authorId: string): Promise<AuthorRole | null> {
    this.enter('roleOf');
    return (await this.rolesFor(tenantId)).get(authorId) ?? null;
  }

  async rolesFor(tenantId: TenantId): Promise<Map<string, AuthorRole>> {
    const result = new Map<string, AuthorRole>();
    for (const [, relation, who] of this.entries(tenantId)) {
      const role = ROLE_OF[relation];
      const current = result.get(who);
      if (!current || RANK[role] > RANK[current]) result.set(who, role);
    }
    return result;
  }

  async adminOf(tenantId: TenantId): Promise<string | null> {
    this.enter('adminOf');
    return this.entries(tenantId).find(([, relation]) => relation === 'admin')?.[2] ?? null;
  }

  async setMemberRole(tenantId: TenantId, authorId: string, role: MemberRole): Promise<void> {
    this.enter('setMemberRole');
    this.apply([
      ...this.ownKeys(tenantId, authorId).map(key => ({ action: 'delete' as const, key })),
      { action: 'insert', key: this.key(tenantId, RELATION_OF[role], authorId) },
    ]);
  }

  async appointAdmin(
    tenantId: TenantId,
    authorId: string,
  ): Promise<{ previousAdminId: string | null }> {
    this.enter('appointAdmin');
    const others = this.entries(tenantId)
      .filter(([, relation, who]) => relation === 'admin' && who !== authorId)
      .map(([, , who]) => who);
    const alreadyAdmin = this.tuples.has(this.key(tenantId, 'admin', authorId));
    if (alreadyAdmin && others.length === 0) return { previousAdminId: null };

    this.apply([
      ...others.flatMap(previous => [
        { action: 'delete' as const, key: this.key(tenantId, 'admin', previous) },
        { action: 'insert' as const, key: this.key(tenantId, 'editors', previous) },
      ]),
      ...this.ownKeys(tenantId, authorId).map(key => ({ action: 'delete' as const, key })),
      { action: 'insert', key: this.key(tenantId, 'admin', authorId) },
    ]);
    return { previousAdminId: others[0] ?? null };
  }

  async platformTierOf(platformAdminId: string): Promise<PlatformTier | null> {
    this.enter('platformTierOf');
    return this.tiers.get(platformAdminId) ?? null;
  }

  async platformTiers(): Promise<Map<string, PlatformTier>> {
    this.enter('platformTiers');
    return new Map(this.tiers);
  }

  async setPlatformTier(platformAdminId: string, tier: PlatformTier): Promise<void> {
    this.enter('setPlatformTier');
    this.tiers.set(platformAdminId, tier);
  }

  async attachTenant(tenantId: TenantId): Promise<void> {
    this.enter('attachTenant');
    this.attached.add(tenantId);
  }
}

/** Allows exactly the (subject, permission, resource) triples registered with `allow`. */
export class FakePermissionChecker implements PermissionChecker {
  private readonly allowed = new Set<string>();

  allow(subject: PermissionSubject, permission: AnyPermission, resource: PermissionResource) {
    this.allowed.add(JSON.stringify([subject, permission, resource]));
  }

  async can(
    subject: PermissionSubject,
    permission: AnyPermission,
    resource: PermissionResource,
  ): Promise<boolean> {
    return this.allowed.has(JSON.stringify([subject, permission, resource]));
  }
}
