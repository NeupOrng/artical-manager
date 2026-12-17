import postgres from 'postgres';
import { adminsOf, attachTenant, grantSuperAdmin, rolesOf, setSeedRole, type SeedRole } from './keto';

/**
 * One-off, idempotent: copy roles that predate Keto into Keto.
 *
 * Keto became the role authority on 2026-12-17 (migration 0015 made
 * `authors.role` nullable and unused). This reads that deprecated column ONE
 * last time — the only code allowed to — and writes:
 *
 *   Tenant:<id>#platform@Platform:main        for every tenant
 *   Platform:main#super_admins@PlatformAdmin  for every ACTIVE platform admin
 *                                             (before tiers existed, every
 *                                             operator had full rights)
 *   Tenant:<id>#<role>@Author:<id>            for every author with a role
 *
 * SAFE TO RE-RUN. An author who already holds any role in Keto is skipped: Keto
 * is the authority now, so a role changed in the backoffice is never
 * overwritten by the stale column. A tenant that already has an admin in Keto
 * gets no second one; extra legacy admins become editors (one admin per site).
 *
 * Runs as the migration user (DATABASE_URL), which can read every tenant. Must
 * run in production BEFORE the release that drops `authors.role`.
 */
async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }
  const sql = postgres(url, { max: 1, onnotice: () => {} });

  try {
    const tenants = await sql<{ id: string; name: string }[]>`select id, name from tenants order by name`;
    for (const t of tenants) {
      await attachTenant(t.id);
      console.log(`tenant      ${t.name.padEnd(18)} attached to Platform:main`);
    }

    const admins = await sql<{ id: string; username: string }[]>`
      select id, username from platform_admins where is_active order by created_at
    `;
    for (const a of admins) {
      await grantSuperAdmin(a.id);
      console.log(`operator    ${a.username.padEnd(18)} super_admins`);
    }

    // Oldest admin first, so when a legacy tenant had several, the longest
    // serving one keeps the role.
    const authors = await sql<{ id: string; tenant_id: string; username: string | null; role: SeedRole | null }[]>`
      select id, tenant_id, username, role from authors
      where role is not null
      order by tenant_id, (role = 'admin') desc, created_at
    `;

    let copied = 0;
    let skipped = 0;
    for (const a of authors) {
      const label = (a.username ?? a.id).padEnd(18);
      if ((await rolesOf(a.tenant_id, a.id)).length > 0) {
        skipped += 1;
        continue;
      }
      let role = a.role!;
      if (role === 'admin' && (await adminsOf(a.tenant_id)).length > 0) {
        console.warn(`author      ${label} legacy admin, but the site already has one → editor`);
        role = 'editor';
      }
      await setSeedRole(a.tenant_id, a.id, role);
      copied += 1;
      console.log(`author      ${label} ${role}`);
    }

    console.log(`\nbackfill done — ${copied} role(s) copied, ${skipped} already in Keto`);
  }
  finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error('keto backfill failed:', error);
  process.exit(1);
});
