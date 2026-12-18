<script setup lang="ts">
import type { IconName } from '~/components/AppIcon.vue'
import type { RecentArticle } from '~/types/api'

/**
 * Recent editorial activity, from the articles the API reports as most
 * recently edited (`GET /admin/v1/dashboard` → `recent`).
 *
 * There is no activity log in the system (root CLAUDE.md §9, item 4), so this
 * describes only what those rows can honestly say: an article was published,
 * or an article was edited. It never invents "submitted for review" (there
 * is no review state) or category events (not recorded). The badge is the
 * article's own status, so it always matches the event.
 */
const props = defineProps<{ articles: RecentArticle[] }>()

const { relative, absolute } = useRelativeTime()

/**
 * "Published" when the last change IS the publication — within a minute of
 * each other, since both are stamped by the same request.
 */
const items = computed(() =>
  props.articles.slice(0, 5).map((a) => {
    const justPublished = a.status === 'published' && a.publishedAt !== null
      && Math.abs(Date.parse(a.updatedAt) - Date.parse(a.publishedAt)) < 60_000
    // tile: the round icon; dot: the timeline marker in the same hue.
    const event: { title: string, icon: IconName, tile: string, dot: string } = justPublished
      ? { title: 'Article published', icon: 'check-circle', tile: 'bg-[#2c7a62]/45 text-[#a8ecd0]', dot: 'bg-live' }
      : a.status === 'published'
        ? { title: 'Article updated', icon: 'pencil', tile: 'bg-[#5a4bb0]/45 text-[#d4ccff]', dot: 'bg-[#9d8ff0]' }
        : { title: 'Draft edited', icon: 'article', tile: 'bg-[#2560b9]/50 text-[#cde8ff]', dot: 'bg-primary-bright' }
    return { article: a, ...event, at: justPublished ? a.publishedAt! : a.updatedAt }
  }))
</script>

<template>
  <section class="surface flex flex-col p-5 sm:p-7" aria-labelledby="activity-heading">
    <div class="mb-5 flex items-center justify-between gap-3">
      <h2 id="activity-heading" class="flex items-center gap-3 text-[1.1875rem] font-semibold">
        <AppIcon name="activity" :size="22" class="text-primary-bright" />
        Recent activity
      </h2>
      <NuxtLink to="/articles" class="inline-flex items-center gap-1.5 text-[0.9375rem] font-medium text-accent hover:text-accent-hover">
        View all <span class="sr-only">articles</span>
        <AppIcon name="arrow-right" :size="16" />
      </NuxtLink>
    </div>

    <div v-if="!items.length" class="grid flex-1 place-items-center rounded-[var(--radius-md)] border border-dashed border-border-strong px-6 py-10 text-center">
      <div>
        <p class="text-[0.9375rem] font-medium">Nothing written yet</p>
        <p class="mx-auto mt-1 max-w-xs text-[0.875rem] text-fg-muted">
          Articles appear here as soon as anyone on this site starts one.
        </p>
        <slot name="empty-action" />
      </div>
    </div>

    <ol v-else class="-mx-2">
      <li v-for="(item, i) in items" :key="item.article.id" class="relative">
        <NuxtLink
          :to="`/articles/${item.article.id}`"
          class="group flex items-center gap-4 rounded-[var(--radius-md)] px-2 py-3 transition-colors hover:bg-bg-subtle/70"
        >
          <!-- Timeline marker; the rail joins it to the next one. -->
          <span class="relative hidden w-3 shrink-0 self-stretch sm:block" aria-hidden="true">
            <span
              v-if="i > 0"
              class="absolute start-1/2 top-[-0.75rem] h-[calc(50%+0.75rem)] w-px -translate-x-1/2 bg-[rgb(125_165_225/0.25)]"
            />
            <span
              v-if="i < items.length - 1"
              class="absolute start-1/2 top-1/2 h-[calc(50%+0.75rem)] w-px -translate-x-1/2 bg-[rgb(125_165_225/0.25)]"
            />
            <span class="absolute start-1/2 top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-[3px] ring-[#0f2242]" :class="item.dot" />
          </span>
          <span class="grid size-11 shrink-0 place-items-center rounded-full" :class="item.tile" aria-hidden="true">
            <AppIcon :name="item.icon" :size="20" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block text-[0.9375rem] font-semibold leading-snug">{{ item.title }}</span>
            <span class="block truncate text-[0.875rem] text-fg-muted group-hover:text-fg" :title="item.article.title">
              {{ item.article.title }}
            </span>
            <!-- Phones: status and time under the title, so the title gets
                 the full width. -->
            <span class="mt-1.5 flex items-center gap-2.5 sm:hidden">
              <StatusPill :status="item.article.status" variant="solid" />
              <time class="text-[0.8125rem] text-fg-subtle" :datetime="item.at" :title="absolute(item.at)">{{ relative(item.at) }}</time>
            </span>
          </span>
          <span class="hidden shrink-0 items-center gap-4 sm:flex">
            <time class="whitespace-nowrap text-[0.875rem] text-fg-muted" :datetime="item.at" :title="absolute(item.at)">{{ relative(item.at) }}</time>
            <StatusPill :status="item.article.status" variant="solid" class="min-w-[5.5rem] justify-center" />
          </span>
        </NuxtLink>
      </li>
    </ol>
  </section>
</template>
