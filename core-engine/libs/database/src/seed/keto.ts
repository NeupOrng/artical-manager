/**
 * Minimal Keto WRITE-api helper for seeds and the backfill. Standalone on
 * purpose: libs/database sits below libs/author and must not import it. The
 * application's own adapter is libs/author/src/infrastructure/keto.client.ts.
 *
 * Model: infrastructure/ory/keto/namespaces.keto.ts.
 */

const writeUrl = (process.env.KETO_WRITE_URL ?? 'http://localhost:4467').replace(/\/$/, '');
const readUrl = (process.env.KETO_READ_URL ?? 'http://localhost:4466').replace(/\/$/, '');

export type SeedRole = 'admin' | 'editor' | 'contributor';

const RELATION: Record<SeedRole, string> = {
  admin: 'admin',
  editor: 'editors',
  contributor: 'contributors',
};

interface Tuple {
  namespace: string;
  object: string;
  relation: string;
  subject_set: { namespace: string; object: string; relation: '' };
}

const tuple = (
  namespace: string, object: string, relation: string,
  subjectNs: string, subjectId: string,
): Tuple => ({
  namespace, object, relation,
  subject_set: { namespace: subjectNs, object: subjectId, relation: '' },
});

async function call(method: string, url: string, body?: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
  }
  catch (error) {
    throw new Error(
      `Keto unreachable at ${url} (${(error as Error).message}). Is the stack up? `
      + 'Set KETO_WRITE_URL / KETO_READ_URL when not running against localhost.',
    );
  }
  if (!res.ok) throw new Error(`Keto ${method} ${new URL(url).pathname} → ${res.status}: ${await res.text()}`);
  return res;
}

export async function putTuple(t: Tuple): Promise<void> {
  await call('PUT', `${writeUrl}/admin/relation-tuples`, t);
}

/** Tenant:<id>#platform@Platform:main — every site hangs off the one platform. */
export async function attachTenant(tenantId: string): Promise<void> {
  await putTuple(tuple('Tenant', tenantId, 'platform', 'Platform', 'main'));
}

export async function grantSuperAdmin(platformAdminId: string): Promise<void> {
  await putTuple(tuple('Platform', 'main', 'super_admins', 'PlatformAdmin', platformAdminId));
}

/** Role relations an author currently holds on a tenant. */
export async function rolesOf(tenantId: string, authorId: string): Promise<string[]> {
  const q = new URLSearchParams({
    namespace: 'Tenant',
    object: tenantId,
    'subject_set.namespace': 'Author',
    'subject_set.object': authorId,
    'subject_set.relation': '',
  });
  const res = await call('GET', `${readUrl}/relation-tuples?${q}`);
  const body = await res.json() as { relation_tuples: { relation: string }[] };
  return body.relation_tuples.map(t => t.relation);
}

/** Every author holding `admin` on a tenant. */
export async function adminsOf(tenantId: string): Promise<string[]> {
  const q = new URLSearchParams({ namespace: 'Tenant', object: tenantId, relation: 'admin' });
  const res = await call('GET', `${readUrl}/relation-tuples?${q}`);
  const body = await res.json() as { relation_tuples: { subject_set?: { object: string } }[] };
  return body.relation_tuples.flatMap(t => (t.subject_set ? [t.subject_set.object] : []));
}

/**
 * Set an author's role EXACTLY (fixtures are reset to their documented role on
 * every run). One atomic patch: their other role tuples go, the new one goes in.
 * For 'admin', any OTHER admin of the tenant is demoted to editor in the same
 * patch, so the one-admin-per-site rule holds after seeding too.
 */
export async function setSeedRole(tenantId: string, authorId: string, role: SeedRole): Promise<void> {
  const deltas: { action: 'insert' | 'delete'; relation_tuple: Tuple }[] = [];
  // NEVER delete the tuple this patch inserts. Keto v0.12 applies a patch's
  // inserts BEFORE its deletes, so [delete T, insert T] ends with T deleted —
  // 204, no error, role silently gone. Verified 2026-12-17.
  for (const rel of Object.values(RELATION)) {
    if (rel === RELATION[role]) continue;
    deltas.push({ action: 'delete', relation_tuple: tuple('Tenant', tenantId, rel, 'Author', authorId) });
  }
  if (role === 'admin') {
    for (const other of await adminsOf(tenantId)) {
      if (other === authorId) continue;
      deltas.push({ action: 'delete', relation_tuple: tuple('Tenant', tenantId, 'admin', 'Author', other) });
      deltas.push({ action: 'insert', relation_tuple: tuple('Tenant', tenantId, 'editors', 'Author', other) });
    }
  }
  deltas.push({ action: 'insert', relation_tuple: tuple('Tenant', tenantId, RELATION[role], 'Author', authorId) });
  await call('PATCH', `${writeUrl}/admin/relation-tuples`, deltas);
}
