<script setup lang="ts">
import type { InviteLink } from '~/types/api'

/**
 * A one-time sign-up link. The API cannot produce the same link twice and
 * nothing here stores it, so it gets a panel of its own rather than a toast.
 */
const props = defineProps<{ who: string, invite: InviteLink }>()
const emit = defineEmits<{ dismiss: [] }>()

const { relative } = useRelativeTime()
const copied = ref(false)
const copyFailed = ref(false)

async function copy() {
  copyFailed.value = false
  try {
    await navigator.clipboard.writeText(props.invite.link)
    copied.value = true
    setTimeout(() => (copied.value = false), 3000)
  }
  catch {
    copyFailed.value = true
  }
}
</script>

<template>
  <section class="rounded-lg border border-accent bg-panel p-4" role="status">
    <h2 class="text-[0.8125rem] font-semibold">
      Sign-up link for {{ who }}
    </h2>
    <p class="mt-1 text-[0.8125rem] text-fg-muted">
      Send this to them. It works once, expires {{ relative(invite.expiresAt) }}, and
      <strong class="text-fg">cannot be shown again</strong> — issue a new one if it is lost.
    </p>
    <div class="mt-3 flex flex-wrap items-center gap-2">
      <code class="min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-bg-subtle px-2 py-1.5 font-mono text-xs">{{ invite.link }}</code>
      <button
        type="button"
        class="rounded-md border border-border bg-bg px-3 py-1.5 text-[0.8125rem] font-medium transition-colors hover:bg-bg-sunken"
        @click="copy"
      >
        {{ copied ? 'Copied' : 'Copy' }}
      </button>
      <button
        type="button"
        class="rounded-md px-2 py-1.5 text-[0.8125rem] text-fg-muted transition-colors hover:text-fg"
        @click="emit('dismiss')"
      >
        Dismiss
      </button>
    </div>
    <p v-if="copyFailed" class="mt-2 text-xs text-danger">
      Could not copy automatically — select the link and copy it.
    </p>
  </section>
</template>
