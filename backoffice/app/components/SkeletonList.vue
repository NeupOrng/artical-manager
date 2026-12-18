<script setup lang="ts">
/**
 * A list of people (authors, platform admins, a site's people) before it
 * loads: name and status pill, a contact line, and — where the real rows have
 * them — action buttons on the right.
 */
withDefaults(defineProps<{
  rows?: number
  status: string
  /** The real list sits in a bordered panel (admins, people) or bare (authors). */
  bordered?: boolean
  /** Real rows carry action buttons on the right. */
  actions?: boolean
  /**
   * person: name + status pill, a contact line.
   * category: reorder arrows, name + slug, a description line, and small
   * text actions ("2 articles · Edit · Retire") on the right.
   */
  shape?: 'person' | 'category'
  /** A third, smaller line under the contact (e.g. "6 published · 1 draft"). */
  detail?: boolean
}>(), { rows: 4, bordered: true, actions: false, shape: 'person', detail: false })

const NAME = ['w-32', 'w-40', 'w-28', 'w-36']
const META = ['w-56', 'w-48', 'w-64', 'w-52']
</script>

<template>
  <div aria-busy="true">
    <p class="sr-only" role="status">{{ status }}</p>
    <ul
      class="divide-y divide-border"
      :class="bordered && 'rounded-lg border border-border bg-panel'"
      aria-hidden="true"
    >
      <li
        v-for="r in rows"
        :key="r"
        class="flex items-center justify-between"
        :class="[bordered ? 'px-4' : '', shape === 'category' ? 'gap-3 py-3' : 'gap-4', !bordered ? 'py-4' : shape === 'person' ? 'py-3.5' : '']"
      >
        <div v-if="shape === 'category'" class="flex flex-col gap-1.5" >
          <div class="skeleton h-2 w-2.5 rounded-sm" />
          <div class="skeleton h-2 w-2.5 rounded-sm" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <div class="skeleton h-4" :class="NAME[r % NAME.length]" />
            <div v-if="shape === 'person'" class="skeleton h-5 w-16 rounded-full" />
            <div v-else class="skeleton h-3 w-28" />
          </div>
          <div class="skeleton mt-2 h-3 max-w-full" :class="META[r % META.length]" />
          <div v-if="detail" class="skeleton mt-2 h-2.5 w-44 max-w-full" />
        </div>
        <div v-if="shape === 'category'" class="hidden items-center gap-4 sm:flex">
          <div class="skeleton h-3 w-16" />
          <div class="skeleton h-3 w-7" />
          <div class="skeleton h-3 w-10" />
        </div>
        <div v-else-if="actions" class="hidden gap-2 self-start sm:flex">
          <div class="skeleton h-8 w-24 rounded-md" />
          <div class="skeleton h-8 w-32 rounded-full" />
        </div>
      </li>
    </ul>
  </div>
</template>
