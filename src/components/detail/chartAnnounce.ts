import type { Candle } from '../../lib/candles'
import { lossText, ms, type PingLineData } from '../../lib/ping'

// Kept separate from KLineChart/PingChart (no lightweight-charts runtime import) so Vitest runs it under Node.

type KLineKey = 'chart.open' | 'chart.high' | 'chart.low' | 'chart.close' | 'chart.avg' | 'chart.noSamples' | 'chart.readingSep'
type PingKey = 'chart.noSamples' | 'chart.readingSep' | 'ping.loss'

/** Screen-reader reading for one KLineChart bucket stepped to by keyboard. */
export function klineBucketText(time: string, candle: Candle | null, line: boolean, format: (v: number) => string, t: (key: KLineKey) => string) {
  const sep = t('chart.readingSep')
  if (!candle) return [time, t('chart.noSamples')].join(sep)
  const readings = line
    ? [`${t('chart.avg')} ${format(candle.avg)}`, `${t('chart.high')} ${format(candle.high)}`, `${t('chart.low')} ${format(candle.low)}`]
    : [`${t('chart.open')} ${format(candle.open)}`, `${t('chart.high')} ${format(candle.high)}`, `${t('chart.low')} ${format(candle.low)}`, `${t('chart.close')} ${format(candle.close)}`]
  return [time, ...readings].join(sep)
}

/** Screen-reader reading for one PingChart bucket stepped to by keyboard. */
export function pingBucketText(time: string, lines: readonly PingLineData[], selected: string | null, index: number, t: (key: PingKey) => string) {
  const sep = t('chart.readingSep')
  const one = selected !== null ? lines.find((l) => l.id === selected) : undefined
  const shown = one ? [one] : lines
  if (!shown.length) return [time, t('chart.noSamples')].join(sep)
  const readings = shown.map((l) => {
    const p = l.points[index]
    const avg = p?.avg
    const loss = p?.loss
    const hasAvg = typeof avg === 'number' && Number.isFinite(avg)
    const hasLoss = typeof loss === 'number' && Number.isFinite(loss) && loss > 0
    // All-lost probes report avg null with loss > 0: announce the loss without claiming no samples arrived.
    if (!hasAvg && !hasLoss) return `${l.name} ${t('chart.noSamples')}`
    const parts = [l.name]
    if (hasAvg) parts.push(`${ms(avg)}ms`)
    if (hasLoss) parts.push(`${t('ping.loss')} ${lossText(loss * 100)}`)
    return parts.join(' ')
  })
  return [time, ...readings].join(sep)
}
