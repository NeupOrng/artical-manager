import type {
  AnalyticsRange,
  AppointAdminInput,
  AppointedAdmin,
  Author,
  AuthorList,
  CreatedSite,
  DashboardAnalytics,
  InviteAuthorInput,
  InvitedAuthor,
  OversightArticleDetail,
  OversightArticleList,
  OversightStatusFilter,
  PlatformTenant,
  PlatformTenantInput,
  PlatformTenantList,
  PlatformTenantPatch,
  SiteCredentials,
} from '~/types/api'

/**
 * The operator's view of every site, and creating one.
 *
 * Reads use `useRequestFetch()` so the session cookie survives SSR (see
 * useMe()); writes use `$fetch` because they only run from a user action. The
 * list shares its key with `usePlatformAuthors`, so a refresh from either
 * updates both.
 */
export function usePlatformSites() {
  const requestFetch = useRequestFetch()

  const { data, ...rest } = useAsyncData<PlatformTenantList>(
    'platform-tenants',
    () => requestFetch<PlatformTenantList>('/api/backend/platform/tenants'),
  )

  const sites = computed<PlatformTenant[]>(() => data.value?.data ?? [])

  /** The credentials come back ONCE; the caller owns them and must not store them. */
  async function create(input: PlatformTenantInput): Promise<CreatedSite> {
    const created = await $fetch<CreatedSite>('/api/backend/platform/tenants', {
      method: 'POST',
      body: input,
    })
    await rest.refresh()
    return created
  }

  return { sites, data, ...rest, create }
}

/**
 * One site, for its detail page. There is no "get one" endpoint: the site comes
 * from the list, which already carries everything the page shows.
 */
export function usePlatformSite(id: Ref<string>) {
  const requestFetch = useRequestFetch()
  const list = usePlatformSites()

  const site = computed(() => list.sites.value.find(s => s.id === id.value) ?? null)

  const authorsKey = `platform-site-authors-${id.value}`
  const {
    data: authorData,
    refresh: refreshAuthors,
    status: authorStatus,
    error: authorError,
  } = useAsyncData<AuthorList>(
    authorsKey,
    () => requestFetch<AuthorList>(`/api/backend/platform/tenants/${id.value}/authors`),
  )
  const authors = computed<Author[]>(() => authorData.value?.data ?? [])

  const base = () => `/api/backend/platform/tenants/${id.value}`

  async function update(patch: PlatformTenantPatch): Promise<PlatformTenant> {
    const updated = await $fetch<PlatformTenant>(base(), { method: 'PATCH', body: patch })
    await list.refresh()
    return updated
  }

  /** The new secret, once. The old one stops working immediately. */
  async function regenerate(): Promise<SiteCredentials> {
    const credentials = await $fetch<SiteCredentials>(`${base()}/credentials/regenerate`, {
      method: 'POST',
    })
    await list.refresh()
    return credentials
  }

  async function appointAdmin(input: AppointAdminInput): Promise<AppointedAdmin> {
    const result = await $fetch<AppointedAdmin>(`${base()}/admin`, {
      method: 'POST',
      body: input,
    })
    await Promise.all([list.refresh(), refreshAuthors()])
    return result
  }

  async function invite(input: InviteAuthorInput): Promise<InvitedAuthor> {
    const created = await $fetch<InvitedAuthor>(`${base()}/authors`, {
      method: 'POST',
      body: input,
    })
    await Promise.all([refreshAuthors(), list.refresh()])
    return created
  }

  return {
    site,
    listStatus: list.status,
    listError: list.error,
    refreshList: list.refresh,
    authors,
    authorStatus,
    authorError,
    refreshAuthors,
    update,
    regenerate,
    appointAdmin,
    invite,
  }
}

export interface OversightFilters {
  status?: OversightStatusFilter
  search?: string
  page: number
  perPage: number
}

/** Read-only oversight of one site's articles, plus the two moderation actions. */
export function usePlatformContent(
  id: Ref<string>,
  filters: Ref<OversightFilters>,
  range: Ref<AnalyticsRange>,
) {
  const requestFetch = useRequestFetch()
  const tz = useViewerTimeZone()
  const base = () => `/api/backend/platform/tenants/${id.value}`

  // Same shape as GET dashboard/analytics, in the viewer's days.
  const dashboard = useAsyncData<DashboardAnalytics>(
    `platform-site-dashboard-${id.value}`,
    () => requestFetch<DashboardAnalytics>(`${base()}/dashboard`, {
      query: { range: range.value, tz: tz.value },
    }),
    { watch: [range, tz] },
  )

  const articles = useAsyncData<OversightArticleList>(
    `platform-site-articles-${id.value}`,
    () => requestFetch<OversightArticleList>(`${base()}/articles`, {
      query: {
        status: filters.value.status,
        search: filters.value.search || undefined,
        limit: filters.value.perPage,
        offset: (filters.value.page - 1) * filters.value.perPage,
      },
    }),
    { watch: [filters] },
  )

  return { dashboard, articles }
}

export function usePlatformArticle(siteId: Ref<string>, articleId: Ref<string>) {
  const requestFetch = useRequestFetch()
  const base = () => `/api/backend/platform/tenants/${siteId.value}/articles/${articleId.value}`

  const result = useAsyncData<OversightArticleDetail>(
    `platform-article-${articleId.value}`,
    () => requestFetch<OversightArticleDetail>(base()),
  )

  /** Unpublishes. The site's team sees it as a draft again. */
  async function forceDraft(): Promise<void> {
    await $fetch(`${base()}/force-draft`, { method: 'POST' })
    await result.refresh()
  }

  /** Soft delete. Not undoable from the UI. */
  async function remove(): Promise<void> {
    await $fetch(base(), { method: 'DELETE' })
    await result.refresh()
  }

  return { ...result, forceDraft, remove }
}
