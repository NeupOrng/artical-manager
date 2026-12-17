<script setup lang="ts">
import type { AuthorRole, InviteAuthorInput, InviteLink } from '~/types/api'

/**
 * People on one site, for an operator: list and onboard. Editing and
 * withdrawing stay with the site's own admin (decision A3), so those controls
 * are absent. Admins are appointed from the Site admin tab, not invited here.
 */
const props = defineProps<{ siteId: string }>()
const { parse } = useApiError()
const { relative } = useRelativeTime()
const { site, authors, authorStatus, authorError, refreshAuthors, invite } = usePlatformSite(toRef(props, 'siteId'))

const ROLES: { value: AuthorRole, label: string }[] = [
  { value: 'contributor', label: 'Contributor' },
  { value: 'editor', label: 'Editor' },
]

const inviting = ref(false)
const submitting = ref(false)
const form = reactive<InviteAuthorInput>({ username: '', name: '', email: '', role: 'contributor' })
const fieldErrors = reactive<{ username?: string, email?: string, form?: string }>({})
const issued = ref<{ who: string, link: InviteLink } | null>(null)

async function submit() {
  submitting.value = true
  fieldErrors.username = fieldErrors.email = fieldErrors.form = undefined
  try {
    const created = await invite({ ...form })
    issued.value = { who: created.author.name, link: created.invite }
    inviting.value = false
    form.username = form.name = form.email = ''
    form.role = 'contributor'
  }
  catch (e) {
    const { code, message } = parse(e)
    if (code === 'USERNAME_TAKEN' || code === 'AUTHOR_USERNAME_INVALID') fieldErrors.username = message
    else if (code === 'EMAIL_IN_USE') fieldErrors.email = message
    else fieldErrors.form = message
  }
  finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between gap-3">
      <p class="text-[0.8125rem] text-fg-muted">
        Everyone with access to {{ site?.name ?? 'this site' }}.
      </p>
      <button
        type="button"
        class="rounded-md bg-accent px-3 py-2 text-[0.8125rem] font-medium text-accent-fg transition-colors hover:bg-accent-hover"
        @click="inviting = !inviting"
      >
        {{ inviting ? 'Cancel' : 'Invite an author' }}
      </button>
    </div>

    <InviteLinkPanel v-if="issued" :who="issued.who" :invite="issued.link" @dismiss="issued = null" />

    <section v-if="inviting" class="rounded-lg border border-border bg-panel p-4">
      <form class="grid gap-4 sm:grid-cols-2" @submit.prevent="submit">
        <p v-if="fieldErrors.form" class="text-[0.8125rem] text-danger sm:col-span-2" role="alert">
          {{ fieldErrors.form }}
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
            :aria-invalid="!!fieldErrors.username"
          >
          <span class="mt-1 block text-xs" :class="fieldErrors.username ? 'text-danger' : 'text-fg-subtle'">
            {{ fieldErrors.username ?? 'Their sign-in name and public page address. Cannot be changed later.' }}
          </span>
        </label>
        <label class="block">
          <span class="text-[0.8125rem] font-medium">Email</span>
          <input
            v-model="form.email" type="email" required maxlength="254"
            class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
            :aria-invalid="!!fieldErrors.email"
          >
          <span v-if="fieldErrors.email" class="mt-1 block text-xs text-danger">{{ fieldErrors.email }}</span>
        </label>
        <label class="block">
          <span class="text-[0.8125rem] font-medium">Role</span>
          <select
            v-model="form.role"
            class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
          >
            <option v-for="r in ROLES" :key="r.value" :value="r.value">
              {{ r.label }}
            </option>
          </select>
          <span class="mt-1 block text-xs text-fg-subtle">The site admin is appointed on the Site admin tab.</span>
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

    <div v-if="authorStatus === 'pending' && !authors.length" class="h-24 animate-pulse rounded-lg border border-border bg-bg-sunken" />
    <LoadFailure v-else-if="authorError" what="this site's people" :error="authorError" @retry="refreshAuthors()" />
    <p
      v-else-if="!authors.length"
      class="rounded-lg border border-dashed border-border-strong bg-panel px-6 py-10 text-center text-[0.8125rem] text-fg-muted"
    >
      Nobody has access yet.
    </p>
    <ul v-else class="divide-y divide-border rounded-lg border border-border bg-panel">
      <li
        v-for="author in authors"
        :key="author.id"
        class="px-4 py-3"
        :class="{ 'opacity-60': author.status === 'deactivated' }"
      >
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-medium">{{ author.name }}</span>
          <AuthorStatusPill :status="author.status" />
          <span class="rounded-full border border-border px-2 py-0.5 text-xs text-fg-muted">{{ author.role }}</span>
        </div>
        <p class="mt-0.5 text-[0.8125rem] text-fg-muted">
          <span v-if="author.username" class="font-mono text-xs">@{{ author.username }} · </span>{{ author.email }}
        </p>
        <p class="mt-0.5 text-xs text-fg-subtle">
          {{ author.publishedCount }} published · {{ author.draftCount }} draft<template v-if="author.lastSeenAt">
            · last seen {{ relative(author.lastSeenAt) }}
          </template>
        </p>
      </li>
    </ul>
  </div>
</template>
