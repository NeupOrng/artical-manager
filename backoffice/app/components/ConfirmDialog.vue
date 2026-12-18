<script setup lang="ts">
/**
 * A confirmation that says what will happen before it does.
 *
 * Rendered in place (not a browser `confirm()`) because the consequences are
 * sentences, not a one-liner. Escape and the backdrop cancel; the confirm button
 * is the only way through. `error` shows a failed attempt without closing.
 */
const props = defineProps<{
  title: string
  confirmLabel: string
  busy?: boolean
  danger?: boolean
  error?: string | null
}>()
const emit = defineEmits<{ confirm: [], cancel: [] }>()

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && !props.busy) emit('cancel')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="fixed inset-0 z-30 grid place-items-center p-4">
    <button
      type="button"
      class="absolute inset-0 cursor-default bg-fg/30"
      aria-label="Cancel"
      :disabled="busy"
      @click="emit('cancel')"
    />
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      class="relative w-full max-w-md rounded-lg border border-border bg-panel p-5 shadow-md"
    >
      <h2 id="confirm-title" class="text-[0.9375rem] font-semibold">
        {{ title }}
      </h2>
      <div class="mt-2 space-y-2 text-[0.8125rem] text-fg-muted">
        <slot />
      </div>
      <p v-if="error" class="mt-3 text-[0.8125rem] text-danger" role="alert">
        {{ error }}
      </p>
      <div class="mt-5 flex justify-end gap-2">
        <button
          type="button"
          class="rounded-md border border-border bg-bg px-3 py-1.5 text-[0.8125rem] font-medium transition-colors hover:bg-bg-sunken disabled:opacity-50"
          :disabled="busy"
          @click="emit('cancel')"
        >
          Cancel
        </button>
        <button
          type="button"
          class="rounded-md px-3 py-1.5 text-[0.8125rem] font-medium text-primary-fg transition-colors disabled:opacity-50"
          :class="danger ? 'bg-danger hover:opacity-90' : 'bg-primary hover:bg-primary-hover'"
          :disabled="busy"
          @click="emit('confirm')"
        >
          {{ busy ? 'Working…' : confirmLabel }}
        </button>
      </div>
    </div>
  </div>
</template>
