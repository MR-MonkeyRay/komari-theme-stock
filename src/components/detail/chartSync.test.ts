import { afterEach, describe, expect, it, vi } from 'vitest'
import { bucketAt, resetSync, setPin, togglePin, useChartSync, userGesture, type PointerTarget } from './chartSync'

function makeTarget() {
  const listeners = new Map<string, Set<(e: { pointerId: number }) => void>>()
  const target: PointerTarget = {
    addEventListener(type, fn, opts) {
      if (opts?.signal?.aborted) return
      let set = listeners.get(type)
      if (!set) listeners.set(type, (set = new Set()))
      set.add(fn)
      opts?.signal?.addEventListener('abort', () => set.delete(fn), { once: true })
    },
  }
  return {
    target,
    emit(type: 'pointerup' | 'pointercancel', pointerId: number) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn({ pointerId })
    },
    count(type?: 'pointerup' | 'pointercancel') {
      if (type) return listeners.get(type)?.size ?? 0
      let total = 0
      for (const set of listeners.values()) total += set.size
      return total
    },
  }
}

afterEach(() => {
  resetSync()
  vi.useRealTimers()
})

describe('bucketAt', () => {
  it('matches buckets in a multi-bucket series with and without an explicit interval', () => {
    const times = [100, 160, 220]
    for (const interval of [undefined, 60]) {
      expect(bucketAt(times, 99, interval)).toBe(-1)
      expect(bucketAt(times, 100, interval)).toBe(0)
      expect(bucketAt(times, 159, interval)).toBe(0)
      expect(bucketAt(times, 160, interval)).toBe(1)
      expect(bucketAt(times, 219, interval)).toBe(1)
      expect(bucketAt(times, 220, interval)).toBe(2)
      expect(bucketAt(times, 279, interval)).toBe(2)
      expect(bucketAt(times, 280, interval)).toBe(-1)
    }
  })

  it('matches only the exact time for a single bucket without an interval', () => {
    const times = [100]
    expect(bucketAt(times, 99)).toBe(-1)
    expect(bucketAt(times, 100)).toBe(0)
    expect(bucketAt(times, 101)).toBe(-1)
    expect(bucketAt(times, 130)).toBe(-1)
  })

  it('uses the given interval for a single bucket', () => {
    const times = [100]
    expect(bucketAt(times, 99, 60)).toBe(-1)
    expect(bucketAt(times, 100, 60)).toBe(0)
    expect(bucketAt(times, 130, 60)).toBe(0)
    expect(bucketAt(times, 159, 60)).toBe(0)
    expect(bucketAt(times, 160, 60)).toBe(-1)
  })

  it('falls back to spacing when interval is non-positive and returns -1 on empty series', () => {
    expect(bucketAt([], 100)).toBe(-1)
    expect(bucketAt([], 100, 60)).toBe(-1)
    expect(bucketAt([100, 160], 130, 0)).toBe(0)
    expect(bucketAt([100, 160], 130, -10)).toBe(0)
    expect(bucketAt([100], 130, 0)).toBe(-1)
  })
})

describe('togglePin', () => {
  it('unpins a time inside the same single bucket when interval is provided', () => {
    setPin(130)
    togglePin([100], 100, 60)
    expect(useChartSync.getState().pin).toBeNull()

    setPin(200)
    togglePin([100], 100, 60)
    expect(useChartSync.getState().pin).toBe(100)
  })
})

describe('userGesture', () => {
  it('removes both pointerup and pointercancel listeners when pointerup fires', () => {
    const { target, emit, count } = makeTarget()
    const g = userGesture(target)

    expect(g.active()).toBe(false)
    expect(g.pointed()).toBe(false)

    g.onPointerDown({ pointerId: 1, pointerType: 'mouse' })
    expect(g.active()).toBe(true)
    expect(g.pointed()).toBe(true)
    expect(g.touch()).toBe(false)
    expect(count('pointerup')).toBe(1)
    expect(count('pointercancel')).toBe(1)

    emit('pointerup', 1)
    expect(g.active()).toBe(false)
    expect(count()).toBe(0)
  })

  it('removes both listeners when pointercancel fires', () => {
    const { target, emit, count } = makeTarget()
    const g = userGesture(target)

    g.onPointerDown({ pointerId: 7, pointerType: 'touch' })
    expect(g.active()).toBe(true)
    expect(g.touch()).toBe(true)
    expect(count()).toBe(2)

    emit('pointercancel', 7)
    expect(g.active()).toBe(false)
    expect(count()).toBe(0)
  })

  it('keeps the gesture active across multi-touch until the last pointer ends', () => {
    const { target, emit, count } = makeTarget()
    const g = userGesture(target)

    g.onPointerDown({ pointerId: 1, pointerType: 'touch' })
    g.onPointerDown({ pointerId: 2, pointerType: 'touch' })
    expect(g.active()).toBe(true)
    expect(count()).toBe(2)

    // Unrelated pointer lifting does not affect the active gesture.
    emit('pointerup', 99)
    expect(g.active()).toBe(true)
    expect(count()).toBe(2)

    // Lifting the first finger leaves the second finger's gesture active.
    emit('pointerup', 1)
    expect(g.active()).toBe(true)
    expect(count()).toBe(2)

    // Cancelling or lifting the last finger ends the gesture and cleans up both listeners.
    emit('pointercancel', 2)
    expect(g.active()).toBe(false)
    expect(count()).toBe(0)
  })

  it('removes active listeners on dispose and can track subsequent presses', () => {
    const { target, emit, count } = makeTarget()
    const g = userGesture(target)

    g.onPointerDown({ pointerId: 1, pointerType: 'touch' })
    g.onPointerDown({ pointerId: 2, pointerType: 'touch' })
    expect(g.active()).toBe(true)
    expect(count()).toBe(2)

    g.dispose()
    expect(g.active()).toBe(false)
    expect(count()).toBe(0)

    // Still usable if mounted again (e.g. React Strict Mode).
    g.onPointerDown({ pointerId: 3, pointerType: 'mouse' })
    expect(g.active()).toBe(true)
    expect(count()).toBe(2)
    emit('pointerup', 3)
    expect(g.active()).toBe(false)
    expect(count()).toBe(0)
  })

  it('tracks pointer movement and wheel activity window', () => {
    vi.useFakeTimers()
    const { target } = makeTarget()
    const g = userGesture(target)

    g.onPointerMove()
    expect(g.pointed()).toBe(true)
    g.onPointerLeave()
    expect(g.pointed()).toBe(false)

    g.onWheel()
    expect(g.active()).toBe(true)
    vi.advanceTimersByTime(300)
    expect(g.active()).toBe(false)
  })
})
