import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import {
  PERMISSION_KEY,
  PLATFORM_PERMISSION_KEY,
  SITE_PERMISSION_KEY,
} from '../../common/decorators/permissions.decorator';
import { PlatformTenantsController } from './platform-tenants.controller';
import { PlatformAdminsController } from './platform-admins.controller';
import { PlatformOversightController } from './platform-oversight.controller';
import { SiteSettingsController } from '../site/site-settings.controller';

type Guard = { platform?: string; site?: string; tenant?: string };

function metaOf(controller: { prototype: object }, handler: string): Guard {
  const fn = (controller.prototype as Record<string, object>)[handler]!;
  const site = Reflect.getMetadata(SITE_PERMISSION_KEY, fn) as { permission: string; param: string } | undefined;
  if (site) expect(site.param).toBe('tenantId');
  return {
    platform: Reflect.getMetadata(PLATFORM_PERMISSION_KEY, fn),
    site: site?.permission,
    tenant: Reflect.getMetadata(PERMISSION_KEY, fn),
  };
}

describe('permission metadata', () => {
  it('PlatformTenantsController', () => {
    const c = PlatformTenantsController;
    expect(metaOf(c, 'list')).toEqual({ platform: 'platform.operate' });
    expect(metaOf(c, 'create')).toEqual({ platform: 'platform.operate' });
    expect(metaOf(c, 'update')).toEqual({ site: 'site.edit_domain' });
    expect(metaOf(c, 'regenerate')).toEqual({ site: 'site.manage_credentials' });
    expect(metaOf(c, 'appointAdmin')).toEqual({ site: 'site.appoint_admin' });
  });

  it('PlatformAdminsController', () => {
    const c = PlatformAdminsController;
    for (const h of ['list', 'invite', 'changeTier', 'deactivate', 'reactivate', 'reissue']) {
      expect(metaOf(c, h)).toEqual({ platform: 'platform.manage_platform_admins' });
    }
  });

  it('PlatformOversightController', () => {
    const c = PlatformOversightController;
    for (const h of ['list', 'detail', 'dashboard']) {
      expect(metaOf(c, h)).toEqual({ site: 'site.oversee' });
    }
    for (const h of ['forceDraft', 'remove']) {
      expect(metaOf(c, h)).toEqual({ site: 'site.moderate' });
    }
  });

  it('SiteSettingsController', () => {
    expect(metaOf(SiteSettingsController, 'get')).toEqual({ tenant: 'settings.manage' });
    expect(metaOf(SiteSettingsController, 'update')).toEqual({ tenant: 'settings.manage' });
  });

  it('new controllers carry no class-level default', () => {
    for (const c of [PlatformTenantsController, PlatformAdminsController, PlatformOversightController]) {
      expect(Reflect.getMetadata(PLATFORM_PERMISSION_KEY, c)).toBeUndefined();
    }
  });
});
