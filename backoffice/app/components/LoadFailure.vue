<script setup lang="ts">
/**
 * What a failed load looks like: 403 is "not for you", 503 is "try again",
 * anything else is a plain failure. A 403 is never a redirect to login — the
 * session is fine, the identity just may not do this (backoffice/CLAUDE.md).
 */
const props = defineProps<{ error: unknown, what?: string }>()
const emit = defineEmits<{ retry: [] }>()

const status = computed(() =>
  (props.error as { statusCode?: number } | null)?.statusCode ?? null)
</script>

<template>
  <div
    class="rounded-lg border border-dashed border-border-strong bg-panel px-6 py-10 text-center"
    role="alert"
  >
    <template v-if="status === 403">
      <p class="text-[0.8125rem] font-medium">
        You don't have access to this
      </p>
      <p class="mx-auto mt-1 max-w-sm text-[0.8125rem] text-fg-muted">
        Your account is signed in but isn't allowed to see {{ what ?? 'this page' }}.
        If you think it should be, ask a platform operator or your site's admin.
      </p>
    </template>
    <template v-else>
      <p class="text-[0.8125rem] font-medium">
        {{ status === 503 ? 'This is temporarily unavailable' : `Could not load ${what ?? 'this page'}` }}
      </p>
      <p class="mx-auto mt-1 max-w-sm text-[0.8125rem] text-fg-muted">
        {{ status === 503
          ? 'A service the backend depends on is not responding. Nothing was changed — try again in a moment.'
          : 'The backend did not answer as expected. Nothing was changed.' }}
      </p>
      <button
        type="button"
        class="mt-4 rounded-md border border-border bg-bg px-3 py-1.5 text-[0.8125rem] font-medium transition-colors hover:bg-bg-sunken"
        @click="emit('retry')"
      >
        Try again
      </button>
    </template>
  </div>
</template>
