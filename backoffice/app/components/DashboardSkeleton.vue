<script setup lang="ts">
/**
 * The dashboard before its data arrives: the same frame, the same panel
 * sizes, so the page does not jump when the numbers land. Shown only on a
 * client navigation — SSR always renders real data.
 */
</script>

<template>
  <div aria-busy="true">
    <p class="sr-only" role="status">Loading the dashboard</p>

    <div class="flex flex-wrap items-end justify-between gap-x-8 gap-y-6 pb-8 pt-2 lg:pt-4" aria-hidden="true">
      <div class="min-w-0">
        <p class="eyebrow flex items-center gap-3">
          Overview <span class="h-px w-12 bg-border-strong" />
        </p>
        <div class="skeleton mt-4 h-10 w-72 max-w-full sm:h-11 sm:w-96" />
        <div class="skeleton mt-4 h-4 w-80 max-w-full" />
      </div>
      <div class="flex w-full items-center gap-4 sm:w-auto">
        <div class="skeleton h-12 flex-1 rounded-full sm:w-72 sm:flex-none" />
        <div class="skeleton hidden h-12 w-36 sm:block" />
      </div>
    </div>

    <div class="space-y-5" aria-hidden="true">
      <section class="surface p-6 sm:p-7">
        <div class="grid grid-cols-1 gap-7 xl:grid-cols-[minmax(21rem,24rem)_minmax(0,1fr)] xl:gap-0">
          <div class="flex items-center gap-6 xl:border-e xl:border-border xl:pe-8">
            <div class="skeleton size-20 shrink-0 rounded-[var(--radius-lg)] sm:size-24" />
            <div class="flex-1">
              <div class="skeleton h-4 w-24" />
              <div class="skeleton mt-3 h-12 w-40" />
              <div class="skeleton mt-3 h-4 w-44" />
            </div>
          </div>
          <div class="relative h-[220px] xl:ms-8">
            <div class="skeleton absolute inset-x-0 bottom-7 top-10 rounded-[var(--radius-md)]" />
          </div>
        </div>
      </section>

      <div class="grid grid-cols-1 gap-5 min-[420px]:grid-cols-2 xl:grid-cols-4">
        <section v-for="n in 4" :key="n" class="surface flex min-h-[10.5rem] flex-col justify-between p-6">
          <div class="skeleton size-7 rounded-md" />
          <div>
            <div class="skeleton h-10 w-20" />
            <div class="skeleton mt-3 h-3.5 w-32" />
          </div>
        </section>
      </div>

      <div class="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section v-for="n in 2" :key="n" class="surface p-6 sm:p-7">
          <div class="mb-6 flex justify-between">
            <div class="skeleton h-5 w-44" />
            <div class="skeleton h-4 w-16" />
          </div>
          <div class="space-y-5">
            <div v-for="r in 3" :key="r" class="flex items-center gap-4">
              <div class="skeleton size-11 shrink-0" :class="n === 1 ? 'rounded-full' : 'h-12 w-20'" />
              <div class="flex-1 space-y-2">
                <div class="skeleton h-4" :class="r === 2 ? 'w-1/2' : 'w-2/3'" />
                <div class="skeleton h-3 w-1/3" />
              </div>
              <div class="skeleton h-4 w-12" />
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>
