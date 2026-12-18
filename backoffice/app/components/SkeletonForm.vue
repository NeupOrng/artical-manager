<script setup lang="ts">
/** A settings form before its values load: labelled fields and a save button. */
withDefaults(defineProps<{ fields?: number, status: string }>(), { fields: 3 })
const LABEL = ['w-14', 'w-24', 'w-16', 'w-20']
</script>

<template>
  <div class="space-y-4 rounded-lg border border-border bg-panel p-4" aria-busy="true">
    <p class="sr-only" role="status">{{ status }}</p>
    <div v-for="n in fields" :key="n" aria-hidden="true">
      <div class="skeleton h-3.5" :class="LABEL[(n - 1) % LABEL.length]" />
      <div class="skeleton mt-2 h-[2.375rem] rounded-md" />
    </div>
    <div class="skeleton h-9 w-28 rounded-md" aria-hidden="true" />
  </div>
</template>
