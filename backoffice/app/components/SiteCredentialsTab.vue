<script setup lang="ts">
import type { SiteCredentials } from '~/types/api'

/**
 * The site's API client. The secret exists only in `issued`, in this
 * component's memory, until "I've stored it" — see OneTimeSecretPanel.
 */
const props = defineProps<{ siteId: string }>()
const { parse } = useApiError()
const { site, regenerate } = usePlatformSite(toRef(props, 'siteId'))

const confirming = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)
const issued = ref<SiteCredentials | null>(null)

async function run() {
  busy.value = true
  error.value = null
  try {
    issued.value = await regenerate()
    confirming.value = false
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
    <OneTimeSecretPanel
      v-if="issued && site"
      :site-name="site.name"
      :credentials="issued"
      @stored="issued = null"
    />

    <section class="rounded-lg border border-border bg-panel p-4">
      <h2 class="text-[0.8125rem] font-semibold">
        Client ID
      </h2>
      <p v-if="site?.hydraClientId" class="mt-2 overflow-x-auto rounded-md border border-border bg-bg-subtle px-2 py-1.5 font-mono text-xs">
        {{ site.hydraClientId }}
      </p>
      <p v-else class="mt-2 text-[0.8125rem] text-fg-muted">
        None — this site has no credentials yet, so it cannot read from the API.
      </p>
      <p class="mt-2 text-xs text-fg-subtle">
        The secret is never shown again after it is issued.
      </p>

      <p v-if="error && !confirming" class="mt-3 text-[0.8125rem] text-danger" role="alert">
        {{ error }}
      </p>

      <button
        type="button"
        class="mt-4 rounded-md border border-border bg-bg px-3 py-1.5 text-[0.8125rem] font-medium transition-colors hover:bg-bg-sunken disabled:opacity-50"
        :disabled="!!issued || busy"
        @click="site?.hydraClientId ? (confirming = true) : run()"
      >
        {{ site?.hydraClientId ? 'Regenerate secret' : (busy ? 'Generating…' : 'Generate credentials') }}
      </button>
    </section>

    <ConfirmDialog
      v-if="confirming"
      title="Regenerate the secret?"
      confirm-label="Regenerate secret"
      danger
      :busy="busy"
      :error="error"
      @confirm="run"
      @cancel="confirming = false; error = null"
    >
      <p>
        The current secret stops working <strong class="text-fg">immediately</strong>.
        The site is down until it is redeployed with the new one.
      </p>
      <p>The new secret is shown once.</p>
    </ConfirmDialog>
  </div>
</template>
