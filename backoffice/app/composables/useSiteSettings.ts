import type { SiteSettings, SiteSettingsPatch } from '~/types/api'

/** The site admin's own site: name and niche label. The domain is read-only. */
export function useSiteSettings() {
  const requestFetch = useRequestFetch()

  const result = useAsyncData<SiteSettings>(
    'site-settings',
    () => requestFetch<SiteSettings>('/api/backend/site/settings'),
  )

  async function save(patch: SiteSettingsPatch): Promise<SiteSettings> {
    const saved = await $fetch<SiteSettings>('/api/backend/site/settings', {
      method: 'PATCH',
      body: patch,
    })
    await result.refresh()
    // The header shows the site name, taken from /me.
    await refreshNuxtData('me')
    return saved
  }

  return { ...result, save }
}
