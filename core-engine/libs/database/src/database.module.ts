import { Global, Module, OnApplicationShutdown, OnModuleInit, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

/**
 * Connection as `app_tenant` — subject to Row-Level Security. Every tenant
 * query goes through `withTenant(db, tenantId, …)` (./tenant-scope.ts).
 */
export const DATABASE = Symbol('DATABASE');
export const DATABASE_CLIENT = Symbol('DATABASE_CLIENT');

/**
 * Connection as `app_system` — BYPASSRLS. Deliberately a SEPARATE token so every
 * use is greppable and reviewable. Allowed only in:
 *   - libs/media      MediaRepository.claimPending / reclaimStuck (worker sweep)
 *   - libs/tenant     TenantRepository.listAllWithStats (platform aggregates)
 * The system-database-usage test fails when it appears anywhere else.
 */
export const SYSTEM_DATABASE = Symbol('SYSTEM_DATABASE');
export const SYSTEM_DATABASE_CLIENT = Symbol('SYSTEM_DATABASE_CLIENT');

export type Database = PostgresJsDatabase<typeof schema>;

/**
 * The API and the worker each open their own pools. Keep the sizes independent:
 * the worker holds longer transactions during publish, and a stuck job must not
 * be able to starve the API. See docs/database-and-migrations.md.
 *
 * `APP_DATABASE_URL` and `SYSTEM_DATABASE_URL` are REQUIRED and there is no
 * fallback to `DATABASE_URL`. That variable is the migration user, which owns
 * the tables and bypasses RLS: falling back to it would boot fine and silently
 * switch database-level isolation off.
 */
@Global()
@Module({
  providers: [
    {
      provide: DATABASE_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        postgres(config.getOrThrow<string>('APP_DATABASE_URL'), {
          max: config.get<number>('DATABASE_POOL_MAX') ?? 10,
          onnotice: () => {},
        }),
    },
    {
      provide: DATABASE,
      inject: [DATABASE_CLIENT],
      useFactory: (client: postgres.Sql) => drizzle(client, { schema }),
    },
    {
      provide: SYSTEM_DATABASE_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        postgres(config.getOrThrow<string>('SYSTEM_DATABASE_URL'), {
          // Two narrow, infrequent callers. Small on purpose.
          max: 2,
          onnotice: () => {},
        }),
    },
    {
      provide: SYSTEM_DATABASE,
      inject: [SYSTEM_DATABASE_CLIENT],
      useFactory: (client: postgres.Sql) => drizzle(client, { schema }),
    },
  ],
  exports: [DATABASE, DATABASE_CLIENT, SYSTEM_DATABASE],
})
export class DatabaseModule implements OnModuleInit, OnApplicationShutdown {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly client: postgres.Sql,
    @Inject(SYSTEM_DATABASE_CLIENT) private readonly systemClient: postgres.Sql,
  ) {}

  /**
   * Refuse to boot if the tenant connection would bypass RLS.
   *
   * A superuser, a BYPASSRLS role, or the tables' owner connecting here would
   * make every policy a no-op while everything still appears to work — the
   * one failure mode no other test in the app would notice. Owner is checked
   * because FORCE ROW LEVEL SECURITY is on, but a misconfigured future table
   * might lack it.
   */
  async onModuleInit(): Promise<void> {
    const [role] = await this.client<
      { rolname: string; rolsuper: boolean; rolbypassrls: boolean; owns_articles: boolean }[]
    >`
      select r.rolname, r.rolsuper, r.rolbypassrls,
             exists (select 1 from pg_tables
                     where schemaname = 'public' and tablename = 'articles'
                       and tableowner = r.rolname) as owns_articles
      from pg_roles r where r.rolname = current_user
    `;
    if (!role || role.rolsuper || role.rolbypassrls || role.owns_articles) {
      throw new Error(
        `APP_DATABASE_URL connects as "${role?.rolname ?? '?'}", which bypasses `
        + 'Row-Level Security (superuser, BYPASSRLS, or table owner). It must be '
        + 'the app_tenant role. See core-engine/docs/tenant-isolation.md.',
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([
      this.client.end({ timeout: 5 }),
      this.systemClient.end({ timeout: 5 }),
    ]);
  }
}
