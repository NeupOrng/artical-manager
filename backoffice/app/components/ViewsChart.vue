<script setup lang="ts">
/**
 * Views per day (daily, NOT cumulative), with a dot on each day something
 * was published.
 *
 * Hand-drawn SVG rather than a chart library — decision M5 in
 * docs/proposals/dashboard-analytics-umami.md, kept through the 2026-12-18
 * redesign. Colours are theme tokens.
 *
 * The line is a MONOTONE cubic (Fritsch–Carlson): smooth, but it never
 * overshoots a data point, so it cannot draw a peak or a dip that is not in
 * the data.
 *
 * Accessible three ways: a text summary on the SVG, arrow-key exploration with
 * an announced readout, and a visually hidden table of every day.
 */
const props = defineProps<{
  days: { date: string, views: number }[]
  published: { date: string, count: number }[]
}>()

/**
 * Drawn at the size it is shown (1 SVG unit = 1 CSS pixel), measured with a
 * ResizeObserver, so labels are a true 12.5px at every width and the height
 * stays fixed. 680 is the SSR guess until the first measurement.
 */
const W = ref(680)
const box = ref<HTMLElement | null>(null)
let observer: ResizeObserver | null = null
onMounted(() => {
  if (!box.value) return
  observer = new ResizeObserver(([entry]) => {
    const w = Math.round(entry?.contentRect.width ?? 0)
    if (w > 0) W.value = w
  })
  observer.observe(box.value)
})
onBeforeUnmount(() => observer?.disconnect())
const H = 196
const PAD = { l: 42, r: 14, t: 40, b: 30 }
const plotW = computed(() => W.value - PAD.l - PAD.r)
const plotH = H - PAD.t - PAD.b

/**
 * Gridlines on round numbers: a "nice" step (1, 2, 2.5 or 5 × 10ⁿ) about a
 * quarter of the peak, and a ceiling that is a whole number of steps. So the
 * labels read 0 / 1K / 2K / 3K, never 1.3K / 2.5K / 3.8K.
 */
const scale = computed(() => {
  const peak = Math.max(0, ...props.days.map(d => d.views))
  if (peak <= 4) return { max: 4, step: 1 }
  const raw = peak / 4
  const pow = 10 ** Math.floor(Math.log10(raw))
  const n = raw / pow
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow
  return { max: step * Math.ceil(peak / step), step }
})
const max = computed(() => scale.value.max)
const gridValues = computed(() =>
  Array.from({ length: Math.round(scale.value.max / scale.value.step) + 1 }, (_, i) => i * scale.value.step))
const last = computed(() => Math.max(1, props.days.length - 1))
const x = (i: number) => PAD.l + (i * plotW.value) / last.value
const y = (v: number) => PAD.t + plotH - (v / max.value) * plotH

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })

