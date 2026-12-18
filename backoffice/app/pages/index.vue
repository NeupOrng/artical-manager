<script setup lang="ts">
import type { AnalyticsRange } from '~/types/api'

/**
 * The site dashboard, for authors (operators are sent to /sites — they have
 * no site, and a "0 published" tile would state something false).
 *
 * Top to bottom: how is it reading (views + daily chart), the four figures an
 * editor acts on, what happened and what is reading, then the breakdowns.
 *
 * Two sources, never confused (backoffice/CLAUDE.md → Dashboard):
 * - `GET /dashboard` — counts and recent articles, from our database.
 * - `GET /dashboard/analytics?range=` — editorial figures for the range, plus
 *   readership from Umami, which may be `not-connected` / `unavailable`.
 * Every number on this page is one the API returned. Nothing is sample data.
 */
const route = useRoute()
const router = useRouter()

const { data: me } = await useMe()
if (me.value?.kind === 'platform-admin') await navigateTo('/sites', { replace: true })

// Lazy: on a client navigation the page appears at once with its skeleton.
const { data: dashboard, error, status, refresh } = await useDashboard({ lazy: true })

/** The range lives in the URL: shareable, survives refresh. */
const RANGES: AnalyticsRange[] = ['7d', '30d', '90d']
const range = computed<AnalyticsRange>({
  get: () => {
    const q = route.query.range as AnalyticsRange
    return RANGES.includes(q) ? q : '30d'
  },
  set: value => router.replace({ query: { ...route.query, range: value === '30d' ? undefined : value } }),
})
const DAYS: Record<AnalyticsRange, number> = { '7d': 7, '30d': 30, '90d': 90 }
const previousPeriod = computed(() => `previous ${DAYS[range.value]} days`)
const lastPeriod = computed(() => `last ${DAYS[range.value]} days`)

const isAuthor = computed(() => dashboard.value?.kind === 'author')
const {
  data: analytics,
  status: analyticsStatus,
  error: analyticsError,
  refresh: refreshAnalytics,
} = useDashboardAnalytics(range, isAuthor)

/** Contributors see their own work — known from the role before analytics loads. */
const isMine = computed(() => dashboard.value?.kind === 'author' && dashboard.value.role === 'contributor')
const canWrite = computed(() => me.value?.kind === 'author' && me.value.permissions.includes('articles.write'))

const readership = computed(() => {
  const r = analytics.value?.readership
  return r?.status === 'ok' ? r : null
})

/** One word for what the readership panels should show. */
const readershipState = computed<'loading' | 'ok' | 'not-connected' | 'unavailable'>(() => {
  if (analyticsError.value) return 'unavailable'
  if (!analytics.value) return analyticsStatus.value === 'pending' || analyticsStatus.value === 'idle' ? 'loading' : 'unavailable'
  return analytics.value.readership.status
})

/** State of the editorial half of the analytics response. */
const editorialState = computed<'loading' | 'ok' | 'error'>(() =>
  analyticsError.value ? 'error' : analytics.value ? 'ok' : 'loading')

/**
 * Switching range keeps the previous figures on screen while the new ones
 * load — but visibly marked as updating, never passed off as the new range.
 */
const updating = computed(() => analyticsStatus.value === 'pending' && !!analytics.value)

const counts = computed(() =>
  dashboard.value?.kind === 'author' ? (isMine.value ? dashboard.value.mine : dashboard.value.articles) : null)

/**
 * Published per slice of the range, for the small bar visual on the first
 * card: up to seven equal slices, each the sum of `publishedByDay` in it.
 */
const publishedBars = computed(() => {
  const days = analytics.value?.editorial.publishedByDay ?? []
  if (!days.length) return []
  const slices = Math.min(7, days.length)
  const size = Math.ceil(days.length / slices)
  const bars: number[] = []
  for (let i = 0; i < days.length; i += size) bars.push(days.slice(i, i + size).reduce((t, d) => t + d.count, 0))
  return bars
})
const barMax = computed(() => Math.max(1, ...publishedBars.value))

/** Authors who published in the range (the API lists exactly those). */
const activeAuthors = computed(() => analytics.value?.authors ?? null)
/**
 * Initials avatars — there are no profile photos in the data. A stable tone
 * per author (from the id) so the same person keeps the same colour.
 */
