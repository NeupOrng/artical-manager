<script setup lang="ts">
/**
 * What a Kratos form looks like before its flow exists: the same fields and
 * button as placeholders, plus a line saying what is happening.
 *
 * Shown while the page fetches the flow, and — on a first visit with no
 * `?flow=` — while the browser is redirected to Kratos to create one. That
 * redirect is a full page load, so this stays on screen until the form
 * replaces it.
 */
withDefaults(defineProps<{
  /** How many input fields the form will have. */
  fields?: number
  /** e.g. "Starting sign-in…". Announced to screen readers. */
  status: string
}>(), { fields: 2 })
</script>

<template>
  <div aria-busy="true">
    <div class="space-y-4" aria-hidden="true">
      <div v-for="n in fields" :key="n">
        <div class="skeleton h-3.5" :class="n % 2 ? 'w-20' : 'w-16'" />
        <div class="skeleton mt-2 h-[2.375rem] rounded-[var(--radius-md)]" />
      </div>
      <div class="skeleton h-[2.375rem] rounded-[var(--radius-md)]" />
    </div>
    <p class="mt-4 flex items-center justify-center gap-2 text-[0.8125rem] text-fg-muted" role="status">
      <Spinner :size="14" />
      {{ status }}
    </p>
  </div>
</template>
