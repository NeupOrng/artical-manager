import { describe, it, expect } from 'vitest';
import { AccessServiceUnavailableError } from '../application/access-ports';
import { KetoClient, type RelationTuple } from './keto.client';

interface Call { url: string; init: RequestInit }

function client(respond: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchFake = (async (url: string, init: RequestInit) => {
    const call = { url, init };
    calls.push(call);
    return respond(call, calls.length);
  }) as unknown as typeof fetch;
  return {
    calls,
    keto: new KetoClient({ readUrl: 'http://read', writeUrl: 'http://write', fetch: fetchFake }),
  };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const tuple: RelationTuple = {
  namespace: 'Tenant',
  object: 't1',
  relation: 'editors',
  subject: { namespace: 'Author', object: 'a1' },
};

describe('KetoClient.check', () => {
  it('posts the subject set with an empty relation and parses allowed', async () => {
    const { keto, calls } = client(() => json({ allowed: true }));
    const allowed = await keto.check('Tenant', 't1', 'articles_publish', {
      namespace: 'Author',
      object: 'a1',
    });

    expect(allowed).toBe(true);
    expect(calls[0].url).toBe('http://read/relation-tuples/check/openapi');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      namespace: 'Tenant',
      object: 't1',
      relation: 'articles_publish',
      subject_set: { namespace: 'Author', object: 'a1', relation: '' },
    });
  });

  it('returns false when Keto says not allowed', async () => {
    const { keto } = client(() => json({ allowed: false }));
    expect(await keto.check('Tenant', 't1', 'x', { namespace: 'Author', object: 'a1' })).toBe(false);
  });
});

describe('KetoClient.list', () => {
  it('follows next_page_token across pages and skips tuples without a subject_set', async () => {
    const { keto, calls } = client((_c, n) =>
      n === 1
        ? json({
          relation_tuples: [
            { namespace: 'Tenant', object: 't1', relation: 'admin', subject_set: { namespace: 'Author', object: 'a1', relation: '' } },
            { namespace: 'Tenant', object: 't1', relation: 'admin', subject_id: 'x' },
          ],
          next_page_token: 'p2',
        })
        : json({
          relation_tuples: [
            { namespace: 'Tenant', object: 't1', relation: 'editors', subject_set: { namespace: 'Author', object: 'a2', relation: '' } },
          ],
          next_page_token: '',
        }));

    const out = await keto.list({ namespace: 'Tenant', object: 't1' });

    expect(out.map(t => `${t.relation}:${t.subject.object}`)).toEqual(['admin:a1', 'editors:a2']);
    expect(calls).toHaveLength(2);
    const first = new URL(calls[0].url);
    expect(first.searchParams.get('namespace')).toBe('Tenant');
    expect(first.searchParams.get('object')).toBe('t1');
    expect(first.searchParams.has('page_token')).toBe(false);
    expect(new URL(calls[1].url).searchParams.get('page_token')).toBe('p2');
  });

  it('sends the subject filter as a subject_set with an empty relation', async () => {
    const { keto, calls } = client(() => json({ relation_tuples: [], next_page_token: '' }));
    await keto.list({ namespace: 'Tenant', subject: { namespace: 'Author', object: 'a1' } });
    const q = new URL(calls[0].url).searchParams;
    expect(q.get('subject_set.namespace')).toBe('Author');
    expect(q.get('subject_set.object')).toBe('a1');
    expect(q.get('subject_set.relation')).toBe('');
  });
});

describe('KetoClient.patch / put', () => {
  it('sends the exact delta array to the write api', async () => {
    const { keto, calls } = client(() => new Response(null, { status: 204 }));
    await keto.patch([
      { action: 'delete', tuple },
      { action: 'insert', tuple: { ...tuple, relation: 'contributors' } },
    ]);

    expect(calls[0].url).toBe('http://write/admin/relation-tuples');
    expect(calls[0].init.method).toBe('PATCH');
    const subject_set = { namespace: 'Author', object: 'a1', relation: '' };
    expect(JSON.parse(calls[0].init.body as string)).toEqual([
      { action: 'delete', relation_tuple: { namespace: 'Tenant', object: 't1', relation: 'editors', subject_set } },
      { action: 'insert', relation_tuple: { namespace: 'Tenant', object: 't1', relation: 'contributors', subject_set } },
    ]);
  });

  it('drops a delete that an insert of the same tuple cancels (Keto applies inserts first)', async () => {
    const { keto, calls } = client(() => new Response(null, { status: 204 }));
    await keto.patch([
      { action: 'delete', tuple },
      { action: 'insert', tuple },
    ]);
    const subject_set = { namespace: 'Author', object: 'a1', relation: '' };
    expect(JSON.parse(calls[0].init.body as string)).toEqual([
      { action: 'insert', relation_tuple: { namespace: 'Tenant', object: 't1', relation: 'editors', subject_set } },
    ]);
  });

  it('makes no request for an empty patch', async () => {
    const { keto, calls } = client(() => new Response(null, { status: 204 }));
    await keto.patch([]);
    expect(calls).toHaveLength(0);
  });

  it('puts a single tuple', async () => {
    const { keto, calls } = client(() => json({}, 201));
    await keto.put(tuple);
    expect(calls[0].init.method).toBe('PUT');
    expect(calls[0].url).toBe('http://write/admin/relation-tuples');
  });
});

describe('KetoClient failures', () => {
  it('maps a 500 to AccessServiceUnavailableError without leaking tuple contents', async () => {
    const { keto } = client(() => new Response('boom', { status: 500 }));
    const error = await keto.patch([{ action: 'insert', tuple }]).catch(e => e);
    expect(error).toBeInstanceOf(AccessServiceUnavailableError);
    expect(error.message).toContain('PATCH /admin/relation-tuples');
    expect(error.message).toContain('500');
    expect(error.message).not.toContain('a1');
  });

  it('maps a timeout and a network error to AccessServiceUnavailableError', async () => {
    const timeout = client(() => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); });
    await expect(timeout.keto.list({ namespace: 'Tenant' })).rejects.toThrow(/timed out/);

    const down = client(() => { throw new TypeError('fetch failed'); });
    await expect(down.keto.check('Tenant', 't', 'p', { namespace: 'Author', object: 'a' }))
      .rejects.toBeInstanceOf(AccessServiceUnavailableError);
  });
});
