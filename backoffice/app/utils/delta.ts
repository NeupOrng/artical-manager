import type { Delta } from '~/types/api'

/**
 * A period-over-period change, ready to render. Pure presentation of two
 * numbers the API returned — no business rule lives here.
 *
 * `previous === 0` has no meaningful percentage, so it is reported as
 * "new" rather than as +∞% or a misleading +100%.
 */
export type DeltaView =
  | { kind: 'up' | 'down' | 'flat', percent: number }
  | { kind: 'new' }

export function deltaView(delta: Delta | null | undefined): DeltaView | null {
  if (!delta) return null
  if (delta.previous === 0) return delta.current === 0 ? { kind: 'flat', percent: 0 } : { kind: 'new' }
  const percent = Math.round(((delta.current - delta.previous) / delta.previous) * 100)
  return { kind: percent > 0 ? 'up' : percent < 0 ? 'down' : 'flat', percent: Math.abs(percent) }
}
