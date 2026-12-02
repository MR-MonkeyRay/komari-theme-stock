import type { Time } from 'lightweight-charts'
import { clock, monthDay } from '../../lib/format'

// Kept separate from chartBase.ts so eager callers (NodeDetail, PingPanel) do not pull
// lightweight-charts into the entry chunk.
export function crosshairLabel(time: Time) {
  const ms = (time as number) * 1000
  return `${monthDay(ms, false)} ${clock(ms, false)}`
}
