<script setup lang="ts">
/**
 * The signed-in shell: sidebar (drawer below 1024px), a slim top bar with the
 * account menu, and the page.
 *
 * Navigation still comes from the permissions `/me` reports (utils/nav.ts) —
 * COSMETIC ONLY; the API enforces every one of them.
 */
const route = useRoute()
const { data: me } = await useMe()
const nav = computed(() => buildNav(me.value))

/**
 * The article count beside "Articles". Only for site authors, and only from
 * the dashboard summary the API already computes — never a client-side tally.
 */
// Same key as the dashboard page, so on `/` this is one request, not two.
// Operators have no site dashboard, so it is not fetched for them at all.
const summary = me.value?.kind === 'author' ? await useDashboard() : null
const dashboard = summary?.data ?? ref(null)
// A count is only worth showing if it is current: refetch after each
// navigation (creating or deleting an article happens on other pages).
watch(() => route.path, () => { void summary?.refresh() })
const counts = computed((): Record<string, number> =>
  dashboard.value?.kind === 'author' ? { '/articles': dashboard.value.articles.total } : {})

// Collapsed rail on desktop, remembered in a cookie so SSR renders it right.
const collapsedCookie = useCookie<'1' | null>('artical_nav_collapsed', { sameSite: 'lax', maxAge: 60 * 60 * 24 * 365 })
const collapsed = computed({
  get: () => collapsedCookie.value === '1',
  set: (v: boolean) => { collapsedCookie.value = v ? '1' : null },
})

// Drawer below 1024px.
const drawerOpen = ref(false)
watch(() => route.fullPath, () => { drawerOpen.value = false })

/** Hairline under the top bar only once content scrolls beneath it. */
const scrolled = ref(false)
const onScroll = () => { scrolled.value = window.scrollY > 4 }
onMounted(() => {
  onScroll()
  window.addEventListener('scroll', onScroll, { passive: true })
})
onBeforeUnmount(() => window.removeEventListener('scroll', onScroll))

usePointerLight()

</script>

<template>
  <!--
    `--header-h` is published for anything that sticks below the top bar (the
    editor toolbar): 4rem, 4.5rem from 1024px — matching the bar's h-16 /
    lg:h-[4.5rem]. Set in CSS so SSR gets it right before hydration.
  -->
  <div class="min-h-dvh [--header-h:4rem] lg:flex lg:[--header-h:4.5rem]">
    <div class="pointer-light" aria-hidden="true" />

    <AppSidebar
      v-model:collapsed="collapsed"
      v-model:open="drawerOpen"
      :me="me ?? null"
      :nav="nav"
      :counts="counts"
    />

    <div class="relative z-[1] min-w-0 flex-1 overflow-x-clip">
      <div class="backdrop-arc" aria-hidden="true" />
      <header
        class="sticky top-0 z-20 flex h-16 items-center gap-3 border-b px-4 backdrop-blur-xl transition-colors sm:px-6 lg:h-[4.5rem] lg:px-8"
        :class="scrolled ? 'border-border bg-ground/70' : 'border-transparent'"
      >
        <button
          type="button"
          class="grid size-10 place-items-center rounded-full border border-border text-fg transition-colors hover:border-border-strong hover:bg-bg-sunken lg:hidden"
          aria-label="Open navigation"
          aria-controls="app-sidebar"
          :aria-expanded="drawerOpen"
          @click="drawerOpen = true"
        >
          <AppIcon name="menu" :size="18" />
        </button>
        <NuxtLink to="/" class="text-[0.9375rem] font-semibold tracking-tight lg:hidden">
          Artical
        </NuxtLink>
        <span
          v-if="me?.kind === 'author' && me.tenantName"
          class="hidden min-w-0 truncate text-[0.8125rem] text-fg-muted sm:inline lg:hidden"
        >{{ me.tenantName }}</span>

        <div class="ms-auto">
          <UserProfileMenu :me="me ?? null" />
        </div>
      </header>

      <main class="relative mx-auto w-full max-w-[1400px] px-4 pb-14 sm:px-6 lg:px-8">
        <slot />
      </main>
    </div>
  </div>
</template>
