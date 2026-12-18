/**
 * "New article": create a draft with a working title and open the editor.
 * Shared by the dashboard header and the article list, so both entry points
 * behave identically.
 */
export function useNewArticle() {
  const { create } = useArticleActions()
  const { parse } = useApiError()
  const creating = ref(false)
  const error = ref<string | null>(null)

  async function start() {
    creating.value = true
    error.value = null
    try {
      const article = await create({ title: 'Untitled article' })
      await navigateTo(`/articles/${article.id}`)
    }
    catch (e) {
      error.value = parse(e).message
      creating.value = false
    }
  }

  return { start, creating, error }
}
