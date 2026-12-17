import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { tenants } from '../schema';

/**
 * The tenant rows the platform cannot run without, and nothing else.
 *
 * Each id MUST equal the Kong consumer `custom_id` in
 * infrastructure/kong/kong.template.yml — that is how a site's API key resolves
 * to its tenant. There is no endpoint that creates a tenant, so without these
 * rows neither site can read anything and a platform admin has no site to
 * onboard an author into.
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
  },
  gaming: {
    id: '0198f000-0000-7000-8000-000000000002',
    name: 'Gaming Site',
    domain: process.env.GAMING_SITE_DOMAIN || 'gaming-site.localhost',
    domainEnv: 'GAMING_SITE_DOMAIN',
    nicheLabel: 'gaming',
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
