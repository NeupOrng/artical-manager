import { AccessServiceUnavailableError } from '../application/access-ports';

export const KETO_CLIENT = Symbol('KETO_CLIENT');

/** A subject set with an empty relation: `Author:<id>`, `PlatformAdmin:<id>`, `Platform:main`. */
export interface SubjectRef {
  namespace: 'Author' | 'PlatformAdmin' | 'Platform';
  object: string;
}

export interface RelationTuple {
  namespace: string;
  object: string;
  relation: string;
  subject: SubjectRef;
}

export interface TupleDelta {
  action: 'insert' | 'delete';
  tuple: RelationTuple;
}

interface WireTuple {
  namespace: string;
  object: string;
  relation: string;
  subject_set?: { namespace: string; object: string; relation: string };
}

const DEFAULT_TIMEOUT_MS = 3_000;
const PAGE_SIZE = 500;

/**
 * Thin fetch client for Ory Keto v0.12. READ api answers checks and lists; the
 * WRITE api applies patches atomically. Not a Nest provider: the app module
 * constructs it from the two URLs.
 *
 * Every failure — network, timeout, non-2xx — is an AccessServiceUnavailableError
 * naming method, path and status. Tuple contents are never put in a message.
 */
export class KetoClient {
  private readonly readUrl: string;
  private readonly writeUrl: string;
  private readonly timeoutMs: number;
  private readonly http: typeof fetch;

  constructor(opts: { readUrl: string; writeUrl: string; timeoutMs?: number; fetch?: typeof fetch }) {
    this.readUrl = opts.readUrl;
    this.writeUrl = opts.writeUrl;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.http = opts.fetch ?? fetch;
  }

  async check(
    namespace: string,
    object: string,
    permit: string,
    subject: SubjectRef,
  ): Promise<boolean> {
    const body = await this.call(this.readUrl, 'POST', '/relation-tuples/check/openapi', {
      namespace,
      object,
      relation: permit,
      subject_set: { namespace: subject.namespace, object: subject.object, relation: '' },
    }, [200]);
    return (body as { allowed?: boolean } | null)?.allowed === true;
  }

  async list(filter: {
    namespace: string;
    object?: string;
    relation?: string;
    subject?: SubjectRef;
  }): Promise<RelationTuple[]> {
    const out: RelationTuple[] = [];
    let token = '';
    do {
      const params = new URLSearchParams({ namespace: filter.namespace });
      if (filter.object !== undefined) params.set('object', filter.object);
      if (filter.relation !== undefined) params.set('relation', filter.relation);
      if (filter.subject) {
        params.set('subject_set.namespace', filter.subject.namespace);
        params.set('subject_set.object', filter.subject.object);
        params.set('subject_set.relation', '');
      }
      params.set('page_size', String(PAGE_SIZE));
      if (token) params.set('page_token', token);

      const body = (await this.call(
        this.readUrl,
        'GET',
        `/relation-tuples?${params.toString()}`,
        undefined,
        [200],
      )) as { relation_tuples?: WireTuple[]; next_page_token?: string } | null;

      for (const t of body?.relation_tuples ?? []) {
        if (!t.subject_set) continue;
        out.push({
          namespace: t.namespace,
          object: t.object,
          relation: t.relation,
          subject: {
            namespace: t.subject_set.namespace as SubjectRef['namespace'],
            object: t.subject_set.object,
          },
        });
      }
      token = body?.next_page_token ?? '';
    } while (token);
    return out;
  }

  /**
   * Applied atomically by Keto. An empty list makes no request.
   *
   * Keto applies the inserts of a patch BEFORE its deletes, so a patch that
   * deletes and inserts the SAME tuple ends with the tuple deleted, answers 204
   * and raises nothing. Callers build "delete all of X's roles, insert the new
   * one", which collides whenever the new role equals an old one. So a delete
   * that an insert in the same patch cancels is dropped here, once, for everyone.
   */
  async patch(deltas: TupleDelta[]): Promise<void> {
    const inserted = new Set(deltas.filter(d => d.action === 'insert').map(d => tupleKey(d.tuple)));
    const effective = deltas.filter(d => d.action === 'insert' || !inserted.has(tupleKey(d.tuple)));
    if (effective.length === 0) return;
    await this.call(
      this.writeUrl,
      'PATCH',
      '/admin/relation-tuples',
      effective.map(d => ({ action: d.action, relation_tuple: toWire(d.tuple) })),
      [204],
    );
  }

  async put(tuple: RelationTuple): Promise<void> {
    await this.call(this.writeUrl, 'PUT', '/admin/relation-tuples', toWire(tuple), [201]);
  }

  private async call(
    base: string,
    method: string,
    path: string,
    body: unknown,
    allow: number[],
  ): Promise<unknown> {
    const label = `${method} ${path.split('?')[0]}`;
    let res: Response;
    try {
      res = await this.http(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    }
    catch (error) {
      const cause = error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'unreachable';
      throw new AccessServiceUnavailableError(`${label} ${cause}`);
    }

    if (!allow.includes(res.status)) {
      throw new AccessServiceUnavailableError(`${label} → ${res.status}`);
    }

    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    }
    catch {
      throw new AccessServiceUnavailableError(`${label} returned invalid JSON`);
    }
  }
}

export function tupleKey(t: RelationTuple): string {
  return [t.namespace, t.object, t.relation, t.subject.namespace, t.subject.object].join('|');
}

function toWire(t: RelationTuple): WireTuple {
  return {
    namespace: t.namespace,
    object: t.object,
    relation: t.relation,
    subject_set: { namespace: t.subject.namespace, object: t.subject.object, relation: '' },
  };
}
