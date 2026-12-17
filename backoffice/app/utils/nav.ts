import type { IconName } from '~/components/AppIcon.vue'
import type { Me } from '~/types/api'

export interface NavItem {
  to: string
  label: string
  icon: IconName
  /** Active only on this exact path — every path starts with "/". */
  exact?: boolean
}

interface Gated extends NavItem {
  /** The permission that gates the page, as the API's controller names it. */
  needs: string
}

/**
 * Site-author tabs. Each is gated by the permission that gates the page's API
 * calls (`@RequirePermission` on the controller), not by a role rank: the role
 * ladder is the API's, and a second copy here would drift.
 */
const SITE_TABS: Gated[] = [
  { to: '/', label: 'Dashboard', icon: 'dashboard', exact: true, needs: 'dashboard.read' },
  { to: '/articles', label: 'Articles', icon: 'article', needs: 'articles.read' },
  { to: '/categories', label: 'Categories', icon: 'category', needs: 'categories.manage' },
  { to: '/authors', label: 'Authors', icon: 'author', needs: 'authors.read' },
  { to: '/site/settings', label: 'Site settings', icon: 'site', needs: 'settings.manage' },
]

/** Operator tabs, gated by `platformPermissions`. */
const PLATFORM_TABS: Gated[] = [
  { to: '/sites', label: 'Sites', icon: 'site', needs: 'platform.operate' },
  { to: '/authors', label: 'Authors', icon: 'author', needs: 'platform.operate' },
  { to: '/platform/admins', label: 'Platform admins', icon: 'author', needs: 'platform.manage_platform_admins' },
]

/**
 * Permissions → tabs. COSMETIC ONLY: the API enforces every one of these, and a
 * hidden link is not a permission check. A principal with nothing gets no tabs
 * (an author with no role has an empty permission list).
 */
export function buildNav(
  me: Pick<Me, 'kind' | 'permissions' | 'platformPermissions'> | null | undefined,
): NavItem[] {
  if (!me) return []
  const held: readonly string[] = me.kind === 'platform-admin'
    ? me.platformPermissions ?? []
    : me.permissions ?? []
  const tabs = me.kind === 'platform-admin' ? PLATFORM_TABS : SITE_TABS
  return tabs
    .filter(tab => held.includes(tab.needs))
    .map(({ needs: _needs, ...item }) => item)
}
