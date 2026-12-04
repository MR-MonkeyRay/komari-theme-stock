import { describe, expect, it } from 'vitest'
import type { Candle } from '../../lib/candles'
import type { PingLineData } from '../../lib/ping'
import { klineBucketText, pingBucketText } from './chartAnnounce'

const EN: Record<string, string> = {
  'chart.open': 'Start',
  'chart.high': 'Max',
  'chart.low': 'Min',
  'chart.close': 'End',
  'chart.avg': 'Avg',
  'chart.noSamples': 'No samples reported',
  'chart.readingSep': ', ',
  'ping.loss': 'Loss',
}

const ZH: Record<string, string> = {
  'chart.open': '首',
  'chart.high': '高',
  'chart.low': '低',
  'chart.close': '末',
  'chart.avg': '均',
  'chart.noSamples': '无上报样本',
  'chart.readingSep': '，',
  'ping.loss': '丢包',
}

const makeT = (dict: Record<string, string>) => (key: string) => dict[key] ?? key
const fmtPct = (v: number) => `${v.toFixed(1)}%`
const fmtGiB = (v: number) => v.toFixed(v >= 100 ? 1 : 2)

const sampleCandle: Candle = { time: 1700000000, open: 1.2, high: 2.1, low: 0.4, close: 1.8, avg: 1.5 }

describe('klineBucketText', () => {
  it('formats candle mode with start, high, low and end in en and zh-CN', () => {
    expect(klineBucketText('12-03 14:00', sampleCandle, false, fmtPct, makeT(EN))).toBe('12-03 14:00, Start 1.2%, Max 2.1%, Min 0.4%, End 1.8%')
    expect(klineBucketText('12-03 14:00', sampleCandle, false, fmtPct, makeT(ZH))).toBe('12-03 14:00，首 1.2%，高 2.1%，低 0.4%，末 1.8%')
  })

  it('formats line mode with average, high and low in en and zh-CN', () => {
    expect(klineBucketText('12-03 14:00', sampleCandle, true, fmtPct, makeT(EN))).toBe('12-03 14:00, Avg 1.5%, Max 2.1%, Min 0.4%')
    expect(klineBucketText('12-03 14:00', sampleCandle, true, fmtPct, makeT(ZH))).toBe('12-03 14:00，均 1.5%，高 2.1%，低 0.4%')
  })

  it('uses the chart formatter', () => {
    const mem: Candle = { time: 1700000000, open: 3.25, high: 4.5, low: 3.1, close: 4.12, avg: 3.8 }
    expect(klineBucketText('12-03 14:00', mem, true, fmtGiB, makeT(EN))).toBe('12-03 14:00, Avg 3.80, Max 4.50, Min 3.10')
  })

  it('formats an empty bucket with time and chart.noSamples in en and zh-CN', () => {
    expect(klineBucketText('12-03 14:00', null, false, fmtPct, makeT(EN))).toBe('12-03 14:00, No samples reported')
    expect(klineBucketText('12-03 14:00', null, true, fmtPct, makeT(ZH))).toBe('12-03 14:00，无上报样本')
  })
})

const pingLines: PingLineData[] = [
  {
    id: '1',
    name: 'CT',
    slot: 0,
    points: [
      { time: 100, avg: 23.6, min: 20, max: 28, loss: 0 },
      { time: 160, avg: 4.24, min: 3.9, max: 5.1, loss: 0.05 },
      { time: 220, avg: null, min: null, max: null, loss: 1 },
      { time: 280, avg: null, min: null, max: null, loss: null },
      { time: 340, avg: 15, min: 14, max: 16, loss: 0.0005 },
    ],
  },
  {
    id: '2',
    name: 'CU',
    slot: 1,
    points: [
      { time: 100, avg: 18.2, min: 17, max: 19, loss: null },
      { time: 160, avg: null, min: null, max: null, loss: null },
      { time: 220, avg: 9.84, min: 9.2, max: 10.5, loss: 0.004 },
      { time: 280, avg: null, min: null, max: null, loss: 0 },
      { time: 340, avg: 12, min: 11, max: 13, loss: 0 },
    ],
  },
]

describe('pingBucketText', () => {
  it('formats all lines when none is selected and omits zero or null loss in en and zh-CN', () => {
    expect(pingBucketText('12-03 14:00', pingLines, null, 0, makeT(EN))).toBe('12-03 14:00, CT 24ms, CU 18ms')
    expect(pingBucketText('12-03 14:00', pingLines, null, 0, makeT(ZH))).toBe('12-03 14:00，CT 24ms，CU 18ms')
  })

  it('includes loss when above zero and marks lines without samples in en and zh-CN', () => {
    expect(pingBucketText('12-03 14:05', pingLines, null, 1, makeT(EN))).toBe('12-03 14:05, CT 4.2ms Loss 5%, CU No samples reported')
    expect(pingBucketText('12-03 14:05', pingLines, null, 1, makeT(ZH))).toBe('12-03 14:05，CT 4.2ms 丢包 5%，CU 无上报样本')
  })

  it('announces full packet loss without noSamples and formats fractional loss with lossText', () => {
    expect(pingBucketText('12-03 14:10', pingLines, null, 2, makeT(EN))).toBe('12-03 14:10, CT Loss 100%, CU 9.8ms Loss 0.4%')
    expect(pingBucketText('12-03 14:10', pingLines, null, 2, makeT(ZH))).toBe('12-03 14:10，CT 丢包 100%，CU 9.8ms 丢包 0.4%')
    expect(pingBucketText('12-03 14:20', pingLines, null, 4, makeT(EN))).toBe('12-03 14:20, CT 15ms Loss <0.1%, CU 12ms')
  })

  it('announces only the selected line when one is chosen', () => {
    expect(pingBucketText('12-03 14:05', pingLines, '1', 1, makeT(EN))).toBe('12-03 14:05, CT 4.2ms Loss 5%')
    expect(pingBucketText('12-03 14:05', pingLines, '2', 1, makeT(ZH))).toBe('12-03 14:05，CU 无上报样本')
  })

  it('falls back to all lines if selected id is absent and handles empty buckets or lines', () => {
    expect(pingBucketText('12-03 14:00', pingLines, 'missing', 0, makeT(EN))).toBe('12-03 14:00, CT 24ms, CU 18ms')
    expect(pingBucketText('12-03 14:15', pingLines, null, 3, makeT(EN))).toBe('12-03 14:15, CT No samples reported, CU No samples reported')
    expect(pingBucketText('12-03 14:15', [], null, 0, makeT(ZH))).toBe('12-03 14:15，无上报样本')
  })
})
