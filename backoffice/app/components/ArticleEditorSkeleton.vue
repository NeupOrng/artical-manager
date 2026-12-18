<script setup lang="ts">
/**
 * The article editor before the article loads: status line, actions, title,
 * a body block, and the side panel of fields — on the editor's own grid, so
 * the writing column does not jump when it arrives.
 *
 * `variant: 'review'` is the operator's read-only page: a heading and byline
 * instead of a title field, and a narrower side panel.
 */
withDefaults(defineProps<{ variant?: 'edit' | 'review' }>(), { variant: 'edit' })
</script>

<template>
  <div aria-busy="true">
    <p class="sr-only" role="status">Loading the article</p>
    <div aria-hidden="true">
      <div class="mt-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div class="flex items-center gap-2">
            <div class="skeleton h-5 w-20 rounded-full" />
            <div class="skeleton h-3 w-24" />
          </div>
          <div v-if="variant === 'review'" class="skeleton mt-3 h-6 w-80 max-w-full" />
          <div class="skeleton mt-2.5 h-3.5 w-40" />
        </div>
        <div class="flex gap-2">
          <div class="skeleton h-9 w-20 rounded-md" />
          <div class="skeleton h-9 w-24 rounded-md" />
        </div>
      </div>

      <div
        class="mt-6 grid gap-6 lg:items-start"
        :class="variant === 'edit'
          ? 'justify-center lg:grid-cols-[minmax(0,40rem)_19rem]'
          : 'lg:grid-cols-[minmax(0,1fr)_16rem]'"
      >
        <!-- The real column takes its width from the editor's content; empty
             placeholders have none, so give them the same 40rem the real
             column is capped at (clamped to the space available). -->
        <div class="space-y-4" :class="variant === 'edit' && 'w-[40rem] max-w-full'">
          <div v-if="variant === 'edit'">
            <div class="skeleton h-3.5 w-10" />
            <div class="skeleton mt-2 h-10 rounded-md" />
          </div>
          <div>
            <div v-if="variant === 'edit'" class="skeleton h-3.5 w-10" />
            <div class="mt-2 space-y-3 rounded-lg border border-border bg-panel p-5">
              <div v-for="n in 9" :key="n" class="skeleton h-3.5" :class="n % 4 === 0 ? 'w-2/3' : 'w-full'" />
            </div>
          </div>
        </div>
        <div class="space-y-4 rounded-lg border border-border bg-panel p-4">
          <div v-for="n in 3" :key="n">
            <div class="skeleton h-3.5 w-20" />
            <div class="skeleton mt-2 rounded-md" :class="n === 2 ? 'h-20' : 'h-9'" />
          </div>
          <div class="skeleton aspect-[1200/630] rounded-md" />
        </div>
      </div>
    </div>
  </div>
</template>
