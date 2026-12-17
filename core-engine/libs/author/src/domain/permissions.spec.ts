import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  PERMISSIONS,
  PLATFORM_PERMISSIONS,
  SITE_OPERATOR_PERMISSIONS,
  ketoPermit,
  type AnyPermission,
} from './permissions';

describe('ketoPermit', () => {
  it('maps tenant permissions by replacing the dot', () => {
    expect(ketoPermit('articles.publish')).toEqual({ namespace: 'Tenant', permit: 'articles_publish' });
    expect(ketoPermit('settings.manage')).toEqual({ namespace: 'Tenant', permit: 'settings_manage' });
  });

  it('maps site.* to a Tenant permit with the prefix dropped', () => {
    expect(ketoPermit('site.oversee')).toEqual({ namespace: 'Tenant', permit: 'oversee' });
    expect(ketoPermit('site.edit_domain')).toEqual({ namespace: 'Tenant', permit: 'edit_domain' });
  });

  it('maps platform.* to a Platform permit with the prefix dropped', () => {
    expect(ketoPermit('platform.operate')).toEqual({ namespace: 'Platform', permit: 'operate' });
    expect(ketoPermit('platform.manage_platform_admins')).toEqual({
      namespace: 'Platform',
      permit: 'manage_platform_admins',
    });
  });

  it('only produces permits that exist in the Keto OPL file (drift guard)', () => {
    const opl = readFileSync(
      resolve(__dirname, '../../../../../infrastructure/ory/keto/namespaces.keto.ts'),
      'utf8',
    );
    const all: AnyPermission[] = [
      ...PERMISSIONS,
      ...SITE_OPERATOR_PERMISSIONS,
      ...PLATFORM_PERMISSIONS,
    ];
    const missing = all
      .map(p => ({ p, ...ketoPermit(p) }))
      .filter(({ permit }) => !new RegExp(`\\b${permit}:`).test(opl))
      .map(({ p, permit }) => `${p} -> ${permit}`);
    expect(missing).toEqual([]);
  });
});
