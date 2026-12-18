<script setup lang="ts">
import type { SiteCredentials } from '~/types/api'

/**
 * The site's API credentials, shown ONCE.
 *
 * The secret cannot be read back from the API, so this panel is the only copy
 * there will ever be. It lives in the parent's component state and nowhere
 * else — no localStorage, no persisted store — and it only goes away through
 * the explicit "I've stored it" action, never a timeout or a stray click.
 */
const props = defineProps<{
  credentials: SiteCredentials
  /** Who the credentials belong to, for the heading. */
  siteName: string
}>()

const emit = defineEmits<{ stored: [] }>()

const copied = ref<'id' | 'secret' | null>(null)
const copyFailed = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function copy(which: 'id' | 'secret') {
  copyFailed.value = false
  try {
    await navigator.clipboard.writeText(
      which === 'id' ? props.credentials.clientId : props.credentials.clientSecret,
    )
    copied.value = which
    clearTimeout(timer)
    timer = setTimeout(() => (copied.value = null), 3000)
  }
  catch {
    // Clipboard access can be refused; the value is on screen and selectable.
    copyFailed.value = true
  }
}

onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <section
    class="rounded-lg border border-accent bg-panel p-4"
    aria-labelledby="secret-heading"
    role="alert"
  >
    <h2 id="secret-heading" class="text-[0.8125rem] font-semibold">
      API credentials for {{ siteName }}
    </h2>
    <p class="mt-1 text-[0.8125rem] text-fg-muted">
      <strong class="text-fg">This is the only time the secret is shown.</strong>
      Put it in the site's <code class="font-mono text-xs">NUXT_API_CLIENT_SECRET</code>.
    </p>

    <dl class="mt-3 space-y-3 text-[0.8125rem]">
      <div>
        <dt class="font-medium">
          Client ID
        </dt>
        <dd class="mt-1 flex flex-wrap items-center gap-2">
          <code class="min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-bg-subtle px-2 py-1.5 font-mono text-xs">{{ credentials.clientId }}</code>
          <button
            type="button"
            class="rounded-md border border-border bg-bg px-3 py-1.5 font-medium transition-colors hover:bg-bg-sunken"
            @click="copy('id')"
          >
            {{ copied === 'id' ? 'Copied' : 'Copy ID' }}
          </button>
        </dd>
      </div>
      <div>
        <dt class="font-medium">
          Client secret
        </dt>
        <dd class="mt-1 flex flex-wrap items-center gap-2">
          <code class="min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-bg-subtle px-2 py-1.5 font-mono text-xs">{{ credentials.clientSecret }}</code>
          <button
            type="button"
            class="rounded-md border border-border bg-bg px-3 py-1.5 font-medium transition-colors hover:bg-bg-sunken"
            @click="copy('secret')"
          >
            {{ copied === 'secret' ? 'Copied' : 'Copy secret' }}
          </button>
        </dd>
      </div>
    </dl>

    <p v-if="copyFailed" class="mt-2 text-xs text-danger">
      Could not copy automatically — select the value and copy it.
    </p>

    <button
      type="button"
      class="mt-4 rounded-md bg-primary px-3 py-2 text-[0.8125rem] font-medium text-primary-fg transition-colors hover:bg-primary-hover"
      @click="emit('stored')"
    >
      I've stored it
    </button>
  </section>
</template>
