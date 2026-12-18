<script setup lang="ts">
/**
 * A table that has not loaded yet: the page's REAL column headings over rows
 * of placeholders, in the same frame as the real table. So nothing moves
 * when the data lands, and the reader already knows what is coming.
 */
withDefaults(defineProps<{
  columns: { label: string, align?: 'start' | 'end', /** A second, smaller line (e.g. the slug). */ twoLine?: boolean }[]
  rows?: number
  /** Announced to screen readers, e.g. "Loading articles". */
  status: string
  /** Extra classes for the <table>, to match the real one (e.g. min-w-3xl). */
  tableClass?: string
}>(), { rows: 5, tableClass: '' })

// Varied widths so the rows read as content, not as a grid of identical bars.
// Fixed widths, not fractions: an empty table shrinks its columns to fit,
// so a percentage of the first column would be a sliver.
const FIRST = ['w-64', 'w-52', 'w-72', 'w-44', 'w-60']
const OTHER = ['w-16', 'w-20', 'w-14']
const width = (row: number, col: number) => (col === 0 ? FIRST[row % FIRST.length] : OTHER[(row + col) % OTHER.length])
</script>

<template>
  <div class="overflow-x-auto rounded-lg border border-border bg-panel" aria-busy="true">
    <p class="sr-only" role="status">{{ status }}</p>
    <table class="w-full border-collapse text-[0.8125rem]" :class="tableClass" aria-hidden="true">
      <thead>
        <tr class="border-b border-border text-fg-muted">
          <th
            v-for="c in columns"
            :key="c.label"
            class="px-4 py-2.5 font-medium"
            :class="c.align === 'end' ? 'text-end' : 'text-start'"
          >
            {{ c.label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r" class="border-b border-border last:border-b-0">
          <td v-for="(c, i) in columns" :key="c.label" class="px-4 py-3">
            <div class="skeleton h-3.5 max-w-full" :class="[width(r, i), c.align === 'end' && 'ms-auto']" />
            <div v-if="c.twoLine" class="skeleton mt-2 h-3 w-36" />
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