const AVATAR_TONES = ['#2f6bc4', '#5b4fb4', '#2c7d68', '#9a5a7a', '#6b6fd0', '#2a7f9e']
const avatarTone = (id: string) =>
  AVATAR_TONES[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR_TONES.length]
const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p.charAt(0).toUpperCase()).join('')

const readyLink = computed(() => ({ path: '/articles', query: { readiness: 'ready', ...(isMine.value ? { mine: '1' } : {}) } }))

const categoryItems = computed(() =>
  (readership.value?.byCategory ?? []).map(c => ({
    key: c.categoryId ?? 'uncategorised',
    label: c.name,
    value: c.views,
    share: c.share,
    note: c.retired ? 'retired' : undefined,
  })))

const sourceItems = computed(() => {
  const sources = readership.value?.sources ?? []
  const total = sources.reduce((t, s) => t + s.views, 0) || 1
  return sources.map(s => ({ key: s.source, label: s.source, value: s.views, share: s.views / total }))
})

const { start: newArticle, creating, error: createError } = useNewArticle()

useHead({ title: 'Dashboard · Artical' })
</script>

<template>
  <div>
    <!-- First load on a client navigation: the page's real shape, so
         nothing jumps when data lands. SSR never shows this. -->
    <DashboardSkeleton v-if="status === 'pending' && !dashboard" />

    <!--
      The middleware redirects 401 and 403, so an error reaching here is almost
      always the backend being down. Say that, and say what is unaffected: the
      public sites serve from cache.
    -->
    <div v-else-if="error" class="surface mt-6 flex items-start gap-4 p-6" role="alert">
      <span class="grid size-10 shrink-0 place-items-center rounded-full bg-danger-surface text-danger" aria-hidden="true">
        <AppIcon name="warning" :size="18" />
      </span>
      <div class="text-[0.8125rem]">
        <p class="text-[0.9375rem] font-semibold">Couldn’t load the dashboard</p>
        <p class="mt-1 max-w-xl text-fg-muted">
          The backend isn’t responding. Your published sites are unaffected —
          they serve from cache — but editing is unavailable until it recovers.
        </p>
        <button type="button" class="mt-4 rounded-full border border-border-strong px-4 py-2 font-medium transition-colors hover:bg-bg-sunken" @click="refresh()">
          Try again
        </button>
      </div>
    </div>

    <template v-else-if="dashboard?.kind === 'author'">
      <!-- ── Header ─────────────────────────────────────────────────────── -->
      <header class="flex flex-wrap items-end justify-between gap-x-6 gap-y-6 pb-8 pt-2 lg:pt-4">
        <div class="min-w-0">
          <p class="eyebrow flex items-center gap-3">
            Overview <span class="h-px w-12 bg-border-strong" aria-hidden="true" />
          </p>
          <h1 class="mt-3 text-[2rem] font-semibold leading-[1.1] tracking-[-0.025em] sm:text-[2.5rem] xl:text-[2.75rem]">
            {{ isMine ? 'Your articles' : 'Article Dashboard' }}
          </h1>
          <p class="mt-3 text-[1rem] text-fg-muted 2xl:text-[1.0625rem]">
            <template v-if="isMine">Track how your articles are reading on {{ dashboard.tenantName }}.</template>
            <template v-else>Track your content performance and manage your publication.</template>
          </p>
        </div>

        <div class="flex w-full flex-wrap items-center gap-3 sm:w-auto 2xl:gap-4">
          <RangeTabs v-model="range" class="w-full sm:w-auto" />
          <span v-if="canWrite" class="hidden h-10 w-px bg-border 2xl:block" aria-hidden="true" />
          <button
            v-if="canWrite"
            type="button"
            :disabled="creating"
            class="inline-flex h-12 w-full items-center justify-center gap-2 rounded-[var(--radius-md)] bg-gradient-to-b from-[#3584ee] to-[#2265cc] px-5 text-[0.9375rem] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.18),0_8px_24px_-10px_rgb(53_132_238/0.7)] transition-[filter] hover:brightness-110 disabled:opacity-60 sm:w-auto"
            @click="newArticle"
          >
            <AppIcon name="plus" :size="18" />
            {{ creating ? 'Creating…' : 'New article' }}
          </button>
        </div>
        <p v-if="createError" role="alert" class="w-full rounded-[var(--radius-md)] bg-danger-surface px-3 py-2 text-[0.8125rem] text-danger">
          {{ createError }}
        </p>
      </header>

      <!-- Everything below follows the range. While a new range loads, the
           old figures stay put but dim and say so. -->
      <div
        class="transition-opacity duration-200"
        :class="updating && 'pointer-events-none opacity-55'"
        :aria-busy="updating"
      >
        <p v-if="updating" class="sr-only" role="status">Updating for the {{ lastPeriod }}</p>
      <!-- ── How is it reading ──────────────────────────────────────────── -->
      <AnalyticsOverview
        :state="readershipState"
        :readership="readership"
        :analytics="analytics ?? null"
        :period="previousPeriod"
        @retry="refreshAnalytics()"
      />

      <!-- ── The four figures ───────────────────────────────────────────── -->
      <div class="mt-5 grid grid-cols-1 gap-5 min-[420px]:grid-cols-2 xl:grid-cols-4">
        <DashboardMetricCard
          icon="article"
          :label="isMine ? 'Your published articles' : 'Published articles'"
          :value="counts?.published ?? null"
          :hint="editorialState === 'ok' ? `${analytics!.editorial.published.current} in ${DAYS[range]} days` : undefined"
        >
          <template #aside>
            <!-- Published per slice of the range: real counts, not decoration. -->
            <div
              v-if="publishedBars.length"
              class="flex h-9 shrink-0 items-end gap-1"
              role="img"
              :aria-label="`Published over the ${lastPeriod}: ${publishedBars.join(', ')}`"
            >
              <span
                v-for="(b, i) in publishedBars"
                :key="i"
                class="w-1.5 rounded-full"
                :class="b ? 'bg-gradient-to-t from-[#2b72dc] to-[#9bd7fe]' : 'bg-[rgb(125_165_225/0.2)]'"
                :style="{ height: `${Math.max(12, (b / barMax) * 100)}%` }"
              />
            </div>
          </template>
        </DashboardMetricCard>

        <DashboardMetricCard
          icon="clock"
          label="Ready to publish"
          :value="analytics?.editorial.pipeline.ready ?? null"
          :state="editorialState"
          :to="readyLink"
          action="View queue"
          :hint="counts ? `Of ${counts.draft} ${counts.draft === 1 ? 'draft' : 'drafts'}` : undefined"
        />

        <!-- Third: unique readers for the site; contributors get no visitor
             figure from the API, so theirs is views per new article. -->
        <DashboardMetricCard
          v-if="!isMine"
          icon="eye"
          label="Unique readers"
          :value="readership?.visitors?.current ?? null"
          :state="readershipState === 'loading' ? 'loading' : 'ok'"
          :hint="readershipState === 'ok' ? `vs. ${previousPeriod}` : 'Analytics not available'"
        >
          <template #aside>
            <DeltaBadge v-if="readership?.visitors" :delta="readership.visitors" />
          </template>
        </DashboardMetricCard>
        <DashboardMetricCard
          v-else
          icon="eye"
          label="Views per new article"
          :value="readership?.firstWeekViewsPerNewArticle ?? null"
          :state="readershipState === 'loading' ? 'loading' : 'ok'"
          :hint="readership && readership.firstWeekViewsPerNewArticle === null ? 'Needs an article at least a week old' : 'In its first 7 days'"
        />

        <DashboardMetricCard
          v-if="!isMine"
          icon="users"
          label="Active authors"
          :value="activeAuthors ? activeAuthors.length : null"
          :state="editorialState"
          :hint="`Published in ${DAYS[range]} days`"
        >
          <template #aside>
            <ul v-if="activeAuthors?.length" class="flex shrink-0 -space-x-2.5" :aria-label="`Active: ${activeAuthors.map(a => a.name).join(', ')}`">
              <li
                v-for="a in activeAuthors.slice(0, 3)"
                :key="a.authorId"
                class="grid size-9 place-items-center rounded-full border-[2.5px] border-[#11264b] text-xs font-semibold text-white"
                :style="{ background: avatarTone(a.authorId) }"
                :title="a.name"
                aria-hidden="true"
              >
                {{ initials(a.name) }}
              </li>
              <li
                v-if="activeAuthors.length > 3"
                class="grid size-9 place-items-center rounded-full border-[2.5px] border-[#11264b] bg-[#1e3a66] text-xs font-semibold text-fg-muted"
                aria-hidden="true"
              >
                +{{ activeAuthors.length - 3 }}
              </li>
            </ul>
          </template>
        </DashboardMetricCard>
        <DashboardMetricCard
          v-else
          icon="pencil"
          label="Your drafts"
          :value="dashboard.mine.draft"
          :to="{ path: '/articles', query: { mine: '1', status: 'draft' } }"
          action="Open"
        />
      </div>

      <!-- ── What happened, and what is reading ─────────────────────────── -->
      <div class="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <RecentActivity :articles="dashboard.recent">
          <template v-if="canWrite" #empty-action>
            <button type="button" class="mt-4 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-[0.8125rem] font-semibold text-primary-fg hover:bg-primary-hover" @click="newArticle">
              <AppIcon name="plus" :size="14" /> Write the first one
            </button>
          </template>
        </RecentActivity>
        <TopPerformingArticles
          :state="readershipState"
          :articles="readership?.topArticles ?? []"
          :period="lastPeriod"
        />
      </div>

      <!-- ── Breakdowns (kept from the previous dashboard) ──────────────── -->
      <div class="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2" :class="!isMine && 'min-[1600px]:grid-cols-4'">
        <section class="surface p-6" aria-labelledby="pipeline-heading">
          <h2 id="pipeline-heading" class="mb-4 text-[1.0625rem] font-semibold">
            {{ isMine ? 'Your drafts' : 'Publishing pipeline' }}
          </h2>
          <SkeletonRows v-if="editorialState === 'loading'" />
          <p v-else-if="editorialState === 'error'" class="text-[0.8125rem] text-fg-muted">Couldn’t load the pipeline.</p>
          <PipelineList v-else :pipeline="analytics!.editorial.pipeline" :mine="isMine" />
        </section>

        <section class="surface p-6" aria-labelledby="category-heading">
          <h2 id="category-heading" class="mb-4 text-[1.0625rem] font-semibold">
            Views by category
          </h2>
          <SkeletonRows v-if="readershipState === 'loading'" />
          <p v-else-if="!readership" class="text-[0.8125rem] text-fg-muted">Appears once view analytics are available.</p>
          <ShareBars v-else :items="categoryItems" empty-text="No article views in this period." />
        </section>

        <!-- Site-wide only: sources cannot be split per author honestly. -->
        <section v-if="!isMine" class="surface p-6" aria-labelledby="sources-heading">
          <h2 id="sources-heading" class="mb-4 text-[1.0625rem] font-semibold">
            Top sources
          </h2>
          <SkeletonRows v-if="readershipState === 'loading'" />
          <p v-else-if="!readership" class="text-[0.8125rem] text-fg-muted">Appears once view analytics are available.</p>
          <ShareBars v-else :items="sourceItems" empty-text="No views in this period." />
        </section>

        <section v-if="!isMine" class="surface p-6" aria-labelledby="authors-heading">
          <h2 id="authors-heading" class="mb-4 text-[1.0625rem] font-semibold">
            Authors <span class="font-normal text-fg-subtle">· {{ lastPeriod }}</span>
          </h2>
          <SkeletonRows v-if="editorialState === 'loading'" />
          <p v-else-if="!activeAuthors" class="text-[0.8125rem] text-fg-muted">Couldn’t load authors.</p>
          <AuthorsPanel v-else :authors="activeAuthors" />
        </section>
      </div>
      </div>
    </template>

    <!--
      Fallback. Without it this page can render NOTHING when the data resolves
      to a shape this build does not know.
    -->
    <div v-else class="surface mt-6 px-6 py-10 text-center">
      <p class="text-[0.9375rem] font-medium">Nothing to show</p>
      <p class="mx-auto mt-1 max-w-sm text-[0.8125rem] text-fg-muted">
        Your account loaded but returned no dashboard. Reloading usually fixes
        it; if it does not, sign out and back in.
      </p>
      <button type="button" class="mt-4 rounded-full border border-border-strong px-4 py-2 text-[0.8125rem] font-medium transition-colors hover:bg-bg-sunken" @click="refresh()">
        Reload
      </button>
    </div>
  </div>
</template>
