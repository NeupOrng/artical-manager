import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ACCESS_DIRECTORY,
  KETO_CLIENT,
  KetoAccessDirectory,
  KetoClient,
  KetoPermissionChecker,
  PERMISSION_CHECKER,
} from '@core/author';
import { HydraSiteClientRegistry, SITE_CLIENT_REGISTRY } from '@core/tenant';

/**
 * The Ory services the API calls directly. Keto — the permission authority (decided 2026-12-17) — bound once for the
 * whole app: checks (PERMISSION_CHECKER) and role reads/writes
 * (ACCESS_DIRECTORY) share one client.
 *
 * REQUIRED config. Both URLs are internal (`keto:4466` read, `keto:4467`
 * write) and never routed through Kong: the write api can grant any permission
 * to anyone.
 */
@Global()
@Module({
  providers: [
    {
      provide: KETO_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new KetoClient({
          readUrl: config.getOrThrow<string>('KETO_READ_URL').replace(/\/$/, ''),
          writeUrl: config.getOrThrow<string>('KETO_WRITE_URL').replace(/\/$/, ''),
        }),
    },
    { provide: PERMISSION_CHECKER, useClass: KetoPermissionChecker },
    { provide: ACCESS_DIRECTORY, useClass: KetoAccessDirectory },
    // Hydra admin api: creates and rotates each site's OAuth2 client. Internal
    // only (hydra:4445) — anything that reaches it can mint tokens.
    {
      provide: SITE_CLIENT_REGISTRY,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new HydraSiteClientRegistry({ adminUrl: config.getOrThrow<string>('HYDRA_ADMIN_URL') }),
    },
  ],
  exports: [KETO_CLIENT, PERMISSION_CHECKER, ACCESS_DIRECTORY, SITE_CLIENT_REGISTRY],
})
export class AccessModule {}
