import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { tenants } from '../schema';
import { attachTenant } from './keto';
import { upsertSiteClient } from './hydra';

/**
 * The tenant rows the platform cannot run without, and nothing else.
 *
 * LOCAL DEV ONLY: when `secretEnv` is set, the site also gets a Hydra OAuth2
 * client with a fixed id (`clientId` below), which the integration tests and the
 * local site containers use. Production sets no such secret: every site's
 * client is generated from the backoffice (Credentials → Generate), so this
 * creates none there.
 *
 * A bootstrap step, like db:seed:admin — not demo content. It inserts no
 * categories, authors or articles; site admins create those in the backoffice.
 * Idempotent: re-running never duplicates a tenant.
 *
 * The demo seed (index.ts) builds on these same identities.
 *
 * Domains: TECH_SITE_DOMAIN / GAMING_SITE_DOMAIN when set (production), else
 * local placeholders. Analytics provisioning matches a site to its Umami
 * website by this domain, so set the real ones BEFORE `deploy.sh --bootstrap`.
 * When the variable is set, an existing row's domain is updated to it; nothing
 * else about an existing row is ever touched.
 */
export const SITE_TENANTS = {
  technology: {
    id: '0198f000-0000-7000-8000-000000000001',
    name: 'Technology Site',
    domain: process.env.TECH_SITE_DOMAIN || 'technology-site.localhost',
    domainEnv: 'TECH_SITE_DOMAIN',
    nicheLabel: 'technology',
    clientId: 'site-technology',
    secretEnv: 'TECH_SITE_CLIENT_SECRET',
  },
  gaming: {
    id: '0198f000-0000-7000-8000-000000000002',
    name: 'Gaming Site',
    domain: process.env.GAMING_SITE_DOMAIN || 'gaming-site.localhost',
    domainEnv: 'GAMING_SITE_DOMAIN',
    nicheLabel: 'gaming',
    clientId: 'site-gaming',
    secretEnv: 'GAMING_SITE_CLIENT_SECRET',
  },
} as const;

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }

  const client = postgres(url, { max: 1, onnotice: () => {} });
  const db = drizzle(client);
  try {
    for (const t of Object.values(SITE_TENANTS)) {
      const inserted = await db
        .insert(tenants)
        .values({ id: t.id, name: t.name, domain: t.domain, nicheLabel: t.nicheLabel })
        .onConflictDoNothing()
        .returning({ id: tenants.id });
      if (inserted.length === 0 && process.env[t.domainEnv]) {
        await db.update(tenants).set({ domain: t.domain }).where(eq(tenants.id, t.id));
      }
      // Keto: every site hangs off Platform:main, which is how operator
      // permissions reach it (namespaces.keto.ts). Idempotent.
      await attachTenant(t.id);
      // Hydra: the site's client. Skipped (with a warning) when the secret is
      // unset, so a dev without site secrets can still seed; the site then
      // simply cannot read until it is set and this re-runs.
      const secret = process.env[t.secretEnv];
      if (secret) {
        const outcome = await upsertSiteClient(t.clientId, secret, t.name);
        await db.update(tenants).set({ hydraClientId: t.clientId }).where(eq(tenants.id, t.id));
        console.log(`hydra    ${t.clientId} ${outcome}`);
      }
      else {
        console.log(`no client ${t.name} — generate it in the backoffice (Credentials)`);
      }
      const verb = inserted.length ? 'created' : 'kept   ';
      console.log(`${verb}  ${t.name.padEnd(16)} ${t.id}  ${t.domain}`);
    }
  } finally {
    await client.end();
  }
}

// Run only when executed directly — index.ts imports SITE_TENANTS from here.
if (process.argv[1]?.endsWith('site-tenants.ts')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
