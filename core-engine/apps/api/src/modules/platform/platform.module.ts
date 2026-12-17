import { Module } from '@nestjs/common';
import { AUTHOR_REPOSITORY, DrizzleAuthorRepository } from '@core/author';
import { TENANT_REPOSITORY, DrizzleTenantRepository } from '@core/tenant';
import {
  ARTICLE_OVERSIGHT_REPOSITORY,
  ARTICLE_REPOSITORY,
  DrizzleArticleOversightRepository,
  DrizzleArticleRepository,
} from '@core/article';
import { PLATFORM_ADMIN_REPOSITORY, DrizzlePlatformAdminRepository } from '@core/platform-admin';
import { PlatformAuthorsController } from './platform-authors.controller';
import { PlatformTenantsController } from './platform-tenants.controller';
import { PlatformAdminsController } from './platform-admins.controller';
import { PlatformOversightController } from './platform-oversight.controller';
import { AuthModule } from '../auth/auth.module';

/**
 * The platform operator's surface. AuthModule supplies the guards and the
 * permission checker — bound once there rather than re-declared, so there is
 * one provider set per fact. Omitting it fails at BOOT, not at request time:
 * Nest cannot resolve PrincipalGuard's dependencies and the app crash-loops.
 *
 * IDENTITY_PROVIDER, ACCESS_DIRECTORY, SITE_CLIENT_REGISTRY and
 * READERSHIP_ANALYTICS come from global modules.
 */
@Module({
  imports: [AuthModule],
  controllers: [
    PlatformAuthorsController,
    PlatformTenantsController,
    PlatformAdminsController,
    PlatformOversightController,
  ],
  providers: [
    { provide: AUTHOR_REPOSITORY, useClass: DrizzleAuthorRepository },
    { provide: TENANT_REPOSITORY, useClass: DrizzleTenantRepository },
    { provide: PLATFORM_ADMIN_REPOSITORY, useClass: DrizzlePlatformAdminRepository },
    { provide: ARTICLE_REPOSITORY, useClass: DrizzleArticleRepository },
    { provide: ARTICLE_OVERSIGHT_REPOSITORY, useClass: DrizzleArticleOversightRepository },
  ],
})
export class PlatformModule {}
