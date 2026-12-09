import type { Time } from 'lightweight-charts'
import { clock, monthDay } from '../../lib/format'

// Separated from `chartBase.ts` (type-only `lightweight-charts` import) so `NodeDetail` and
// `PingPanel` can format timestamps without pulling the chart runtime into their chunk.
export function crosshairLabel(time: Time) {
  const ms = (time as number) * 1000
  return `${monthDay(ms, false)} ${clock(ms, false)}`
}
