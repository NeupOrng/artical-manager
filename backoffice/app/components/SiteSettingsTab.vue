<script setup lang="ts">
/** Operator edit of a site: name, niche label and the domain. */
const props = defineProps<{ siteId: string }>()
const { parse } = useApiError()
const { site, update } = usePlatformSite(toRef(props, 'siteId'))

const form = reactive({ name: '', domain: '', nicheLabel: '' })
watch(site, (value) => {
  if (value) {
    form.name = value.name
    form.domain = value.domain
    form.nicheLabel = value.nicheLabel
  }
}, { immediate: true })

const dirty = computed(() => !!site.value
  && (form.name !== site.value.name
    || form.domain !== site.value.domain
    || form.nicheLabel !== site.value.nicheLabel))

const saving = ref(false)
const message = ref<{ kind: 'ok' | 'error', text: string } | null>(null)
const domainError = ref<string | null>(null)

async function submit() {
  if (!site.value) return
  saving.value = true
  message.value = null
  domainError.value = null
  try {
    // Only what changed: re-sending an unchanged domain would ask the API to
    // re-validate and re-claim a hostname nobody touched.
    const patch: Record<string, string> = {}
    if (form.name !== site.value.name) patch.name = form.name
    if (form.domain !== site.value.domain) patch.domain = form.domain
    if (form.nicheLabel !== site.value.nicheLabel) patch.nicheLabel = form.nicheLabel
    await update(patch)
    message.value = { kind: 'ok', text: 'Saved.' }
  }
  catch (e) {
    const { code, message: text } = parse(e)
    if (code === 'TENANT_DOMAIN_TAKEN' || code === 'TENANT_DOMAIN_INVALID') domainError.value = text
    else message.value = { kind: 'error', text }
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <form class="max-w-xl space-y-4 rounded-lg border border-border bg-panel p-4" @submit.prevent="submit">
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
    <label class="block">
      <span class="text-[0.8125rem] font-medium">Domain</span>
      <input
        v-model="form.domain" required maxlength="253"
        class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 font-mono text-xs transition-colors hover:border-border-strong focus:border-accent"
        :aria-invalid="!!domainError"
      >
      <span class="mt-1 block text-xs" :class="domainError ? 'text-danger' : 'text-fg-subtle'">
        {{ domainError ?? "The site's public hostname. Changing it moves where the site is served." }}
      </span>
    </label>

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
      class="rounded-md bg-primary px-3 py-2 text-[0.8125rem] font-medium text-primary-fg transition-colors hover:bg-primary-hover disabled:opacity-50"
      :disabled="!dirty || saving"
    >
      {{ saving ? 'Saving…' : 'Save changes' }}
    </button>
  </form>
</template>
