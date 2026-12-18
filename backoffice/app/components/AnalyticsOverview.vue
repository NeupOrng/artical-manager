<script setup lang="ts">
import type { DashboardAnalytics, Readership } from '~/types/api'

/**
 * The headline panel: total views for the range, the change against the
 * previous range of the same length, and the daily chart.
 *
 * Both numbers come from the API's `readership`: `views.current` is the
 * period total and `daily` is that same period day by day — the chart is
 * never cumulative and never a separate source. Readership can be
 * `not-connected` / `unavailable` (both 200s); then the panel says so instead
 * of drawing zeros.
 */
const props = defineProps<{
  state: 'loading' | 'ok' | 'not-connected' | 'unavailable'
  readership: Extract<Readership, { status: 'ok' }> | null
  analytics: DashboardAnalytics | null
  /** "previous 30 days" — matches the selected range, never stale. */
  period: string
}>()
defineEmits<{ retry: [] }>()

const hasPublishMarkers = computed(() => (props.analytics?.editorial.publishedByDay ?? []).some(d => d.count > 0))
</script>

<template>
  <section class="surface p-6 sm:p-7" aria-labelledby="views-heading">
    <div class="grid grid-cols-1 gap-7 xl:grid-cols-[minmax(21rem,24rem)_minmax(0,1fr)] xl:gap-0">
      <!-- The figure. -->
      <div class="flex items-center gap-6 xl:border-e xl:border-border xl:pe-8">
        <span
          class="grid size-20 shrink-0 place-items-center rounded-[var(--radius-lg)] bg-gradient-to-br from-[#2b4c80] to-[#1a3360] text-accent-highlight shadow-[inset_0_1px_0_rgb(190_225_255/0.12)] sm:size-24"
          aria-hidden="true"
        >
          <AppIcon name="eye" :size="40" />
        </span>
        <div class="min-w-0">
          <h2 id="views-heading" class="text-[1.0625rem] font-medium">
            Total views
          </h2>
          <template v-if="state === 'loading'">
            <div class="skeleton mt-3 h-12 w-40" />
            <div class="skeleton mt-3 h-4 w-44" />
          </template>
          <template v-else>
            <p class="tnum mt-1 text-[2.75rem] font-semibold leading-tight tracking-tight sm:text-[3.25rem]">
              {{ readership ? readership.views.current.toLocaleString() : '—' }}
            </p>
            <DeltaBadge v-if="readership" class="mt-1" :delta="readership.views" :period="period" />
            <p v-else class="mt-1 text-[0.8125rem] text-fg-subtle">
              View analytics unavailable
            </p>
          </template>
        </div>
      </div>

      <!-- The chart. -->
      <div class="min-w-0 xl:ps-8">
        <div v-if="state === 'loading'" class="relative h-[220px]">
          <div class="skeleton absolute inset-x-0 bottom-7 top-10 rounded-[var(--radius-md)]" />
          <span class="sr-only">Loading daily views</span>
        </div>
        <AnalyticsNotice
          v-else-if="state === 'not-connected' || state === 'unavailable'"
          :status="state"
          @retry="$emit('retry')"
        />
        <template v-else-if="readership && analytics">
          <ViewsChart
            :days="readership.daily"
            :published="analytics.editorial.publishedByDay"
          />
          <p class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-subtle">
            <span v-if="hasPublishMarkers" class="inline-flex items-center gap-1.5">
              <span class="inline-block size-2 rounded-full bg-primary-glow" aria-hidden="true" />
              Article published
            </span>
            <span>Days in {{ analytics.timezone }}</span>
          </p>
        </template>
      </div>
    </div>
  </section>
</template>
