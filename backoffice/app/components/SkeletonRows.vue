<script setup lang="ts">
/** Placeholder rows for a list panel that is still loading. Decorative. */
withDefaults(defineProps<{ rows?: number }>(), { rows: 3 })
const widths = ['w-11/12', 'w-3/4', 'w-5/6', 'w-2/3']
</script>

<template>
  <div class="space-y-3.5" aria-hidden="true">
    <div v-for="n in rows" :key="n" class="flex items-center gap-3">
      <div class="skeleton h-3.5 flex-1" :class="widths[(n - 1) % widths.length]" />
      <div class="skeleton h-3.5 w-8" />
    </div>
  </div>
</template>