/** Monotone cubic through the points (Fritsch–Carlson tangents). */
const line = computed(() => {
  const pts = props.days.map((d, i) => [x(i), y(d.views)] as const)
  const n = pts.length
  if (n === 0) return ''
  if (n === 1) return `M${pts[0]![0]} ${pts[0]![1]}`
  const dx: number[] = []
  const slope: number[] = []
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1]![0] - pts[i]![0]
    slope[i] = (pts[i + 1]![1] - pts[i]![1]) / dx[i]!
  }
  const m: number[] = [slope[0]!]
  for (let i = 1; i < n - 1; i++) {
    m[i] = slope[i - 1]! * slope[i]! <= 0 ? 0 : (slope[i - 1]! + slope[i]!) / 2
  }
  m[n - 1] = slope[n - 2]!
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) { m[i] = 0; m[i + 1] = 0; continue }
    const a = m[i]! / slope[i]!
    const b = m[i + 1]! / slope[i]!
    const h = a * a + b * b
    if (h > 9) {
      const t = 3 / Math.sqrt(h)
      m[i] = t * a * slope[i]!
      m[i + 1] = t * b * slope[i]!
    }
  }
  let d = `M${pts[0]![0].toFixed(1)} ${pts[0]![1].toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i]!
    const [x1, y1] = pts[i + 1]!
    const h = dx[i]! / 3
    d += ` C${(x0 + h).toFixed(1)} ${(y0 + m[i]! * h).toFixed(1)} ${(x1 - h).toFixed(1)} ${(y1 - m[i + 1]! * h).toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`
  }
  return d
})
const area = computed(() =>
  props.days.length
    ? `${line.value} L${x(props.days.length - 1).toFixed(1)} ${y(0)} L${x(0).toFixed(1)} ${y(0)} Z`
    : '')

const publishedOn = computed(() => new Map(props.published.map(p => [p.date, p.count])))
const markers = computed(() =>
  props.days.flatMap((d, i) => (publishedOn.value.get(d.date) ?? 0) > 0 ? [i] : []))

const total = computed(() => props.days.reduce((t, d) => t + d.views, 0))

/** Dates arrive as local YYYY-MM-DD already; format them without shifting zones. */
const label = (date: string, extra: Intl.DateTimeFormatOptions = {}) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric', ...extra })

/** Evenly spaced date labels, always including both ends. */
const ticks = computed(() => {
  const n = props.days.length
  if (!n) return []
  // About one label per 90px of plot, 2 to 5, so they never collide.
  const count = Math.min(n, Math.max(2, Math.min(5, Math.floor(plotW.value / 90) + 1)))
  const idx = new Set(Array.from({ length: count }, (_, k) => Math.round((k * (n - 1)) / Math.max(1, count - 1))))
  return [...idx].map(i => ({ i, text: label(props.days[i]!.date) }))
})

// ── Exploration ────────────────────────────────────────────────────────────

const active = ref<number | null>(null)
const svg = ref<SVGSVGElement | null>(null)
const clamp = (i: number) => Math.min(Math.max(i, 0), props.days.length - 1)

function onPointer(event: PointerEvent) {
  const rect = svg.value?.getBoundingClientRect()
  if (!rect?.width) return
  const px = ((event.clientX - rect.left) / rect.width) * W.value
  active.value = clamp(Math.round(((px - PAD.l) / plotW.value) * last.value))
}

function onKey(event: KeyboardEvent) {
  const n = props.days.length
  const current = active.value ?? n - 1
  const next = ({ ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: n - 1 } as Record<string, number>)[event.key]
  if (next === undefined) return
  event.preventDefault()
  active.value = clamp(next)
}

/**
 * The pinned readout: the day being explored, else the latest day — the
 * figure an editor glances for first. `exploring` keeps the announcement for
 * screen readers to deliberate exploration only.
 */
const shown = computed(() => active.value ?? (props.days.length ? props.days.length - 1 : null))
const exploring = computed(() => active.value !== null)
const readout = computed(() => {
  if (shown.value === null || total.value === 0) return null
  const i = shown.value
  const day = props.days[i]
  if (!day) return null
  return {
    i,
    // Kept away from the edges so the readout never clips.
    left: `clamp(4.5rem, ${((x(i) / W.value) * 100).toFixed(2)}%, calc(100% - 4.5rem))`,
    date: label(day.date, { weekday: 'short' }),
    views: day.views,
    published: publishedOn.value.get(day.date) ?? 0,
  }
})
</script>

<template>
  <div ref="box" class="relative">
    <svg
      ref="svg"
      :viewBox="`0 0 ${W} ${H}`"
      :height="H"
      class="block w-full touch-pan-y rounded-[var(--radius-sm)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
      role="img"
      tabindex="0"
      :aria-label="`Daily views over ${days.length} days, ${total.toLocaleString()} in total. Use the arrow keys to read individual days.`"
      @pointermove="onPointer"
      @pointerleave="active = null"
      @keydown="onKey"
      @focus="active ??= days.length - 1"
      @blur="active = null"
    >
      <defs>
        <linearGradient id="views-fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stop-color="#3c84e6" stop-opacity="0.38" />
          <stop offset="1" stop-color="#3c84e6" stop-opacity="0" />
        </linearGradient>
        <linearGradient id="views-line" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stop-color="#5aa8f6" />
          <stop offset="1" stop-color="#b9ecff" />
        </linearGradient>
      </defs>

      <!-- Horizontal gridlines, labelled compactly (1.5k). -->
      <!-- Vertical guides at the labelled dates. -->
      <line
        v-for="t in ticks"
        :key="`v${t.i}`"
        :x1="x(t.i)"
        :x2="x(t.i)"
        :y1="PAD.t"
        :y2="y(0)"
        stroke="rgb(125 165 225 / 0.08)"
      />
      <g v-for="v in gridValues" :key="v">
        <line :x1="PAD.l" :x2="W - PAD.r" :y1="y(v)" :y2="y(v)" :stroke="v === 0 ? 'rgb(125 165 225 / 0.22)' : 'rgb(125 165 225 / 0.09)'" />
        <text :x="PAD.l - 10" :y="y(v) + 4" text-anchor="end" class="tnum fill-fg-subtle text-[12.5px]">{{ compact.format(v) }}</text>
      </g>

      <path :d="area" fill="url(#views-fill)" />
      <path :d="line" fill="none" stroke="url(#views-line)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />

      <!-- Publish markers sit on the baseline, under the line they explain. -->
      <circle
        v-for="i in markers"
        :key="`m${i}`"
        :cx="x(i)"
        :cy="y(0)"
        r="3.5"
        fill="#9bd7fe"
        stroke="#0f2242"
        stroke-width="2"
      />

      <g v-if="readout">
        <line :x1="x(readout.i)" :x2="x(readout.i)" :y1="PAD.t - 8" :y2="y(0)" stroke="#9bd7fe" stroke-opacity="0.55" stroke-dasharray="3 4" />
        <circle :cx="x(readout.i)" :cy="y(readout.views)" r="9" fill="#4e9df4" fill-opacity="0.25" />
        <circle :cx="x(readout.i)" :cy="y(readout.views)" r="4.5" fill="#d6f2ff" stroke="#4e9df4" stroke-width="2.5" />
      </g>

      <text
        v-for="t in ticks"
        :key="`t${t.i}`"
        :x="x(t.i)"
        :y="H - 6"
        :text-anchor="t.i === 0 ? 'start' : t.i === days.length - 1 ? 'end' : 'middle'"
        class="fill-fg-subtle text-[12.5px]"
      >{{ t.text }}</text>
    </svg>

    <div
      v-if="readout"
      class="pointer-events-none absolute top-0 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-[var(--radius-sm)] border border-border-strong bg-[#0b1d3c]/95 px-3 py-1.5 text-[0.8125rem] shadow-md"
      :style="{ left: readout.left }"
      aria-hidden="true"
    >
      <span class="text-fg-muted">{{ readout.date }}</span>
      <span class="size-1 rounded-full bg-fg-subtle" />
      <span class="tnum font-semibold">{{ readout.views.toLocaleString() }}</span>
      <span v-if="readout.published" class="text-fg-subtle">· {{ readout.published }} published</span>
    </div>

    <!-- Announces keyboard exploration; the visual readout above is hidden from AT. -->
    <p class="sr-only" aria-live="polite">
      <template v-if="readout && exploring">
        {{ readout.date }}: {{ readout.views }} views<template v-if="readout.published">, {{ readout.published }} published</template>
      </template>
    </p>

    <p
      v-if="total === 0"
      class="pointer-events-none absolute inset-0 grid place-items-center text-[0.8125rem] text-fg-muted"
    >
      No views recorded in this period
    </p>

    <table class="sr-only">
      <caption>Views per day</caption>
      <thead>
        <tr><th scope="col">Date</th><th scope="col">Views</th><th scope="col">Published</th></tr>
      </thead>
      <tbody>
        <tr v-for="d in days" :key="d.date">
          <td>{{ label(d.date, { year: 'numeric' }) }}</td>
          <td>{{ d.views }}</td>
          <td>{{ publishedOn.get(d.date) ?? 0 }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
