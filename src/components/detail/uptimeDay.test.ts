import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeUptimeDay, focusDayBar, useOpenDay } from './uptimeDay'

interface FakeBar {
  day: number
  tabIndex: number
  focus: ReturnType<typeof vi.fn<(options?: FocusOptions) => void>>
}

function makeBar(day: number, tabIndex = -1): FakeBar {
  return { day, tabIndex, focus: vi.fn() }
}

function makeStrip(bars: FakeBar[]) {
  const strip = {
    querySelector: (selector: string) => {
      const match = selector.match(/^\.ubar\[data-day="(-?\d+)"\]$/)
      if (match) return bars.find((b) => b.day === Number(match[1])) ?? null
      if (selector === '.ubar[tabindex="0"]') return bars.find((b) => b.tabIndex === 0) ?? null
      return null
    },
  }
  const dayBox = {
    closest: (selector: string) => (selector === '.uptime-strip' ? strip : null),
  }
  const insideBox = {
    closest: (selector: string) => (selector === '.uptime-day' ? dayBox : selector === '.uptime-strip' ? strip : null),
  }
  const outsideBox = {
    closest: () => null,
  }
  const onBar = {
    closest: (selector: string) => (selector === '.uptime-strip' ? strip : null),
  }
  return { strip, insideBox, outsideBox, onBar }
}

afterEach(() => {
  useOpenDay.setState({ uuid: null, day: null })
  vi.unstubAllGlobals()
})

describe('closeUptimeDay', () => {
  it('returns false when no day is open and leaves focus untouched', () => {
    const bar = makeBar(1000, 0)
    const { insideBox } = makeStrip([bar])
    vi.stubGlobal('document', { activeElement: insideBox })

    expect(closeUptimeDay()).toBe(false)
    expect(bar.focus).not.toHaveBeenCalled()
  })

  it('closes the open day cleanly when document is unavailable', () => {
    useOpenDay.setState({ uuid: 'n1', day: 1000 })

    expect(closeUptimeDay()).toBe(true)
    expect(useOpenDay.getState().day).toBeNull()
  })

  it('moves focus to the opened day bar with preventScroll when focus is inside the day box', () => {
    const openedBar = makeBar(1000, 0)
    const todayBar = makeBar(2000, -1)
    const { insideBox } = makeStrip([openedBar, todayBar])
    vi.stubGlobal('document', { activeElement: insideBox })
    useOpenDay.setState({ uuid: 'n1', day: 1000 })

    expect(closeUptimeDay()).toBe(true)
    expect(useOpenDay.getState().day).toBeNull()
    expect(openedBar.focus).toHaveBeenCalledTimes(1)
    expect(openedBar.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(todayBar.focus).not.toHaveBeenCalled()
  })

  it('falls back to the strip tab stop when the opened day bar is gone', () => {
    const otherBar = makeBar(1500, -1)
    const tabStopBar = makeBar(2000, 0)
    const { insideBox } = makeStrip([otherBar, tabStopBar])
    vi.stubGlobal('document', { activeElement: insideBox })
    useOpenDay.setState({ uuid: 'n1', day: 1000 })

    expect(closeUptimeDay()).toBe(true)
    expect(useOpenDay.getState().day).toBeNull()
    expect(otherBar.focus).not.toHaveBeenCalled()
    expect(tabStopBar.focus).toHaveBeenCalledTimes(1)
    expect(tabStopBar.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('does not steal focus when focus is elsewhere in the page or on a bar', () => {
    const openedBar = makeBar(1000, 0)
    const { outsideBox, onBar } = makeStrip([openedBar])

    vi.stubGlobal('document', { activeElement: outsideBox })
    useOpenDay.setState({ uuid: 'n1', day: 1000 })
    expect(closeUptimeDay()).toBe(true)
    expect(useOpenDay.getState().day).toBeNull()
    expect(openedBar.focus).not.toHaveBeenCalled()

    vi.stubGlobal('document', { activeElement: onBar })
    useOpenDay.setState({ uuid: 'n1', day: 1000 })
    expect(closeUptimeDay()).toBe(true)
    expect(useOpenDay.getState().day).toBeNull()
    expect(openedBar.focus).not.toHaveBeenCalled()
  })

  it('still restores focus if the day box detaches synchronously when state updates', () => {
    const openedBar = makeBar(1000, 0)
    const { insideBox } = makeStrip([openedBar])
    let detached = false
    const active = {
      closest: (selector: string) => (detached ? null : insideBox.closest(selector)),
    }
    vi.stubGlobal('document', { activeElement: active })
    useOpenDay.setState({ uuid: 'n1', day: 1000 })
    const unsub = useOpenDay.subscribe((s) => {
      if (s.day === null) detached = true
    })

    expect(closeUptimeDay()).toBe(true)
    unsub()
    expect(openedBar.focus).toHaveBeenCalledTimes(1)
    expect(openedBar.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('handles an empty strip without throwing', () => {
    const { insideBox } = makeStrip([])
    vi.stubGlobal('document', { activeElement: insideBox })
    useOpenDay.setState({ uuid: 'n1', day: 1000 })

    expect(closeUptimeDay()).toBe(true)
    expect(useOpenDay.getState().day).toBeNull()
  })
})

describe('focusDayBar', () => {
  it('is a no-op when root is missing or has no matching bar', () => {
    expect(() => focusDayBar(null, 1000)).not.toThrow()
    expect(() => focusDayBar(undefined, 1000)).not.toThrow()
    const { strip } = makeStrip([])
    expect(() => focusDayBar(strip as unknown as ParentNode, 1000)).not.toThrow()
  })
})
