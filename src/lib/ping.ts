import type { PingHistory } from './api'
import type { PingTask } from './types'

/** Single bucket of a probe task; `avg` is `null` when missing or when all probes were lost (`-1` in Komari). */
export interface PingPoint {
  time: number
  avg: number | null
  min: number | null
  max: number | null
  /** Packet-loss ratio in `[0, 1]`, or `null` when no probes were recorded. */
  loss: number | null
}

export interface PingLineData {
  id: string
  name: string
  /** `--ping-N` palette index (`0..5`) assigned by global task order so each carrier keeps a consistent color. */
  slot: number
  points: PingPoint[]
}

/** Number of distinct `--ping-*` color tokens; tasks beyond 6 wrap modulo `PING_SLOTS`. */
export const PING_SLOTS = 6

const valid = (v: number | undefined) => (v === undefined || v < 0 ? null : v)

/**
 * Aligns all probe tasks onto a shared bucket grid (UTC seconds) and trims leading empty buckets.
 */
export function buildPingLines(h: PingHistory, tasks: PingTask[], slots: Map<string, number>): PingLineData[] {
  const step = h.interval * 1000
  const first = Math.floor(h.start / step) * step
  const times: number[] = []
  for (let t = first; t <= h.end; t += step) times.push(t)
  const lines = tasks.map((task) => {
    const id = String(task.id)
    const l = h.lines.get(id)
    return {
      id,
      name: task.name,
      slot: slots.get(id) ?? 0,
      points: times.map((t) => ({ time: t / 1000, avg: valid(l?.avg.get(t)), min: valid(l?.min.get(t)), max: valid(l?.max.get(t)), loss: l?.loss.get(t) ?? null })),
    }
  })
  const start = times.findIndex((_, i) => lines.some((l) => l.points[i].avg !== null || l.points[i].loss !== null))
  if (start < 0) return lines.map((l) => ({ ...l, points: [] }))
  return lines.map((l) => ({ ...l, points: l.points.slice(start) }))
}

export const ms = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v < 10 ? v.toFixed(1) : v.toFixed(0))

/** Formats packet-loss percentage compactly (`0%`, `<0.1%`, `0.4%`, `12%`) so non-zero loss never rounds to `0%`. */
export const lossText = (pct: number) => (pct <= 0 ? '0%' : pct < 0.1 ? '<0.1%' : `${pct < 0.95 ? pct.toFixed(1) : Math.round(pct)}%`)
