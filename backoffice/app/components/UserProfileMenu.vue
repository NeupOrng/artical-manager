<script setup lang="ts">
import type { Me } from '~/types/api'

/**
 * The account menu, top right on every page: who you are, the two account
 * actions Kratos offers (profile, password) as dialogs, and sign out.
 *
 * Menu-button pattern: arrow keys move, Home/End jump, Escape closes and
 * returns focus to the button, Tab or a click elsewhere closes.
 */
const props = defineProps<{ me: Me | null }>()

const open = ref(false)
const button = ref<HTMLButtonElement | null>(null)
const menu = ref<HTMLElement | null>(null)
const dialog = ref<'profile' | 'password' | null>(null)

const initial = computed(() => (props.me?.name ?? props.me?.username ?? '?').charAt(0).toUpperCase())
const context = computed(() => {
  const me = props.me
  if (!me) return null
  if (me.kind === 'platform-admin') return me.tier === 'super_admin' ? 'Super admin' : 'Platform admin'
  const role = me.role ? me.role.charAt(0).toUpperCase() + me.role.slice(1) : null
  return [role, me.tenantName].filter(Boolean).join(' · ')
})

const items = () => [...(menu.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]

async function setOpen(value: boolean, { focusButton = false, focusLast = false } = {}) {
  open.value = value
  if (value) {
    await nextTick()
    const list = items()
    ;(focusLast ? list.at(-1) : list[0])?.focus()
  }
  else if (focusButton) {
    button.value?.focus()
  }
}

function onButtonKey(e: KeyboardEvent) {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    void setOpen(true, { focusLast: e.key === 'ArrowUp' })
  }
}

function onMenuKey(e: KeyboardEvent) {
  const list = items()
  const i = list.indexOf(document.activeElement as HTMLElement)
  const go = (n: number) => { e.preventDefault(); list[(n + list.length) % list.length]?.focus() }
  if (e.key === 'ArrowDown') go(i + 1)
  else if (e.key === 'ArrowUp') go(i - 1)
  else if (e.key === 'Home') go(0)
  else if (e.key === 'End') go(list.length - 1)
  else if (e.key === 'Escape') { e.stopPropagation(); void setOpen(false, { focusButton: true }) }
  else if (e.key === 'Tab') void setOpen(false)
}

const root = ref<HTMLElement | null>(null)
const onPointerDown = (e: PointerEvent) => {
  if (open.value && !root.value?.contains(e.target as Node)) void setOpen(false)
}
onMounted(() => document.addEventListener('pointerdown', onPointerDown))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onPointerDown))

const route = useRoute()
watch(() => route.fullPath, () => { open.value = false })

function openDialog(which: 'profile' | 'password') {
  open.value = false
  dialog.value = which
}

/**
 * Kratos' browser logout is two steps: GET the logout endpoint for a
 * single-use `logout_url`, then navigate to it so the session-clearing
 * Set-Cookie lands. A 401 means already signed out — the desired end state.
 */
const signingOut = ref(false)
async function signOut() {
  signingOut.value = true
  try {
    const { logout_url: logoutUrl } = await $fetch<{ logout_url: string }>('/.ory/self-service/logout/browser')
    window.location.href = logoutUrl
  }
  catch {
    window.location.href = '/auth/login'
  }
}
</script>

<template>
  <div ref="root" class="relative">
    <button
      ref="button"
      type="button"
      class="flex items-center gap-3 rounded-full border border-border bg-bg/80 py-1 ps-1 pe-1 backdrop-blur transition-colors hover:border-border-strong hover:bg-bg-subtle sm:pe-3.5"
      :class="open && 'border-border-strong bg-bg-subtle'"
      aria-haspopup="menu"
      :aria-expanded="open"
      aria-controls="account-menu"
      :aria-label="`Account menu${me?.name ? ` for ${me.name}` : ''}`"
      @click="setOpen(!open)"
      @keydown="onButtonKey"
    >
      <span class="grid size-9 place-items-center rounded-full bg-[#365284] text-sm font-semibold text-fg" aria-hidden="true">{{ initial }}</span>
      <span class="hidden max-w-44 truncate text-[0.9375rem] font-medium sm:inline">{{ me?.name ?? me?.username }}</span>
      <AppIcon name="chevron-down" :size="14" class="hidden text-fg-muted transition-transform sm:block" :class="open && 'rotate-180'" />
    </button>

    <div
      v-if="open"
      id="account-menu"
      ref="menu"
      role="menu"
      aria-label="Account"
      class="animate-pop absolute end-0 top-[calc(100%+0.5rem)] z-30 w-72 max-w-[calc(100vw-2rem)] origin-top-right rounded-[var(--radius-lg)] border border-border-strong bg-panel-solid p-2 shadow-md"
      @keydown="onMenuKey"
    >
      <div class="mb-1 flex items-center gap-3 rounded-[var(--radius-md)] bg-bg px-3 py-3">
        <span class="grid size-10 shrink-0 place-items-center rounded-full bg-[#365284] text-[0.9375rem] font-semibold" aria-hidden="true">{{ initial }}</span>
        <div class="min-w-0 leading-snug">
          <p class="truncate font-medium">{{ me?.name }}</p>
          <p class="truncate font-mono text-xs text-fg-subtle">{{ me?.username }}</p>
          <p v-if="context" class="truncate text-xs text-fg-subtle">{{ context }}</p>
        </div>
      </div>

      <button type="button" role="menuitem" class="menu-item" @click="openDialog('profile')">
        <AppIcon name="author" :size="18" />
        <span>Edit profile<small>Name and contact email</small></span>
      </button>
      <button type="button" role="menuitem" class="menu-item" @click="openDialog('password')">
        <AppIcon name="key" :size="18" />
        <span>Change password<small>At least 12 characters</small></span>
      </button>
      <div class="mx-1 my-1 h-px bg-border" role="separator" />
      <button type="button" role="menuitem" class="menu-item danger" :disabled="signingOut" @click="signOut">
        <AppIcon name="sign-out" :size="18" />
        <span>{{ signingOut ? 'Signing out…' : 'Sign out' }}</span>
      </button>
    </div>

    <AccountDialog
      v-if="dialog"
      :group="dialog"
      @close="dialog = null; button?.focus()"
    />
  </div>
</template>

<style scoped>
.menu-item {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 0.75rem;
  border-radius: var(--radius-md);
  padding: 0.625rem 0.75rem;
  text-align: start;
  font-size: 0.875rem;
  color: var(--color-fg-muted);
  transition: background-color 0.15s, color 0.15s;
}
.menu-item:hover,
.menu-item:focus-visible {
  background: var(--color-bg-subtle);
  color: var(--color-fg);
  outline: none;
}
.menu-item small {
  display: block;
  font-size: 0.75rem;
  line-height: 1.3;
  color: var(--color-fg-subtle);
}
.menu-item.danger,
.menu-item.danger:hover,
.menu-item.danger:focus-visible {
  color: var(--color-danger);
}
.menu-item.danger:hover,
.menu-item.danger:focus-visible {
  background: var(--color-danger-surface);
}
.menu-item:disabled {
  opacity: 0.6;
}
</style>
