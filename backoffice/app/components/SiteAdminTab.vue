<script setup lang="ts">
import type { AppointAdminInput, InviteLink } from '~/types/api'

/**
 * Appoint or replace a site's one admin. The previous admin becomes an editor —
 * said in the confirmation, because it is a person losing something.
 */
const props = defineProps<{ siteId: string }>()
const { parse } = useApiError()
const { site, authors, authorStatus, authorError, refreshAuthors, appointAdmin } = usePlatformSite(toRef(props, 'siteId'))

const mode = ref<'existing' | 'invite' | null>(null)
const chosenId = ref('')
const invite = reactive({ username: '', name: '', email: '' })

const candidates = computed(() =>
  authors.value.filter(a => a.status !== 'deactivated' && a.id !== site.value?.admin?.authorId))

const confirming = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)
const issued = ref<{ who: string, link: InviteLink } | null>(null)
const flash = ref<string | null>(null)

const chosenName = computed(() =>
  mode.value === 'invite'
    ? invite.name
    : authors.value.find(a => a.id === chosenId.value)?.name ?? '')

const ready = computed(() => mode.value === 'existing'
  ? !!chosenId.value
  : mode.value === 'invite' && !!invite.username && !!invite.name && !!invite.email)

function start() {
  error.value = null
  // With a current admin the change must be confirmed; with none it is simply done.
  if (site.value?.admin) confirming.value = true
  else void run()
}

async function run() {
  busy.value = true
  error.value = null
  const input: AppointAdminInput = mode.value === 'existing'
    ? { authorId: chosenId.value }
    : { invite: { ...invite } }
  try {
    const result = await appointAdmin(input)
    flash.value = `${result.admin.name} is now the site admin.`
    if (result.invite) issued.value = { who: result.admin.name, link: result.invite }
    confirming.value = false
    mode.value = null
    chosenId.value = ''
    invite.username = invite.name = invite.email = ''
  }
  catch (e) {
    error.value = parse(e).message
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="max-w-xl space-y-4">
    <InviteLinkPanel
      v-if="issued"
      :who="issued.who"
      :invite="issued.link"
      @dismiss="issued = null"
    />

    <p v-if="flash" class="rounded-md border border-border bg-live-surface px-3 py-2 text-[0.8125rem] text-live" role="status">
      {{ flash }}
    </p>

    <section class="rounded-lg border border-border bg-panel p-4">
      <h2 class="text-[0.8125rem] font-semibold">
        Current admin
      </h2>
      <p v-if="site?.admin" class="mt-2 text-[0.8125rem]">
        <span class="font-medium">{{ site.admin.name }}</span>
        <span v-if="site.admin.username" class="text-fg-muted"> · <span class="font-mono text-xs">@{{ site.admin.username }}</span></span>
      </p>
      <p v-else class="mt-2 text-[0.8125rem] text-fg-muted">
        No admin. Until one is appointed nobody on this site can manage its people.
      </p>

      <div class="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          class="rounded-md border border-border bg-bg px-3 py-1.5 text-[0.8125rem] font-medium transition-colors hover:bg-bg-sunken"
          :class="{ 'border-accent': mode === 'existing' }"
          @click="mode = mode === 'existing' ? null : 'existing'"
        >
          {{ site?.admin ? 'Replace with an existing author' : 'Appoint an existing author' }}
        </button>
        <button
          type="button"
          class="rounded-md border border-border bg-bg px-3 py-1.5 text-[0.8125rem] font-medium transition-colors hover:bg-bg-sunken"
          :class="{ 'border-accent': mode === 'invite' }"
          @click="mode = mode === 'invite' ? null : 'invite'"
        >
          {{ site?.admin ? 'Replace by inviting someone' : 'Invite a new admin' }}
        </button>
      </div>

      <form v-if="mode" class="mt-4 space-y-4 border-t border-border pt-4" @submit.prevent="start">
        <template v-if="mode === 'existing'">
          <LoadFailure v-if="authorError" what="this site's authors" :error="authorError" @retry="refreshAuthors()" />
          <label v-else class="block">
            <span class="text-[0.8125rem] font-medium">Author</span>
            <select
              v-model="chosenId"
              :disabled="authorStatus === 'pending'"
              class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
            >
              <option value="" disabled>
                {{ candidates.length ? 'Choose an author…' : 'No other authors on this site' }}
              </option>
              <option v-for="a in candidates" :key="a.id" :value="a.id">
                {{ a.name }}<template v-if="a.username"> (@{{ a.username }})</template>
              </option>
            </select>
          </label>
        </template>
        <template v-else>
          <label class="block">
            <span class="text-[0.8125rem] font-medium">Name</span>
            <input
              v-model="invite.name" required maxlength="120"
              class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
            >
          </label>
          <label class="block">
            <span class="text-[0.8125rem] font-medium">Username</span>
            <input
              v-model="invite.username" required minlength="3" maxlength="64"
              class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
            >
          </label>
          <label class="block">
            <span class="text-[0.8125rem] font-medium">Email</span>
            <input
              v-model="invite.email" type="email" required maxlength="254"
              class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
            >
          </label>
        </template>

        <p v-if="error && !confirming" class="text-[0.8125rem] text-danger" role="alert">
          {{ error }}
        </p>

        <button
          type="submit"
          class="rounded-md bg-primary px-3 py-2 text-[0.8125rem] font-medium text-primary-fg transition-colors hover:bg-primary-hover disabled:opacity-50"
          :disabled="!ready || busy"
        >
          {{ site?.admin ? 'Replace admin' : 'Appoint admin' }}
        </button>
      </form>
    </section>

    <ConfirmDialog
      v-if="confirming && site?.admin"
      title="Replace the site admin?"
      confirm-label="Replace admin"
      :busy="busy"
      :error="error"
      @confirm="run"
      @cancel="confirming = false; error = null"
    >
      <p>
        <strong class="text-fg">{{ chosenName || 'The new admin' }}</strong> becomes the admin of {{ site.name }}.
        <strong class="text-fg">{{ site.admin.name }}</strong> will become an editor.
      </p>
    </ConfirmDialog>
  </div>
</template>
