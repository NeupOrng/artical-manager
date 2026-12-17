<script setup lang="ts">
/**
 * A site admin's own site: name and niche label. The domain is shown but never
 * editable here — it is the site's public hostname and moving it is an
 * operator's job. The site comes from the session, never from a field.
 */
const { parse } = useApiError()
const { data, status, error, refresh, save } = useSiteSettings()

const form = reactive({ name: '', nicheLabel: '' })
// Seed (and reseed after a save) from the server's copy. A computed would not
// work: the inputs are editable.
watch(data, (value) => {
  if (value) {
    form.name = value.name
    form.nicheLabel = value.nicheLabel
  }
}, { immediate: true })

const dirty = computed(() =>
  !!data.value && (form.name !== data.value.name || form.nicheLabel !== data.value.nicheLabel))

const saving = ref(false)
const message = ref<{ kind: 'ok' | 'error', text: string } | null>(null)

async function submit() {
  saving.value = true
  message.value = null
  try {
    await save({ name: form.name, nicheLabel: form.nicheLabel })
    message.value = { kind: 'ok', text: 'Saved.' }
  }
  catch (e) {
    message.value = { kind: 'error', text: parse(e).message }
  }
  finally {
    saving.value = false
  }
}

useHead({ title: 'Site settings · Artical' })
</script>

<template>
  <div class="max-w-xl">
    <h1 class="text-xl font-semibold">
      Site settings
    </h1>

    <div v-if="status === 'pending' && !data" class="mt-6 h-40 animate-pulse rounded-lg border border-border bg-bg-sunken" />

    <LoadFailure v-else-if="error" class="mt-6" what="the site settings" :error="error" @retry="refresh()" />

    <form v-else class="mt-6 space-y-4 rounded-lg border border-border bg-panel p-4" @submit.prevent="submit">
      <label class="block">
        <span class="text-[0.8125rem] font-medium">Name</span>
        <input
          v-model="form.name" required maxlength="120"
          class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
        >
      </label>
      <label class="block">
        <span class="text-[0.8125rem] font-medium">Niche label</span>
        <input
          v-model="form.nicheLabel" required maxlength="120"
          class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
        >
      </label>
      <div>
        <span class="text-[0.8125rem] font-medium">Domain</span>
        <p class="mt-1.5 rounded-md border border-border bg-bg-subtle px-3 py-2 font-mono text-xs text-fg-muted">
          {{ data?.domain }}
        </p>
        <p class="mt-1 text-xs text-fg-subtle">
          Ask a platform operator to change the domain.
        </p>
      </div>

      <p
        v-if="message"
        class="text-[0.8125rem]"
        :class="message.kind === 'ok' ? 'text-live' : 'text-danger'"
        :role="message.kind === 'ok' ? 'status' : 'alert'"
      >
        {{ message.text }}
      </p>

      <button
        type="submit"
        class="rounded-md bg-accent px-3 py-2 text-[0.8125rem] font-medium text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-50"
        :disabled="!dirty || saving"
      >
        {{ saving ? 'Saving…' : 'Save changes' }}
      </button>
    </form>
  </div>
</template>
