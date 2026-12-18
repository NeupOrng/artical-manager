<script setup lang="ts">
import type { NavItem } from '~/utils/nav'
import type { Me } from '~/types/api'

/**
 * The application sidebar.
 *
 * ≥1024px: a full-height column, collapsible to an icon rail.
 * <1024px: an off-canvas drawer opened from the top bar's menu button.
 *
 * Which links appear is decided by utils/nav.ts from `/me` permissions —
 * COSMETIC ONLY. There is no Help & Support entry: no such page exists, and
 * a link to nowhere is a decorative button (decided 2026-12-18).
 */
const props = defineProps<{
  me: Me | null
  nav: NavItem[]
  /** Badge counts keyed by `NavItem.to`. Only what the API reports. */
  counts: Record<string, number>
}>()
const collapsed = defineModel<boolean>('collapsed', { required: true })
const open = defineModel<boolean>('open', { required: true })

const route = useRoute()
const isActive = (item: NavItem) =>
  item.exact ? route.path === item.to : route.path === item.to || route.path.startsWith(`${item.to}/`)

/** Off-canvas drawer is inert while closed, so its links are not tabbable. */
const isDrawer = ref(false)
let mq: MediaQueryList | null = null
const syncDrawer = () => { isDrawer.value = !!mq?.matches; if (!isDrawer.value) open.value = false }
onMounted(() => {
  mq = window.matchMedia('(max-width: 1023px)')
  syncDrawer()
  mq.addEventListener('change', syncDrawer)
})
onBeforeUnmount(() => mq?.removeEventListener('change', syncDrawer))

const panel = ref<HTMLElement | null>(null)
watch(open, async (isOpen) => {
  if (!isOpen) return
  await nextTick()
  panel.value?.querySelector<HTMLElement>('a[aria-current="page"], a')?.focus()
})
const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && open.value) open.value = false }
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

/** Labels hide only on the desktop rail; the drawer always shows them. */
const rail = computed(() => collapsed.value && !isDrawer.value)

const roleLabel = computed(() => {
  const me = props.me
  if (!me) return null
  if (me.kind === 'platform-admin') return me.tier === 'super_admin' ? 'Super admin' : 'Platform admin'
  return me.role ? me.role.charAt(0).toUpperCase() + me.role.slice(1) : null
})
const siteName = computed(() => (props.me?.kind === 'author' ? props.me.tenantName : 'Platform'))
</script>

<template>
  <!-- Backdrop for the drawer. -->
  <button
    v-if="open"
    type="button"
    tabindex="-1"
    aria-label="Close navigation"
    class="fixed inset-0 z-30 bg-ground/70 backdrop-blur-[2px] lg:hidden"
    @click="open = false"
  />

  <aside
    id="app-sidebar"
    ref="panel"
    :inert="isDrawer && !open ? true : undefined"
    aria-label="Main"
    class="fixed inset-y-0 start-0 z-40 flex w-[17rem] max-w-[86vw] flex-col border-e border-border bg-sidebar transition-transform duration-300 ease-out lg:sticky lg:top-0 lg:z-10 lg:h-dvh lg:max-w-none lg:translate-x-0 lg:transition-[width]"
    :class="[
      open ? 'translate-x-0 shadow-md' : '-translate-x-full',
      rail ? 'lg:w-[5.25rem]' : 'lg:w-[15rem]',
    ]"
  >
    <!-- Brand: the mark, the wordmark, and which site this is. The site is a
         label, never a switcher — an author belongs to exactly one. -->
    <div class="flex shrink-0 items-center gap-3 px-6 pb-8 pt-7" :class="rail && 'lg:justify-center lg:px-0'">
      <NuxtLink to="/" class="flex min-w-0 items-center gap-3" :aria-label="rail ? 'Artical — dashboard' : undefined">
        <svg width="34" height="34" viewBox="0 0 32 32" fill="none" aria-hidden="true" class="shrink-0">
          <defs>
            <linearGradient id="mark-fill" x1="6" y1="28" x2="28" y2="4" gradientUnits="userSpaceOnUse">
              <stop stop-color="#2560b9" />
              <stop offset="1" stop-color="#9bd7fe" />
            </linearGradient>
          </defs>
          <!-- A quill: one vane, one shaft. -->
          <path d="M27.5 3.5C18 4 10 9.5 7.2 19.4L5.5 26.5l6.8-2.3C22 21.6 28 13.6 27.5 3.5Z" fill="url(#mark-fill)" />
          <path d="M5 27.5 18.5 13.5" stroke="#041229" stroke-width="1.6" stroke-linecap="round" />
        </svg>
        <span v-if="!rail" class="min-w-0">
          <span class="block text-[1.375rem] font-semibold leading-none tracking-tight">Artical</span>
          <span v-if="siteName" class="mt-1.5 block truncate text-xs text-fg-subtle">{{ siteName }}<template v-if="roleLabel"> · {{ roleLabel }}</template></span>
        </span>
      </NuxtLink>
      <button
        type="button"
        class="ms-auto grid size-9 shrink-0 place-items-center rounded-full text-fg-muted transition-colors hover:bg-bg-subtle hover:text-fg lg:hidden"
        aria-label="Close navigation"
        @click="open = false"
      >
        <AppIcon name="close" :size="18" />
      </button>
    </div>

    <nav aria-label="Sections" class="min-h-0 flex-1 overflow-y-auto px-4">
      <ul class="grid gap-1.5">
        <li v-for="item in nav" :key="item.to">
          <NuxtLink
            :to="item.to"
            :aria-current="isActive(item) ? 'page' : undefined"
            :title="rail ? item.label : undefined"
            class="group flex h-12 items-center gap-3.5 rounded-[var(--radius-md)] px-4 text-[0.9375rem] transition-colors"
            :class="[
              isActive(item)
                ? 'bg-selected font-medium text-fg shadow-[inset_0_1px_0_rgb(170_205_255/0.08)]'
                : 'text-fg-muted hover:bg-bg-subtle hover:text-fg',
              rail && 'lg:justify-center lg:px-0',
            ]"
          >
            <AppIcon
              :name="item.icon"
              :size="20"
              :class="isActive(item) ? 'text-accent-hover' : 'text-fg-subtle transition-colors group-hover:text-fg-muted'"
            />
            <span v-if="!rail" class="truncate">{{ item.label }}</span>
            <span
              v-if="!rail && counts[item.to] !== undefined"
              class="tnum ms-auto grid h-6 min-w-6 place-items-center rounded-full bg-[rgb(140_170_220/0.18)] px-1.5 text-xs font-medium text-fg-muted"
            >{{ counts[item.to] }}</span>
            <span v-else-if="rail && counts[item.to] !== undefined" class="sr-only">{{ counts[item.to] }}</span>
          </NuxtLink>
        </li>
      </ul>
    </nav>

    <!-- Collapse to a rail: desktop only. -->
    <div class="mx-4 mb-5 hidden shrink-0 border-t border-border pt-4 lg:block">
      <button
        type="button"
        class="flex h-11 w-full items-center gap-3.5 rounded-[var(--radius-md)] px-4 text-sm text-fg-muted transition-colors hover:bg-bg-subtle hover:text-fg"
        :class="rail && 'justify-center px-0'"
        :aria-label="rail ? 'Expand sidebar' : 'Collapse sidebar'"
        :aria-pressed="collapsed"
        @click="collapsed = !collapsed"
      >
        <AppIcon name="sidebar" :size="20" class="text-fg-subtle" />
        <span v-if="!rail">Collapse</span>
      </button>
    </div>
  </aside>
</template>
