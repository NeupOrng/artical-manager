<script setup lang="ts">
import type { InvitePlatformAdminInput, InviteLink, PlatformAdmin, PlatformTier } from '~/types/api'

/**
 * The operators themselves. Super admin only (`platform.manage_platform_admins`).
 * Rules — last super admin, self-modification — are the API's; this page maps
 * the codes to the row they happened on.
 */
const { data: me } = await useMe()
const { parse } = useApiError()
const { relative } = useRelativeTime()
const { admins, status, error, refresh, invite, changeTier, deactivate, reactivate, reissue } = usePlatformAdmins()

const TIERS: { value: PlatformTier, label: string, hint: string }[] = [
  { value: 'admin', label: 'Operator', hint: 'Creates sites, appoints site admins, onboards people.' },
  { value: 'super_admin', label: 'Super admin', hint: 'Everything an operator can do, plus managing platform admins and moderating any site\'s articles.' },
]
const tierLabel = (tier: PlatformTier | null) =>
  TIERS.find(t => t.value === tier)?.label ?? 'No access'

// ── Invite ──────────────────────────────────────────────────────────────────

const inviting = ref(false)
const submitting = ref(false)
const form = reactive<InvitePlatformAdminInput>({ username: '', name: '', email: '', tier: 'admin' })
const formError = ref<string | null>(null)
const issued = ref<{ who: string, link: InviteLink } | null>(null)

async function submitInvite() {
  submitting.value = true
  formError.value = null
  try {
    const created = await invite({ ...form })
    issued.value = { who: created.admin.name, link: created.invite }
    inviting.value = false
    form.username = form.name = form.email = ''
    form.tier = 'admin'
  }
  catch (e) {
    formError.value = parse(e).message
  }
  finally {
    submitting.value = false
  }
}

// ── Row actions ─────────────────────────────────────────────────────────────

const busyId = ref<string | null>(null)
/** Inline, per row: an error shown at the top of the page is an error about nothing. */
const rowErrors = reactive<Record<string, string | undefined>>({})

async function run(admin: PlatformAdmin, action: () => Promise<unknown>) {
  busyId.value = admin.id
  rowErrors[admin.id] = undefined
  try {
    await action()
  }
  catch (e) {
    const { code, message } = parse(e)
    rowErrors[admin.id] = code === 'LAST_SUPER_ADMIN'
      ? `${message} Appoint another super admin first.`
      : message
    // A failed change leaves a <select> showing the value that was refused.
    await refresh()
  }
  finally {
    busyId.value = null
  }
}

const isSelf = (admin: PlatformAdmin) => admin.id === me.value?.id

function onTier(admin: PlatformAdmin, tier: PlatformTier) {
  if (tier === admin.tier) return
  return run(admin, () => changeTier(admin.id, tier))
}

async function newLink(admin: PlatformAdmin) {
  await run(admin, async () => {
    issued.value = { who: admin.name, link: await reissue(admin.id) }
  })
}

useHead({ title: 'Platform admins · Artical' })
</script>

