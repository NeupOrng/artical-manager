import type {
  InvitePlatformAdminInput,
  InviteLink,
  InvitedPlatformAdmin,
  PlatformAdmin,
  PlatformAdminList,
  PlatformTier,
} from '~/types/api'

/**
 * Platform admins — the operators themselves. Super admin only; the API
 * refuses anyone else and the page hides the nav link by permission.
 */
export function usePlatformAdmins() {
  const requestFetch = useRequestFetch()

  const { data, refresh, ...rest } = useAsyncData<PlatformAdminList>(
    'platform-admins',
    () => requestFetch<PlatformAdminList>('/api/backend/platform/admins'),
  )

  const admins = computed<PlatformAdmin[]>(() => data.value?.data ?? [])

  const url = (id: string, action = '') => `/api/backend/platform/admins/${id}${action}`

  async function invite(input: InvitePlatformAdminInput): Promise<InvitedPlatformAdmin> {
    const created = await $fetch<InvitedPlatformAdmin>('/api/backend/platform/admins', {
      method: 'POST',
      body: input,
    })
    await refresh()
    return created
  }

  async function changeTier(id: string, tier: PlatformTier): Promise<void> {
    await $fetch(url(id), { method: 'PATCH', body: { tier } })
    await refresh()
  }

  async function deactivate(id: string): Promise<void> {
    await $fetch(url(id, '/deactivate'), { method: 'POST' })
    await refresh()
  }

  async function reactivate(id: string): Promise<void> {
    await $fetch(url(id, '/reactivate'), { method: 'POST' })
    await refresh()
  }

  /** Returned, never stored — the API cannot produce the same link twice. */
  async function reissue(id: string): Promise<InviteLink> {
    return await $fetch<InviteLink>(url(id, '/invite-link'), { method: 'POST' })
  }

  return { admins, data, refresh, ...rest, invite, changeTier, deactivate, reactivate, reissue }
}
