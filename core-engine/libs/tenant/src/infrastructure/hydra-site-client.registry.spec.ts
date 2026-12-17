import { describe, it, expect } from 'vitest';
import { HydraSiteClientRegistry } from './hydra-site-client.registry';
import { SiteCredentialsUnavailableError } from '../domain/errors';

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };

function stub(statuses: number[]) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method as string,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    });
    const status = statuses[calls.length - 1] ?? 200;
    return new Response(status === 204 ? null : '{"secret":"leak"}', { status });
  }) as unknown as typeof fetch;
  return { calls, registry: new HydraSiteClientRegistry({ adminUrl: 'http://hydra:4445/', fetch: fetchFn }) };
}

describe('HydraSiteClientRegistry', () => {
  it('create posts the exact client body', async () => {
    const { calls, registry } = stub([201]);
    const { clientSecret } = await registry.create('site-x', 'My Site');

    expect(clientSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(calls).toEqual([{
      url: 'http://hydra:4445/admin/clients',
      method: 'POST',
      body: {
        client_id: 'site-x',
        client_secret: clientSecret,
        client_name: 'My Site',
        grant_types: ['client_credentials'],
        response_types: [],
        scope: 'public.read public.views',
        token_endpoint_auth_method: 'client_secret_basic',
      },
    }]);
  });

  it('rotate PUTs the full body then revokes tokens', async () => {
    const { calls, registry } = stub([200, 204]);
    const { clientSecret } = await registry.rotateSecret('site-x', 'My Site');

    expect(calls.map(c => `${c.method} ${c.url}`)).toEqual([
      'PUT http://hydra:4445/admin/clients/site-x',
      'DELETE http://hydra:4445/admin/oauth2/tokens?client_id=site-x',
    ]);
    expect(calls[0]!.body).toMatchObject({ client_id: 'site-x', client_secret: clientSecret, client_name: 'My Site' });
  });

  it('does not revoke tokens when the PUT fails', async () => {
    const { calls, registry } = stub([500]);
    await expect(registry.rotateSecret('site-x', 'S')).rejects.toBeInstanceOf(SiteCredentialsUnavailableError);
    expect(calls).toHaveLength(1);
  });

  it('non-2xx is SiteCredentialsUnavailableError with no secret or body in the message', async () => {
    const { registry } = stub([500]);
    const err = await registry.create('site-x', 'S').then(() => { throw new Error('expected rejection'); }, (e: Error) => e);

    expect(err).toBeInstanceOf(SiteCredentialsUnavailableError);
    expect(err.message).toBe('Site credentials service unavailable: POST /admin/clients → 500');
  });

  it('409 on create is a plain programming error naming the client', async () => {
    const { registry } = stub([409]);
    const err = await registry.create('site-x', 'S').then(() => { throw new Error('expected rejection'); }, (e: Error) => e);

    expect(err).not.toBeInstanceOf(SiteCredentialsUnavailableError);
    expect(err.message).toContain('site-x');
  });

  it('network failure is SiteCredentialsUnavailableError', async () => {
    const registry = new HydraSiteClientRegistry({
      adminUrl: 'http://hydra:4445',
      fetch: (async () => { throw new Error('ECONNREFUSED secret'); }) as unknown as typeof fetch,
    });
    const err = await registry.create('site-x', 'S').then(() => { throw new Error('expected rejection'); }, (e: Error) => e);

    expect(err).toBeInstanceOf(SiteCredentialsUnavailableError);
    expect(err.message).not.toContain('ECONNREFUSED');
  });

  it('delete tolerates 404', async () => {
    const { registry } = stub([404]);
    await expect(registry.delete('site-x')).resolves.toBeUndefined();
  });
});
