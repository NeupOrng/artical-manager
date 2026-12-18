<script setup lang="ts">
import type { TopArticle } from '~/types/api'

/**
 * The most-read published articles in the range, with each one's real cover
 * thumbnail and its real daily trend.
 *
 * No "% change" column: the API has no per-article previous-period figure,
 * and inventing one is exactly what this dashboard must not do. The trend
 * line IS real per-article history (`daily`), so it stays.
 */
const props = defineProps<{
  state: 'loading' | 'ok' | 'not-connected' | 'unavailable'
  articles: TopArticle[]
  /** "last 30 days" */
  period: string
}>()

const rows = computed(() => props.articles.slice(0, 5))
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
</script>

<template>
  <section class="surface flex flex-col p-5 sm:p-7" aria-labelledby="top-heading">
    <div class="mb-4 flex items-center justify-between gap-3">
      <h2 id="top-heading" class="flex items-center gap-3 text-[1.1875rem] font-semibold">
        <AppIcon name="bar-chart" :size="22" class="text-primary-bright" />
        Top performing articles
        <span class="sr-only">, {{ period }}</span>
      </h2>
      <NuxtLink to="/articles?status=published" class="inline-flex shrink-0 items-center gap-1.5 text-[0.9375rem] font-medium text-accent hover:text-accent-hover">
        View all <span class="sr-only">published articles</span>
        <AppIcon name="arrow-right" :size="16" />
      </NuxtLink>
    </div>

    <div v-if="state === 'loading'" class="space-y-4 pt-8" aria-busy="true">
      <span class="sr-only">Loading top articles</span>
      <div v-for="n in 3" :key="n" class="flex items-center gap-4">
        <div class="skeleton h-12 w-20 shrink-0" />
        <div class="flex-1 space-y-2">
          <div class="skeleton h-4" :class="n === 2 ? 'w-3/5' : 'w-4/5'" />
          <div class="skeleton h-3 w-1/3" />
        </div>
        <div class="skeleton h-4 w-10" />
      </div>
    </div>
    <p v-else-if="state !== 'ok'" class="flex-1 rounded-[var(--radius-md)] border border-dashed border-border-strong px-4 py-8 text-center text-[0.8125rem] text-fg-muted">
      Appears once view analytics are available.
    </p>
    <p v-else-if="!rows.length" class="flex-1 rounded-[var(--radius-md)] border border-dashed border-border-strong px-4 py-8 text-center text-[0.8125rem] text-fg-muted">
      No article views in the {{ period }}.
    </p>

    <table v-else class="w-full table-fixed border-collapse text-[0.9375rem]">
      <caption class="sr-only">Most-read articles, {{ period }}</caption>
      <thead>
        <tr class="text-[0.875rem] text-fg-muted">
          <th scope="col" class="pb-2 text-start font-medium">Article</th>
          <th scope="col" class="hidden w-28 pb-2 text-end font-medium sm:table-cell">Trend</th>
          <th scope="col" class="w-16 pb-2 ps-3 text-end font-medium sm:w-20">Views</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="a in rows" :key="a.articleId" class="group border-t border-border first:border-t-0">
          <td class="py-3">
            <NuxtLink :to="`/articles/${a.articleId}`" class="flex min-w-0 items-center gap-3 sm:gap-4">
              <span class="block h-10 w-16 shrink-0 overflow-hidden sm:h-12 sm:w-20 rounded-[var(--radius-sm)] border border-border bg-gradient-to-br from-[#1f3c6a] to-[#132a50]">
                <!-- Decorative next to the title: alt is empty so the title is
                     not announced twice. -->
                <img
                  v-if="a.coverThumbnail"
                  :src="a.coverThumbnail"
                  alt=""
                  width="80"
                  height="48"
                  loading="lazy"
                  decoding="async"
                  class="size-full object-cover"
                >
                <span v-else class="grid size-full place-items-center text-fg-subtle" aria-hidden="true">
                  <AppIcon name="image" :size="18" />
                </span>
              </span>
              <span class="min-w-0">
                <span class="line-clamp-2 break-words font-semibold leading-snug group-hover:text-accent-hover" :title="a.title">{{ a.title }}</span>
                <span class="mt-0.5 block truncate text-[0.8125rem] text-fg-subtle">{{ a.authorName }}<template v-if="a.categoryName"> · {{ a.categoryName }}</template></span>
              </span>
            </NuxtLink>
          </td>
          <td class="hidden py-3 ps-4 text-end align-middle sm:table-cell">
            <Sparkline :values="a.daily" :width="76" :height="24" class="ms-auto" />
          </td>
          <td class="tnum py-3 ps-4 text-end font-semibold" :title="a.views.toLocaleString()">
            {{ compact.format(a.views) }}
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
