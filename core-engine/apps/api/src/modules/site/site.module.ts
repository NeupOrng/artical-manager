import { Module } from '@nestjs/common';
import { TENANT_REPOSITORY, DrizzleTenantRepository } from '@core/tenant';
import { SiteSettingsController } from './site-settings.controller';
import { AuthModule } from '../auth/auth.module';

/** A site admin's own-site settings. Guards come from AuthModule. */
@Module({
  imports: [AuthModule],
  controllers: [SiteSettingsController],
  providers: [{ provide: TENANT_REPOSITORY, useClass: DrizzleTenantRepository }],
})
export class SiteModule {}
