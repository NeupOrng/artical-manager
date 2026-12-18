<script setup lang="ts">
import type { AnalyticsRange, OversightStatusFilter } from '~/types/api'

/**
 * One site's content, READ-ONLY, for a super admin (`platform.oversee_content`):
 * its dashboard and every article in any state. The only writes are the two
 * moderation actions, which live on the article page.
 */
const props = defineProps<{ siteId: string }>()
const { relative, absolute } = useRelativeTime()

const range = ref<AnalyticsRange>('30d')
const statusFilter = ref<OversightStatusFilter | undefined>(undefined)
const searchText = ref('')
const search = ref('')
const page = ref(1)
const PER_PAGE = 20

let timer: ReturnType<typeof setTimeout> | undefined
watch(searchText, (value) => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    search.value = value.trim()
    page.value = 1
  }, 300)
})
onBeforeUnmount(() => clearTimeout(timer))

function setStatus(value: OversightStatusFilter | undefined) {
  statusFilter.value = value
  page.value = 1
}

const filters = computed(() => ({
  status: statusFilter.value,
  search: search.value,
  page: page.value,
  perPage: PER_PAGE,
}))

const { dashboard, articles } = usePlatformContent(toRef(props, 'siteId'), filters, range)

const TABS = [
  { label: 'All', value: undefined },
  { label: 'Published', value: 'published' },
  { label: 'Drafts', value: 'draft' },
  { label: 'Deleted', value: 'deleted' },
] as const

const totalPages = computed(() =>
  Math.max(1, Math.ceil((articles.data.value?.total ?? 0) / PER_PAGE)))
const filtered = computed(() => !!statusFilter.value || !!search.value)
</script>

<template>
  <div class="space-y-8">
    <LoadFailure
      v-if="dashboard.error.value"
      what="this site's dashboard"
      :error="dashboard.error.value"
      @retry="dashboard.refresh()"
    />
    <SiteDashboardPanel
      v-else
      v-model:range="range"
      :analytics="dashboard.data.value ?? null"
      :loading="dashboard.status.value === 'pending'"
      @retry="dashboard.refresh()"
    />

    <section aria-labelledby="articles-heading">
      <h2 id="articles-heading" class="text-[0.9375rem] font-semibold">
        Articles
        <span v-if="articles.data.value" class="tnum font-normal text-fg-subtle">· {{ articles.data.value.total }}</span>
      </h2>
      <p class="mt-1 text-[0.8125rem] text-fg-muted">
        Read-only. You can send a published article back to draft or delete it; nothing else.
      </p>

      <div class="mt-4 flex flex-wrap items-center gap-3">
        <div class="flex rounded-md border border-border bg-panel p-0.5">
          <button
            v-for="tab in TABS"
            :key="tab.label"
            type="button"
            class="rounded px-2.5 py-1 text-[0.8125rem] transition-colors"
            :class="statusFilter === tab.value ? 'bg-bg-sunken font-medium text-fg' : 'text-fg-muted hover:text-fg'"
            @click="setStatus(tab.value)"
          >
            {{ tab.label }}
          </button>
        </div>
        <label class="flex-1 sm:max-w-xs">
          <span class="sr-only">Search titles</span>
          <input
            v-model="searchText"
            type="search"
            placeholder="Search titles…"
            class="w-full rounded-md border border-border bg-panel px-3 py-1.5 text-[0.8125rem] transition-colors placeholder:text-fg-subtle hover:border-border-strong focus:border-accent"
          >
        </label>
      </div>

      <SkeletonTable
        v-if="articles.status.value === 'pending' && !articles.data.value"
        class="mt-4"
        :columns="[{ label: 'Title', twoLine: true }, { label: 'Status' }, { label: 'Category' }, { label: 'Author' }, { label: 'Edited', align: 'end' }]"
        status="Loading this site's articles"
      />

      <LoadFailure
        v-else-if="articles.error.value"
        class="mt-4"
        what="this site's articles"
        :error="articles.error.value"
        @retry="articles.refresh()"
      />

      <div
        v-else-if="!articles.data.value?.data.length"
        class="mt-4 rounded-lg border border-dashed border-border-strong bg-panel px-6 py-12 text-center"
      >
        <p class="text-[0.8125rem] font-medium">
          {{ filtered ? 'Nothing matches those filters' : 'No articles yet' }}
        </p>
      </div>

      <div v-else class="mt-4 overflow-x-auto rounded-lg border border-border bg-panel">
        <table class="w-full min-w-3xl border-collapse text-[0.8125rem]">
          <thead>
            <tr class="border-b border-border text-fg-muted">
              <th scope="col" class="px-4 py-2.5 text-start font-medium">Title</th>
              <th scope="col" class="px-4 py-2.5 text-start font-medium">Status</th>
              <th scope="col" class="px-4 py-2.5 text-start font-medium">Category</th>
              <th scope="col" class="px-4 py-2.5 text-start font-medium">Author</th>
              <th scope="col" class="px-4 py-2.5 text-end font-medium">Edited</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="article in articles.data.value.data"
              :key="article.id"
              class="border-b border-border transition-colors last:border-b-0 hover:bg-bg-subtle"
              :class="{ 'opacity-70': article.deleted }"
            >
              <td class="px-4 py-2.5">
                <NuxtLink
                  :to="`/sites/${siteId}/articles/${article.id}`"
                  class="block max-w-md truncate font-medium underline-offset-2 hover:text-accent hover:underline"
                  :class="{ 'line-through': article.deleted }"
                  :title="article.title"
                >
                  {{ article.title }}
                </NuxtLink>
                <span class="mt-0.5 block max-w-md truncate font-mono text-xs text-fg-subtle">{{ article.slug }}</span>
              </td>
              <td class="px-4 py-2.5">
                <div class="flex flex-wrap items-center gap-1.5">
                  <StatusPill :status="article.status" />
                  <span
                    v-if="article.deleted"
                    class="rounded-full border border-border bg-danger-surface px-2 py-0.5 text-xs font-medium text-danger"
                    :title="article.deletedAt ? `Deleted ${absolute(article.deletedAt)}` : undefined"
                  >
                    Deleted
                  </span>
                </div>
              </td>
              <td class="px-4 py-2.5 text-fg-muted">{{ article.categoryName ?? '—' }}</td>
              <td class="px-4 py-2.5 text-fg-muted">{{ article.authorName }}</td>
              <td class="whitespace-nowrap px-4 py-2.5 text-end text-fg-muted" :title="absolute(article.updatedAt)">
                {{ relative(article.updatedAt) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <nav v-if="totalPages > 1" class="mt-4 flex items-center justify-between text-[0.8125rem]" aria-label="Pagination">
        <button
          type="button"
          :disabled="page <= 1"
          class="rounded-md border border-border bg-panel px-3 py-1.5 transition-colors hover:bg-bg-sunken disabled:opacity-40"
          @click="page--"
        >
          Previous
        </button>
        <span class="tnum text-fg-muted">Page {{ page }} of {{ totalPages }}</span>
        <button
          type="button"
          :disabled="page >= totalPages"
          class="rounded-md border border-border bg-panel px-3 py-1.5 transition-colors hover:bg-bg-sunken disabled:opacity-40"
          @click="page++"
        >
          Next
        </button>
      </nav>
    </section>
  </div>
</template>
