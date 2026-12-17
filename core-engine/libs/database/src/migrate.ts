import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

/**
 * Migrations run as an explicit deploy step — never automatically on API boot.
 * Two app containers starting concurrently must not race to migrate.
 * See docs/database-and-migrations.md.
 */
async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }

  // max: 1 — the migrator must not run statements across multiple connections.
  const client = postgres(url, { max: 1, onnotice: () => {} });

  try {
    await migrate(drizzle(client), {
      migrationsFolder: `${__dirname}/migrations`,
    });
    console.log('migrations applied');
    await setRuntimeRolePasswords(client);
  } finally {
    await client.end();
  }
}

/**
 * Gives the runtime roles created by 0014_row_level_security a login.
 *
 * Done here, not in the migration, so no secret is ever committed. Re-run on
 * every migrate, which makes a password rotation "change the env, re-run
 * migrate". A role whose password variable is unset is left as it is — so a
 * deploy that forgets the variable keeps the old password rather than locking
 * the API out — and that is reported, because an unset password on first
 * deploy means the API cannot connect.
 *
 * The apps connect as these roles, NOT as the migration user: the migration
 * user owns the tables (and locally is a superuser), and either bypasses RLS.
 */
async function setRuntimeRolePasswords(client: postgres.Sql): Promise<void> {
  const roles = [
    { role: 'app_tenant', env: 'DB_APP_PASSWORD' },
    { role: 'app_system', env: 'DB_SYSTEM_PASSWORD' },
  ] as const;

  for (const { role, env } of roles) {
    const password = process.env[env];
    if (!password) {
      console.warn(`${env} is not set — ${role} password left unchanged`);
      continue;
    }
    // ALTER ROLE accepts no bind parameters, so the literal is built here:
    // doubling single quotes is the complete escape for a standard string
    // literal (standard_conforming_strings is on by default since PG 9.1).
    // The value comes from the operator's own env, not from any request.
    const literal = `'${password.replace(/'/g, "''")}'`;
    await client.unsafe(`ALTER ROLE ${role} WITH LOGIN PASSWORD ${literal}`);
    console.log(`${role}: login enabled`);
  }
}

main().catch((error: unknown) => {
  console.error('migration failed:', error);
  process.exit(1);
});
