<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import type { IconName } from '~/components/AppIcon.vue'

/**
 * One KPI: icon, figure, label, and optionally a link, a comparison, or a
 * small visual (default slot).
 *
 * `value: null` renders an em dash, never a zero — an unknown is not a zero
 * (backoffice/CLAUDE.md, Dashboard). `state` separates "still loading" and
 * "failed" from "loaded".
 *
 * When `to` is set the WHOLE card is the link (one stretched anchor, so one
 * tab stop and one accessible name), with `action` as its visible cue.
 */
withDefaults(defineProps<{
  icon: IconName
  label: string
  value: number | string | null
  state?: 'loading' | 'ok' | 'error'
  to?: RouteLocationRaw
  action?: string
  /** Shown under the label, e.g. "Of 7 drafts". */
  hint?: string
}>(), { state: 'ok', to: undefined, action: undefined, hint: undefined })

defineSlots<{ default?: () => unknown, aside?: () => unknown }>()
</script>

<template>
  <section
    class="surface flex flex-col justify-between gap-4 p-5 sm:min-h-[10.5rem] sm:gap-5 sm:p-6"
    :class="to && state === 'ok' && 'surface-interactive'"
  >
    <div class="flex items-start justify-between gap-3">
      <AppIcon :name="icon" :size="28" duo class="text-primary-bright" />
      <!-- Top-right: the action cue, or a comparison. -->
      <span v-if="to && action && state === 'ok'" class="inline-flex items-center gap-1.5 text-[0.9375rem] font-medium text-accent">
        {{ action }}
        <AppIcon name="arrow-right" :size="16" />
      </span>
      <slot name="aside" />
    </div>

    <div class="flex items-end justify-between gap-4">
      <div class="min-w-0">
        <div v-if="state === 'loading'" class="skeleton h-10 w-20" aria-hidden="true" />
        <p v-else class="tnum text-[2.5rem] font-semibold leading-none tracking-tight">
          {{ state === 'error' || value === null ? '—' : typeof value === 'number' ? value.toLocaleString() : value }}
        </p>
        <h3 class="mt-2.5 truncate text-[0.9375rem] text-fg-muted">
          <NuxtLink
            v-if="to && state === 'ok'"
            :to="to"
            class="after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-accent"
          >{{ label }}</NuxtLink>
          <template v-else>{{ label }}</template>
        </h3>
        <!-- The caption line is always reserved, so the four figures share a
             baseline whether or not a card has a caption. -->
        <p v-if="state === 'error'" class="mt-1 min-h-5 text-[0.8125rem] text-fg-subtle">Couldn’t load</p>
        <div v-else-if="state === 'loading'" class="mt-1 flex min-h-5 items-center" aria-hidden="true">
          <div v-if="hint" class="skeleton h-3 w-28" />
        </div>
        <p v-else class="mt-1 min-h-5 truncate text-[0.8125rem] text-fg-subtle">{{ hint }}</p>
      </div>
      <slot />
    </div>
  </section>
</template>
