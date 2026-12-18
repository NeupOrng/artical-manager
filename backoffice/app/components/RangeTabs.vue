<script setup lang="ts">
import type { AnalyticsRange } from '~/types/api'

/**
 * The dashboard's time range. A segmented control — three mutually exclusive
 * options, all visible. Arrow keys move between them (radio-group pattern).
 */
const model = defineModel<AnalyticsRange>({ required: true })

const OPTIONS: { value: AnalyticsRange, label: string }[] = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
]

const group = ref<HTMLElement | null>(null)
function onKey(e: KeyboardEvent) {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  e.preventDefault()
  const i = OPTIONS.findIndex(o => o.value === model.value)
  const next = OPTIONS[(i + step + OPTIONS.length) % OPTIONS.length]!
  model.value = next.value
  nextTick(() => group.value?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
}
</script>

<template>
  <div
    ref="group"
    role="radiogroup"
    aria-label="Time range"
    class="flex h-12 items-center rounded-full border border-border bg-bg/70 p-1 backdrop-blur"
    @keydown="onKey"
  >
    <button
      v-for="option in OPTIONS"
      :key="option.value"
      type="button"
      role="radio"
      :aria-checked="model === option.value"
      :tabindex="model === option.value ? 0 : -1"
      class="h-full flex-1 whitespace-nowrap rounded-full px-4 text-[0.9375rem] xl:px-5 transition-colors"
      :class="model === option.value
        ? 'bg-accent-secondary font-medium text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.12)]'
        : 'text-fg-muted hover:text-fg'"
      @click="model = option.value"
    >
      {{ option.label }}
    </button>
  </div>
</template>
