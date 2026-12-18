<script setup lang="ts">
import type { ArticleStatus } from '~/types/api'

withDefaults(defineProps<{
  status: ArticleStatus
  /**
   * soft: tinted chip with a dot — for dense tables, where many pills sit in
   * a column and loud fills would drown the titles.
   * solid: filled, white text (>= 4.7:1) — for short lists like the
   * dashboard's activity feed, where each pill stands alone.
   */
  variant?: 'soft' | 'solid'
}>(), { variant: 'soft' })

/**
 * The word is always present and colour only reinforces it. Status conveyed by
 * colour alone is unreadable to anyone who cannot separate the two hues — and
 * here the two states are "the public can see this" and "they cannot", so
 * getting it wrong publishes the wrong thing. PRODUCT.md principle 2.
 */
const STYLE: Record<ArticleStatus, { soft: string, solid: string, dot: string, label: string }> = {
  published: {
    soft: 'border-border bg-live-surface text-live',
    solid: 'border-transparent bg-live-solid text-white',
    dot: 'bg-live',
    label: 'Published',
  },
  draft: {
    soft: 'border-border bg-draft-surface text-draft',
    solid: 'border-transparent bg-draft-solid text-white',
    dot: 'bg-draft',
    label: 'Draft',
  },
}
</script>

<template>
  <span
    class="inline-flex items-center gap-1.5 rounded-full border text-xs font-medium"
    :class="[STYLE[status][variant], variant === 'solid' ? 'px-2.5 py-1' : 'px-2 py-0.5']"
  >
    <span v-if="variant === 'soft'" class="size-1.5 rounded-full" :class="STYLE[status].dot" aria-hidden="true" />
    {{ STYLE[status].label }}
  </span>
</template>
