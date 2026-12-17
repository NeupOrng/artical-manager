import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildNav } from '../app/utils/nav.ts'

const labels = (me: Parameters<typeof buildNav>[0]) => buildNav(me).map(t => t.label)

test('a contributor sees dashboard and articles only', () => {
  assert.deepEqual(
    labels({ kind: 'author', permissions: ['dashboard.read', 'articles.read', 'articles.write'], platformPermissions: [] }),
    ['Dashboard', 'Articles'],
  )
})

test('a site admin gets Authors, Categories and Site settings', () => {
  assert.deepEqual(
    labels({
      kind: 'author',
      permissions: ['dashboard.read', 'articles.read', 'categories.manage', 'authors.read', 'settings.manage'],
      platformPermissions: [],
    }),
    ['Dashboard', 'Articles', 'Categories', 'Authors', 'Site settings'],
  )
})

test('an author with no role has no tabs', () => {
  assert.deepEqual(labels({ kind: 'author', permissions: [], platformPermissions: [] }), [])
})

test('an operator sees Sites and Authors but not Platform admins', () => {
  assert.deepEqual(
    labels({ kind: 'platform-admin', permissions: [], platformPermissions: ['platform.operate'] }),
    ['Sites', 'Authors'],
  )
})

test('a super admin also sees Platform admins, pointing at /platform/admins', () => {
  const nav = buildNav({
    kind: 'platform-admin',
    permissions: [],
    platformPermissions: ['platform.operate', 'platform.manage_platform_admins', 'platform.oversee_content'],
  })
  assert.deepEqual(nav.map(t => t.to), ['/sites', '/authors', '/platform/admins'])
})

test('a platform admin with no tier has no tabs', () => {
  assert.deepEqual(labels({ kind: 'platform-admin', permissions: [], platformPermissions: [] }), [])
})

test('no principal yields no tabs', () => {
  assert.deepEqual(buildNav(null), [])
})
