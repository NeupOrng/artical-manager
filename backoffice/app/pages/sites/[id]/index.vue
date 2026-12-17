<script setup lang="ts">
/**
 * One site, for a platform operator. Five tabs; the Content tab exists only for
 * principals holding `platform.oversee_content`. The API enforces every one of
 * them regardless, and each tab handles a 403 on its own.
 */
const route = useRoute()
const router = useRouter()
const siteId = computed(() => route.params.id as string)

const { data: me } = await useMe()
const { site, listStatus, listError, refreshList } = usePlatformSite(siteId)

const mayOversee = computed(() => me.value?.platformPermissions?.includes('platform.oversee_content') ?? false)

const TABS = computed(() => [
  { key: 'settings', label: 'Settings' },
  { key: 'credentials', label: 'Credentials' },
  { key: 'admin', label: 'Site admin' },
  { key: 'people', label: 'People' },
  ...(mayOversee.value ? [{ key: 'content', label: 'Content' }] : []),
])

/** In the URL so a tab is linkable and survives a refresh. */
const tab = computed(() => {
  const q = route.query.tab as string | undefined
  return TABS.value.some(t => t.key === q) ? q! : 'settings'
})
const setTab = (key: string) => router.replace({ query: { ...route.query, tab: key } })

useHead({ title: computed(() => `${site.value?.name ?? 'Site'} · Artical`) })
</script>

<template>
  <div>
    <NuxtLink
      to="/sites"
      class="text-[0.8125rem] text-fg-muted underline-offset-2 transition-colors hover:text-accent hover:underline"
    >
      ← All sites
    </NuxtLink>

    <div v-if="listStatus === 'pending' && !site" class="mt-4 h-24 animate-pulse rounded-lg border border-border bg-bg-sunken" />

    <LoadFailure v-else-if="listError" class="mt-4" what="this site" :error="listError" @retry="refreshList()" />

    <div
      v-else-if="!site"
      class="mt-4 rounded-lg border border-dashed border-border-strong bg-panel px-6 py-12 text-center"
    >
      <p class="text-[0.8125rem] font-medium">
        This site does not exist
      </p>
    </div>

    <template v-else>
      <header class="mt-4">
        <h1 class="text-xl font-semibold">
          {{ site.name }}
        </h1>
        <p class="mt-1 text-[0.8125rem] text-fg-muted">
          <span class="font-mono text-xs">{{ site.domain }}</span> · {{ site.nicheLabel }}
          <span
            v-if="!site.admin"
            class="ms-2 rounded-full border border-border bg-draft-surface px-2 py-0.5 text-xs font-medium text-draft"
          >
            No admin
          </span>
        </p>
      </header>

      <div class="mt-6 flex w-fit max-w-full overflow-x-auto rounded-md border border-border bg-panel p-0.5" role="tablist">
        <button
          v-for="t in TABS"
          :key="t.key"
          type="button"
          role="tab"
          :aria-selected="tab === t.key"
          class="whitespace-nowrap rounded px-2.5 py-1 text-[0.8125rem] transition-colors"
          :class="tab === t.key ? 'bg-bg-sunken font-medium text-fg' : 'text-fg-muted hover:text-fg'"
          @click="setTab(t.key)"
        >
          {{ t.label }}
        </button>
      </div>

      <div class="mt-6" role="tabpanel">
        <SiteSettingsTab v-if="tab === 'settings'" :site-id="siteId" />
        <SiteCredentialsTab v-else-if="tab === 'credentials'" :site-id="siteId" />
        <SiteAdminTab v-else-if="tab === 'admin'" :site-id="siteId" />
        <SitePeopleTab v-else-if="tab === 'people'" :site-id="siteId" />
        <SiteContentTab v-else-if="tab === 'content'" :site-id="siteId" />
      </div>
    </template>
  </div>
</template>
