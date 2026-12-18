<template>
  <!--
    THESIS: A cosy midnight-blue workroom for ten people who open it daily —
    chosen 2026-12-18 over the earlier light "category standard" (PRODUCT.md).
    OWN-WORLD: Dark navy ground, translucent panels with a faint lit rim, one
    blue accent carrying meaning. Glass on the frame, never on the data: tables
    and forms stay flat and dense. Inter; mono for identifiers only.
    STORY: An editor opens this and knows within seconds how the site is reading
    and what is waiting on them.
    FIRST VIEWPORT: Sidebar left, account menu top right; on the dashboard, the
    views figure and daily chart, then four figures, then activity.
  -->
  <!-- Every navigation shows progress at the top edge: pages await their data
       before they swap in, so without this a slow request looks like a dead
       click. -->
  <NuxtLoadingIndicator color="linear-gradient(90deg, #2560b9, #4e9df4, #9bd7fe)" :height="3" :throttle="120" />
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
