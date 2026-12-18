<script setup lang="ts">
import type { Delta } from '~/types/api'

/**
 * "↑ 12% vs previous 30 days". The arrow and the word both carry the
 * direction, so colour is never the only signal.
 */
const props = defineProps<{
  delta: Delta | null | undefined
  /** e.g. "previous 30 days". Omit for the bare percentage. */
  period?: string
}>()

const view = computed(() => deltaView(props.delta))
const tone = computed(() =>
  view.value?.kind === 'up' ? 'text-live' : view.value?.kind === 'down' ? 'text-danger' : 'text-fg-muted')
const said = computed(() => {
  const v = view.value
  if (!v) return ''
  if (v.kind === 'new') return 'New this period'
  if (v.kind === 'flat') return 'No change'
  return `${v.kind === 'up' ? 'Up' : 'Down'} ${v.percent}%`
})
</script>

<template>
  <span v-if="view" class="inline-flex flex-wrap items-center gap-x-1.5 text-[0.9375rem]">
    <span class="tnum inline-flex items-center gap-1 font-medium" :class="tone">
      <AppIcon v-if="view.kind === 'up'" name="trend-up" :size="16" />
      <AppIcon v-else-if="view.kind === 'down'" name="trend-down" :size="16" />
      <span class="sr-only">{{ said }}</span>
      <span aria-hidden="true">{{ view.kind === 'new' ? 'New' : view.kind === 'flat' ? '0%' : `${view.percent}%` }}</span>
    </span>
    <span v-if="period" class="text-fg-muted">vs. {{ period }}</span>
  </span>
</template>