<template>
  <div>
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-xl font-semibold">
          Platform admins
        </h1>
        <p class="mt-1 text-[0.8125rem] text-fg-muted">
          The people who run the platform. They have no tenant of their own.
        </p>
      </div>
      <button
        type="button"
        class="rounded-md bg-accent px-3 py-2 text-[0.8125rem] font-medium text-accent-fg transition-colors hover:bg-accent-hover"
        @click="inviting = !inviting"
      >
        {{ inviting ? 'Cancel' : 'Invite a platform admin' }}
      </button>
    </header>

    <InviteLinkPanel
      v-if="issued"
      class="mt-6"
      :who="issued.who"
      :invite="issued.link"
      @dismiss="issued = null"
    />

    <section v-if="inviting" class="mt-6 rounded-lg border border-border bg-panel p-4">
      <form class="grid gap-4 sm:grid-cols-2" @submit.prevent="submitInvite">
        <p v-if="formError" class="text-[0.8125rem] text-danger sm:col-span-2" role="alert">
          {{ formError }}
        </p>
        <label class="block">
          <span class="text-[0.8125rem] font-medium">Name</span>
          <input
            v-model="form.name" required maxlength="120"
            class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
          >
        </label>
        <label class="block">
          <span class="text-[0.8125rem] font-medium">Username</span>
          <input
            v-model="form.username" required minlength="3" maxlength="64"
            class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
          >
          <span class="mt-1 block text-xs text-fg-subtle">Their sign-in name. Cannot be changed later.</span>
        </label>
        <label class="block">
          <span class="text-[0.8125rem] font-medium">Email</span>
          <input
            v-model="form.email" type="email" required maxlength="254"
            class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
          >
        </label>
        <label class="block">
          <span class="text-[0.8125rem] font-medium">Access</span>
          <select
            v-model="form.tier"
            class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
          >
            <option v-for="t in TIERS" :key="t.value" :value="t.value">
              {{ t.label }}
            </option>
          </select>
          <span class="mt-1 block text-xs text-fg-subtle">{{ TIERS.find(t => t.value === form.tier)?.hint }}</span>
        </label>
        <div class="sm:col-span-2">
          <button
            type="submit"
            class="rounded-md bg-accent px-3 py-2 text-[0.8125rem] font-medium text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-50"
            :disabled="submitting"
          >
            {{ submitting ? 'Adding…' : 'Add and get link' }}
          </button>
        </div>
      </form>
    </section>

    <div class="mt-6">
      <div v-if="status === 'pending' && !admins.length" class="animate-pulse space-y-2">
        <div v-for="n in 3" :key="n" class="h-12 rounded-md border border-border bg-panel" />
      </div>

      <LoadFailure v-else-if="error" what="the platform admins" :error="error" @retry="refresh()" />

      <p v-else-if="!admins.length" class="rounded-lg border border-dashed border-border-strong bg-panel px-6 py-12 text-center text-[0.8125rem] text-fg-muted">
        No platform admins yet.
      </p>

      <ul v-else class="divide-y divide-border rounded-lg border border-border bg-panel">
        <li
          v-for="admin in admins"
          :key="admin.id"
          class="flex flex-wrap items-start justify-between gap-4 px-4 py-3.5"
          :class="{ 'opacity-60': !admin.isActive }"
        >
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-medium">{{ admin.name }}</span>
              <span class="rounded-full border border-border px-2 py-0.5 text-xs text-fg-muted">
                {{ admin.isActive ? 'Active' : 'Deactivated' }}
              </span>
              <span v-if="isSelf(admin)" class="text-xs text-fg-subtle">You</span>
            </div>
            <p class="mt-0.5 text-[0.8125rem] text-fg-muted">
              <span class="font-mono text-xs">@{{ admin.username }}</span> · {{ admin.email }}
            </p>
            <p class="mt-0.5 text-xs text-fg-subtle">
              Added {{ relative(admin.createdAt) }}
            </p>
            <p v-if="rowErrors[admin.id]" class="mt-1.5 text-[0.8125rem] text-danger" role="alert">
              {{ rowErrors[admin.id] }}
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <p v-if="isSelf(admin)" class="text-xs text-fg-subtle">
              You can't change your own access.
              <span class="font-medium text-fg-muted">{{ tierLabel(admin.tier) }}</span>
            </p>
            <template v-else>
              <select
                :value="admin.tier ?? ''"
                :disabled="busyId === admin.id || !admin.isActive"
                class="rounded-md border border-border bg-bg px-2 py-1 text-[0.8125rem]"
                :aria-label="`Access for ${admin.name}`"
                @change="onTier(admin, ($event.target as HTMLSelectElement).value as PlatformTier)"
              >
                <option v-if="!admin.tier" value="" disabled>
                  No access
                </option>
                <option v-for="t in TIERS" :key="t.value" :value="t.value">
                  {{ t.label }}
                </option>
              </select>
              <button
                v-if="admin.isActive"
                type="button"
                class="rounded-md border border-border px-2.5 py-1 text-[0.8125rem] transition-colors hover:bg-bg-sunken disabled:opacity-50"
                :disabled="busyId === admin.id"
                @click="newLink(admin)"
              >
                New link
              </button>
              <button
                v-if="admin.isActive"
                type="button"
                class="rounded-md border border-border px-2.5 py-1 text-[0.8125rem] text-danger transition-colors hover:bg-bg-sunken disabled:opacity-50"
                :disabled="busyId === admin.id"
                @click="run(admin, () => deactivate(admin.id))"
              >
                Deactivate
              </button>
              <button
                v-else
                type="button"
                class="rounded-md border border-border px-2.5 py-1 text-[0.8125rem] transition-colors hover:bg-bg-sunken disabled:opacity-50"
                :disabled="busyId === admin.id"
                @click="run(admin, () => reactivate(admin.id))"
              >
                Reactivate
              </button>
            </template>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>
