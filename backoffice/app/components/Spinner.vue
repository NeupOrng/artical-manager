<script setup lang="ts">
/**
 * A small activity indicator for an action in progress. Decorative: the text
 * beside it says what is happening. Under reduced motion it stops turning and
 * reads as a static arc (see the reduced-motion rule in main.css).
 */
withDefaults(defineProps<{ size?: number }>(), { size: 16 })
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    class="shrink-0 animate-spin"
  >
    <circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-opacity="0.25" stroke-width="1.75" />
    <path d="M14.25 8A6.25 6.25 0 0 0 8 1.75" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" />
  </svg>
</template>
