<script setup lang="ts">
/**
 * One article on one site, READ-ONLY, for a super admin. Nothing here edits
 * content: the editor is mounted `readonly` (no toolbar, not editable) and the
 * only actions are the two moderation ones, each behind a confirmation that
 * says who sees the effect.
 */
const route = useRoute()
const siteId = computed(() => route.params.id as string)
const articleId = computed(() => route.params.articleId as string)

const { data: me } = await useMe()
const { parse } = useApiError()
const { absolute } = useRelativeTime()
const { data: article, status, error, refresh, forceDraft, remove } = usePlatformArticle(siteId, articleId)

const may = computed(() => me.value?.platformPermissions?.includes('platform.oversee_content') ?? false)

const confirming = ref<'draft' | 'delete' | null>(null)
const busy = ref(false)
const dialogError = ref<string | null>(null)
const flash = ref<string | null>(null)

async function confirm() {
  busy.value = true
  dialogError.value = null
  try {
    if (confirming.value === 'draft') {
      await forceDraft()
      flash.value = 'Returned to draft. It is no longer live.'
    }
    else {
      await remove()
      flash.value = 'Deleted.'
    }
    confirming.value = null
  }
  catch (e) {
    dialogError.value = parse(e).message
  }
  finally {
    busy.value = false
  }
}

useHead({ title: computed(() => `${article.value?.title ?? 'Article'} · Artical`) })
</script>

<template>
  <div>
    <NuxtLink
      :to="{ path: `/sites/${siteId}`, query: { tab: 'content' } }"
      class="text-[0.8125rem] text-fg-muted underline-offset-2 transition-colors hover:text-accent hover:underline"
    >
      ← Back to the site
    </NuxtLink>

    <div v-if="status === 'pending' && !article" class="mt-4 h-64 animate-pulse rounded-lg border border-border bg-bg-sunken" />

    <LoadFailure v-else-if="error" class="mt-4" what="this article" :error="error" @retry="refresh()" />

    <template v-else-if="article">
      <header class="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <StatusPill :status="article.status" />
            <span
              v-if="article.deleted"
              class="rounded-full border border-border bg-danger-surface px-2 py-0.5 text-xs font-medium text-danger"
            >
              Deleted
            </span>
          </div>
          <h1 class="mt-2 text-xl font-semibold" :class="{ 'line-through': article.deleted }">
            {{ article.title }}
          </h1>
          <p class="mt-1 text-[0.8125rem] text-fg-muted">
            By {{ article.authorName }}<template v-if="article.categoryName"> · {{ article.categoryName }}</template>
            · <span class="font-mono text-xs">{{ article.slug }}</span>
          </p>
          <p v-if="article.deletedAt" class="mt-1 text-xs text-fg-subtle">
            Deleted {{ absolute(article.deletedAt) }}
          </p>
        </div>

        <div v-if="may" class="flex flex-wrap gap-2">
          <button
            v-if="article.status === 'published' && !article.deleted"
            type="button"
            class="rounded-md border border-border bg-bg px-3 py-1.5 text-[0.8125rem] font-medium transition-colors hover:bg-bg-sunken"
            @click="confirming = 'draft'"
          >
            Force to draft
          </button>
          <button
            v-if="!article.deleted"
            type="button"
            class="rounded-md border border-border bg-bg px-3 py-1.5 text-[0.8125rem] font-medium text-danger transition-colors hover:bg-bg-sunken"
            @click="confirming = 'delete'"
          >
            Delete
          </button>
        </div>
      </header>

      <p v-if="flash" class="mt-4 rounded-md border border-border bg-live-surface px-3 py-2 text-[0.8125rem] text-live" role="status">
        {{ flash }}
      </p>

      <div class="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <ArticleEditor
          :model-value="article.content"
          readonly
        />
        <aside class="space-y-4 self-start rounded-lg border border-border bg-panel p-4 text-[0.8125rem]">
          <div>
            <p class="font-medium">Excerpt</p>
            <p class="mt-1 text-fg-muted">
              {{ article.excerpt || 'None' }}
            </p>
          </div>
          <div>
            <p class="font-medium">Cover image</p>
            <img
              v-if="article.coverImage"
              :src="article.coverImage"
              alt=""
              class="mt-1 w-full rounded-md border border-border"
            >
            <p v-else class="mt-1 text-fg-muted">
              None
            </p>
          </div>
          <div v-if="article.publishedAt">
            <p class="font-medium">Published</p>
            <p class="mt-1 text-fg-muted">
              {{ absolute(article.publishedAt) }}
            </p>
          </div>
        </aside>
      </div>
    </template>

    <ConfirmDialog
      v-if="confirming === 'draft'"
      title="Force this article back to draft?"
      confirm-label="Force to draft"
      :busy="busy"
      :error="dialogError"
      @confirm="confirm"
      @cancel="confirming = null; dialogError = null"
    >
      <p>
        It disappears from the live site, and the site's team will see it as a
        draft again. They can publish it again.
      </p>
    </ConfirmDialog>

    <ConfirmDialog
      v-if="confirming === 'delete'"
      title="Delete this article?"
      confirm-label="Delete article"
      danger
      :busy="busy"
      :error="dialogError"
      @confirm="confirm"
      @cancel="confirming = null; dialogError = null"
    >
      <p>
        If it is live, it comes down. <strong class="text-fg">The site's team will no longer see it</strong>
        in their article list.
      </p>
      <p>This cannot be undone from this screen.</p>
    </ConfirmDialog>
  </div>
</template>
