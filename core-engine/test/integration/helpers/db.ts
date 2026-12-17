/**
 * Database URLs for integration tests, derived from DATABASE_URL (the migration
 * user, which Taskfile builds from infrastructure/env/.env).
 *
 * Repository tests must connect as `app_tenant` — the role the API runs as —
 * or they run as the table owner / superuser, bypass Row-Level Security, and
 * prove nothing about isolation. `ownerUrl` is for SEEDING and for asserting
 * ground truth only.
 */
const owner
  = process.env.DATABASE_URL
    ?? 'postgres://artical:change-me-locally@localhost:5432/artical';

function asRole(role: string, passwordVar: string): string {
  const password = process.env[passwordVar];
  if (!password) {
    throw new Error(
      `${passwordVar} is not set. Run through \`task test:integration\`, which `
      + 'loads infrastructure/env/.env.',
    );
  }
  const url = new URL(owner);
  url.username = role;
  url.password = password;
  return url.toString();
}

export const ownerUrl = owner;
export const appUrl = (): string => asRole('app_tenant', 'DB_APP_PASSWORD');
export const systemUrl = (): string => asRole('app_system', 'DB_SYSTEM_PASSWORD');

/** Seeded tenant ids — libs/database/src/seed/site-tenants.ts. */
export const TECH = '0198f000-0000-7000-8000-000000000001';
export const GAMING = '0198f000-0000-7000-8000-000000000002';
