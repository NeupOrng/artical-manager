<script setup lang="ts">
import type { AnalyticsRange, DashboardAnalytics } from '~/types/api'

/**
 * One site's dashboard as the super admin sees it: the same analytics response
 * the site's own team gets, rendered with the same components, read-only.
 *
 * Deliberately without the pipeline list and the top-article links: those drill
 * into `/articles`, which is the operator's OWN (empty) site scope.
 */
const props = defineProps<{
  analytics: DashboardAnalytics | null
  loading: boolean
}>()
const emit = defineEmits<{ retry: [] }>()
const range = defineModel<AnalyticsRange>('range', { required: true })

const PERIOD: Record<AnalyticsRange, string> = {
  '7d': 'prior 7 days',
  '30d': 'prior 30 days',
  '90d': 'prior 90 days',
}

const readership = computed(() => {
  const r = props.analytics?.readership
  return r?.status === 'ok' ? r : null
})
const unavailable = computed(() => {
  const r = props.analytics?.readership.status
  return r === 'not-connected' || r === 'unavailable' ? r : null
})

const categoryItems = computed(() =>
  (readership.value?.byCategory ?? []).map(c => ({
    key: c.categoryId ?? 'uncategorised',
    label: c.name,
    value: c.views,
    share: c.share,
    note: c.retired ? 'retired' : undefined,
  })))
</script>

<template>
  <div>
    <div class="flex items-center justify-between gap-3">
      <h2 class="text-[0.9375rem] font-semibold">
        Dashboard
      </h2>
      <RangeTabs v-model="range" />
    </div>

    <!-- The four figures, before they load: same grid, same cells. -->
    <div v-if="loading && !analytics" class="mt-4" aria-busy="true">
      <p class="sr-only" role="status">Loading the site's figures</p>
      <div class="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border lg:grid-cols-4" aria-hidden="true">
        <div v-for="n in 4" :key="n" class="bg-panel p-4">
          <div class="skeleton h-3 w-16" />
          <div class="skeleton mt-3 h-7 w-20" />
        </div>
      </div>
    </div>

    <template v-else-if="analytics">
      <dl class="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border lg:grid-cols-4">
        <StatFigure
          class="bg-panel"
          label="Views"
          :value="readership?.views.current ?? null"
          :delta="readership?.views ?? null"
          :period="PERIOD[range]"
          :hint="readership ? undefined : 'Analytics not available'"
        />
        <StatFigure
          class="bg-panel"
          label="Published"
          :value="analytics.editorial.published.current"
          :delta="analytics.editorial.published"
          :period="PERIOD[range]"
        />
        <StatFigure
          class="bg-panel"
          label="Ready to publish"
          :value="analytics.editorial.pipeline.ready"
        />
        <StatFigure
          class="bg-panel"
          label="Blocked drafts"
          :value="Math.max(analytics.editorial.pipeline.needsExcerpt, analytics.editorial.pipeline.needsCover)"
          hint="Missing an excerpt or a cover"
        />
      </dl>

      <section class="mt-4 rounded-lg border border-border bg-panel p-4">
        <h3 class="text-[0.8125rem] font-semibold">
          Views per day
        </h3>
        <div class="mt-3">
          <AnalyticsNotice v-if="unavailable" :status="unavailable" @retry="emit('retry')" />
          <ViewsChart
            v-else-if="readership"
            :days="readership.daily"
            :published="analytics.editorial.publishedByDay"
          />
        </div>
      </section>

      <div v-if="readership" class="mt-4 grid gap-4 lg:grid-cols-2">
        <section class="rounded-lg border border-border bg-panel p-4">
          <h3 class="mb-3 text-[0.8125rem] font-semibold">
            Views by category
          </h3>
          <ShareBars :items="categoryItems" empty-text="No article views in this period." />
        </section>
        <section class="rounded-lg border border-border bg-panel p-4">
          <h3 class="mb-2 text-[0.8125rem] font-semibold">
            Authors
          </h3>
          <AuthorsPanel :authors="analytics.authors ?? []" />
        </section>
      </div>
    </template>
  </div>
</template>
