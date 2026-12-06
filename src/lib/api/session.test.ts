import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { RpcError } from '../rpc'
import { applySessionChange, dropDeniedData, sessionState, stepSession, type Me } from './session'

describe('sessionState', () => {
  const adminMe: Me = { logged_in: true, username: 'admin' }
  const guestMe: Me = { logged_in: false, username: 'Guest' }

  it('returns unknown while pending or after a transient initial error', () => {
    expect(sessionState({ data: undefined, error: null })).toBe('unknown')
    expect(sessionState({ data: undefined, error: new RpcError(502, 'HTTP 502') })).toBe('unknown')
    expect(sessionState({ data: undefined, error: new TypeError('Failed to fetch') })).toBe('unknown')
  })

  it('returns admin or guest from a successful getMe reply', () => {
    expect(sessionState({ data: adminMe, error: null })).toBe('admin')
    expect(sessionState({ data: guestMe, error: null })).toBe('guest')
  })

  it.each([401, 403, -32040, -32041])('returns guest on auth denial %i even when stale data says logged_in', (code) => {
    const err = new RpcError(code, 'denied')
    expect(sessionState({ data: undefined, error: err })).toBe('guest')
    expect(sessionState({ data: adminMe, error: err })).toBe('guest')
    expect(sessionState({ data: guestMe, error: err })).toBe('guest')
  })

  it('keeps the last known session across transient or non-auth errors', () => {
    expect(sessionState({ data: adminMe, error: new RpcError(502, 'HTTP 502') })).toBe('admin')
    expect(sessionState({ data: adminMe, error: new RpcError(-32011, 'request timed out') })).toBe('admin')
    expect(sessionState({ data: adminMe, error: new RpcError(404, 'HTTP 404') })).toBe('admin')
    expect(sessionState({ data: adminMe, error: new TypeError('Failed to fetch') })).toBe('admin')
    expect(sessionState({ data: guestMe, error: new RpcError(502, 'HTTP 502') })).toBe('guest')
  })
})

describe('stepSession', () => {
  it('stays quiet on initial pending and initial guest, and reports admin-init on first admin', () => {
    expect(stepSession(null, 'unknown')).toEqual({ known: null, change: null })
    expect(stepSession(null, 'guest')).toEqual({ known: 'guest', change: null })
    expect(stepSession(null, 'admin')).toEqual({ known: 'admin', change: 'admin-init' })
  })

  it('does not fire when the session stays the same', () => {
    expect(stepSession('guest', 'guest')).toEqual({ known: 'guest', change: null })
    expect(stepSession('admin', 'admin')).toEqual({ known: 'admin', change: null })
  })

  it('preserves the last known session across a temporary unknown refetch (private-site guest)', () => {
    const duringRefetch = stepSession('guest', 'unknown')
    expect(duringRefetch).toEqual({ known: 'guest', change: null })
    expect(stepSession(duringRefetch.known, 'admin')).toEqual({ known: 'admin', change: 'login' })
    expect(stepSession(duringRefetch.known, 'guest')).toEqual({ known: 'guest', change: null })
  })

  it('reports admin-init, logout, and login across repeated transitions', () => {
    let s = stepSession(null, 'admin')
    expect(s).toEqual({ known: 'admin', change: 'admin-init' })

    s = stepSession(s.known, 'guest')
    expect(s).toEqual({ known: 'guest', change: 'logout' })

    s = stepSession(s.known, 'admin')
    expect(s).toEqual({ known: 'admin', change: 'login' })

    s = stepSession(s.known, 'guest')
    expect(s).toEqual({ known: 'guest', change: 'logout' })
  })
})

describe('applySessionChange', () => {
  function observe(qc: QueryClient, queryKey: readonly unknown[], queryFn: (ctx: { signal: AbortSignal }) => Promise<unknown>, enabled = true) {
    const obs = new QueryObserver(qc, { queryKey, queryFn, enabled, staleTime: 60_000, retry: false })
    const unsub = obs.subscribe(() => {})
    return () => unsub()
  }

  it('cancels and removes admin queries, clears stale private-site me data, and refetches active session queries on logout', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const unsubs: (() => void)[] = []
    try {
      // Stale logged_in: true left in cache after a private-site 401 refetch.
      qc.setQueryData<Me>(['me'], { logged_in: true, username: 'admin' })
      qc.setQueryData(['admin', 'offline-notices'], { n1: { enable: true, grace: 60, last: null } })
      qc.setQueryData(['admin', 'expiry-lead-days'], 7)

      let adminAborted = false
      const pendingAdmin = qc.fetchQuery({
        queryKey: ['admin', 'clients'],
        queryFn: ({ signal }) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
              adminAborted = true
              reject(signal.reason)
            })
          }),
      })

      const nodesFn = vi.fn(async () => ['n1'])
      const statusFn = vi.fn(async () => ({}))
      const sparksShownFn = vi.fn(async () => new Map())
      const sparksHiddenFn = vi.fn(async () => new Map())
      const trafficMonthFn = vi.fn(async () => ({ sums: new Map(), first: null }))
      const trafficBeforeFn = vi.fn(async () => ({ sums: new Map(), first: null }))
      const disabledSparksFn = vi.fn(async () => new Map())

      qc.setQueryData(['nodes'], ['n1', 'h1'])
      qc.setQueryData(['status'], {})
      qc.setQueryData(['sparklines', 'n1'], new Map())
      qc.setQueryData(['sparklines', 'n1,h1'], new Map())
      qc.setQueryData(['traffic-month', 'n1', 1000], { sums: new Map(), first: null })
      qc.setQueryData(['traffic-before', 'n1', 0, 1000], { sums: new Map(), first: null })
      qc.setQueryData(['sparklines', 'disabled'], new Map())

      unsubs.push(
        observe(qc, ['nodes'], nodesFn),
        observe(qc, ['status'], statusFn),
        observe(qc, ['sparklines', 'n1'], sparksShownFn),
        observe(qc, ['traffic-month', 'n1', 1000], trafficMonthFn),
        observe(qc, ['traffic-before', 'n1', 0, 1000], trafficBeforeFn),
        observe(qc, ['sparklines', 'disabled'], disabledSparksFn, false),
      )
      // Keep an inactive hidden-inclusive sparklines entry in cache to verify it is only invalidated, not refetched.
      qc.getQueryCache().find({ queryKey: ['sparklines', 'n1,h1'] })?.setOptions({ queryKey: ['sparklines', 'n1,h1'], queryFn: sparksHiddenFn })

      applySessionChange(qc, 'logout')
      await pendingAdmin.catch(() => {})
      await Promise.resolve()

      expect(adminAborted).toBe(true)
      expect(qc.getQueryCache().findAll({ queryKey: ['admin'] })).toHaveLength(0)
      expect(qc.getQueryData<Me>(['me'])).toEqual({ logged_in: false, username: '' })

      expect(nodesFn).toHaveBeenCalledTimes(1)
      expect(statusFn).toHaveBeenCalledTimes(1)
      expect(sparksShownFn).toHaveBeenCalledTimes(1)
      expect(trafficMonthFn).toHaveBeenCalledTimes(1)
      expect(trafficBeforeFn).toHaveBeenCalledTimes(1)
      expect(sparksHiddenFn).not.toHaveBeenCalled()
      expect(disabledSparksFn).not.toHaveBeenCalled()
      expect(qc.getQueryState(['sparklines', 'n1,h1'])?.isInvalidated).toBe(true)
      expect(qc.getQueryState(['sparklines', 'disabled'])?.isInvalidated).toBe(true)
    } finally {
      unsubs.forEach((u) => u())
      qc.clear()
    }
  })

  it('leaves public-site guest me data untouched on logout', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    try {
      const guest: Me = { logged_in: false, username: 'Guest' }
      qc.setQueryData<Me>(['me'], guest)
      applySessionChange(qc, 'logout')
      expect(qc.getQueryData<Me>(['me'])).toBe(guest)
    } finally {
      qc.clear()
    }
  })

  it('refetches session queries and errored private-site metadata on login, without touching healthy metadata or admin cache', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const unsubs: (() => void)[] = []
    try {
      qc.setQueryData(['admin', 'expiry-lead-days'], 7)
      qc.setQueryData(['nodes'], ['n1'])
      qc.setQueryData(['status'], {})
      qc.setQueryData(['sparklines', 'n1'], new Map())
      qc.setQueryData(['traffic-month', 'n1', 1000], { sums: new Map(), first: null })
      qc.setQueryData(['traffic-before', 'n1', 0, 1000], { sums: new Map(), first: null })
      qc.setQueryData(['ping-tasks'], [])

      const nodesFn = vi.fn(async () => ['n1', 'h1'])
      const statusFn = vi.fn(async () => ({}))
      const sparksFn = vi.fn(async () => new Map())
      const trafficMonthFn = vi.fn(async () => ({ sums: new Map(), first: null }))
      const trafficBeforeFn = vi.fn(async () => ({ sums: new Map(), first: null }))
      const defsFn = vi
        .fn<() => Promise<unknown>>()
        .mockRejectedValueOnce(new RpcError(401, 'private site'))
        .mockResolvedValueOnce([{ name: 'traffic.up', retention_days: 25 }])
      const pingTasksFn = vi.fn(async () => [])

      unsubs.push(
        observe(qc, ['nodes'], nodesFn),
        observe(qc, ['status'], statusFn),
        observe(qc, ['sparklines', 'n1'], sparksFn),
        observe(qc, ['traffic-month', 'n1', 1000], trafficMonthFn),
        observe(qc, ['traffic-before', 'n1', 0, 1000], trafficBeforeFn),
        observe(qc, ['metric-defs'], defsFn),
        observe(qc, ['ping-tasks'], pingTasksFn),
      )

      // Wait for the guest's initial private-site metric-defs fetch to settle in error.
      await vi.waitFor(() => {
        expect(qc.getQueryState(['metric-defs'])?.status).toBe('error')
        expect(qc.getQueryState(['metric-defs'])?.fetchStatus).toBe('idle')
      })
      defsFn.mockClear()

      applySessionChange(qc, 'login')
      await vi.waitFor(() => {
        expect(defsFn).toHaveBeenCalledTimes(1)
        expect(qc.getQueryState(['metric-defs'])?.status).toBe('success')
      })

      expect(qc.getQueryData(['admin', 'expiry-lead-days'])).toBe(7)
      expect(nodesFn).toHaveBeenCalledTimes(1)
      expect(statusFn).toHaveBeenCalledTimes(1)
      expect(sparksFn).toHaveBeenCalledTimes(1)
      expect(trafficMonthFn).toHaveBeenCalledTimes(1)
      expect(trafficBeforeFn).toHaveBeenCalledTimes(1)
      expect(pingTasksFn).not.toHaveBeenCalled()
    } finally {
      unsubs.forEach((u) => u())
      qc.clear()
    }
  })

  it('cancels in-flight guest requests with no cached data on login so their late 401s cannot leave queries failed', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const unsubs: (() => void)[] = []
    try {
      function guestThenAdmin<T>(adminResult: T) {
        let aborted = false
        let calls = 0
        const fn = vi.fn(({ signal }: { signal: AbortSignal }) => {
          calls++
          if (calls === 1) {
            return new Promise<T>((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                aborted = true
                // Even if the old request rejects with 401 after abort, the new request must win.
                reject(new RpcError(401, 'late 401'))
              })
            })
          }
          return Promise.resolve(adminResult)
        })
        return { fn, isAborted: () => aborted }
      }

      const nodes = guestThenAdmin(['n1', 'h1'])
      const status = guestThenAdmin({ n1: { online: true } })
      const defs = guestThenAdmin([{ name: 'traffic.up', retention_days: 25 }])
      const pingTasks = guestThenAdmin([{ id: 1 }])

      unsubs.push(
        observe(qc, ['nodes'], nodes.fn),
        observe(qc, ['status'], status.fn),
        observe(qc, ['metric-defs'], defs.fn),
        observe(qc, ['ping-tasks'], pingTasks.fn),
      )

      // All four guest fetches are in flight with no cached data.
      expect(qc.getQueryState(['nodes'])?.fetchStatus).toBe('fetching')
      expect(qc.getQueryState(['status'])?.fetchStatus).toBe('fetching')
      expect(qc.getQueryState(['metric-defs'])?.fetchStatus).toBe('fetching')
      expect(qc.getQueryState(['ping-tasks'])?.fetchStatus).toBe('fetching')

      applySessionChange(qc, 'login')

      await vi.waitFor(() => {
        expect(qc.getQueryState(['nodes'])?.status).toBe('success')
        expect(qc.getQueryState(['status'])?.status).toBe('success')
        expect(qc.getQueryState(['metric-defs'])?.status).toBe('success')
        expect(qc.getQueryState(['ping-tasks'])?.status).toBe('success')
      })

      expect(nodes.isAborted()).toBe(true)
      expect(status.isAborted()).toBe(true)
      expect(defs.isAborted()).toBe(true)
      expect(pingTasks.isAborted()).toBe(true)
      expect(nodes.fn).toHaveBeenCalledTimes(2)
      expect(status.fn).toHaveBeenCalledTimes(2)
      expect(defs.fn).toHaveBeenCalledTimes(2)
      expect(pingTasks.fn).toHaveBeenCalledTimes(2)
      expect(qc.getQueryData(['nodes'])).toEqual(['n1', 'h1'])
      expect(qc.getQueryData(['metric-defs'])).toEqual([{ name: 'traffic.up', retention_days: 25 }])
    } finally {
      unsubs.forEach((u) => u())
      qc.clear()
    }
  })

  it('refetches only auth-denied queries on first confirmed admin, and nothing on first guest or normal admin load', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const unsubs: (() => void)[] = []
    try {
      const deniedFn = vi
        .fn<() => Promise<unknown>>()
        .mockRejectedValueOnce(new RpcError(401, 'private site'))
        .mockResolvedValueOnce(['n1'])
      const transientFn = vi.fn<() => Promise<unknown>>().mockRejectedValueOnce(new RpcError(502, 'HTTP 502'))
      const healthyFn = vi.fn(async () => ({ sitename: 'Komari' }))

      qc.setQueryData(['public'], { sitename: 'Komari' })

      unsubs.push(
        observe(qc, ['nodes'], deniedFn),
        observe(qc, ['status'], transientFn),
        observe(qc, ['public'], healthyFn),
      )

      await vi.waitFor(() => {
        expect(qc.getQueryState(['nodes'])?.status).toBe('error')
        expect(qc.getQueryState(['status'])?.status).toBe('error')
      })
      deniedFn.mockClear()
      transientFn.mockClear()
      healthyFn.mockClear()

      // First guest: stepSession returns no change, so nothing refetches.
      const firstGuest = stepSession(null, 'guest')
      expect(firstGuest.change).toBeNull()
      expect(deniedFn).not.toHaveBeenCalled()
      expect(transientFn).not.toHaveBeenCalled()
      expect(healthyFn).not.toHaveBeenCalled()

      // First admin: only the auth-denied query refetches; healthy and transient-error queries do not.
      const firstAdmin = stepSession(null, 'admin')
      expect(firstAdmin.change).toBe('admin-init')
      applySessionChange(qc, firstAdmin.change!)

      await vi.waitFor(() => {
        expect(deniedFn).toHaveBeenCalledTimes(1)
        expect(qc.getQueryState(['nodes'])?.status).toBe('success')
      })
      expect(transientFn).not.toHaveBeenCalled()
      expect(healthyFn).not.toHaveBeenCalled()

      // Normal admin load (no auth-denied queries in cache): admin-init sends no extra requests.
      deniedFn.mockClear()
      applySessionChange(qc, 'admin-init')
      await Promise.resolve()
      expect(deniedFn).not.toHaveBeenCalled()
      expect(transientFn).not.toHaveBeenCalled()
      expect(healthyFn).not.toHaveBeenCalled()
    } finally {
      unsubs.forEach((u) => u())
      qc.clear()
    }
  })
})

describe('dropDeniedData', () => {
  it('drops cached node data after an auth denial without refetching, and keeps it gone across a later 502 until success', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const fn = vi
      .fn<() => Promise<string[]>>()
      .mockRejectedValueOnce(new RpcError(401, 'private site'))
      .mockRejectedValueOnce(new RpcError(502, 'HTTP 502'))
      .mockResolvedValueOnce(['n1', 'n2'])

    qc.setQueryData(['nodes'], ['n1', 'h1'])
    const obs = new QueryObserver<string[]>(qc, { queryKey: ['nodes'], queryFn: fn, staleTime: 60_000, retry: false })
    const unsub = obs.subscribe(() => {})
    try {
      // Simulate logout refetch hitting 401 while pre-logout data is cached.
      await qc.refetchQueries({ queryKey: ['nodes'] })
      expect(fn).toHaveBeenCalledTimes(1)
      expect(qc.getQueryState(['nodes'])?.error).toBeInstanceOf(RpcError)
      expect(qc.getQueryData(['nodes'])).toEqual(['n1', 'h1'])

      dropDeniedData(qc, ['nodes'])
      await Promise.resolve()

      // Data is gone, error remains, and no extra request was triggered.
      expect(qc.getQueryData(['nodes'])).toBeUndefined()
      expect(qc.getQueryState(['nodes'])?.status).toBe('error')
      expect(fn).toHaveBeenCalledTimes(1)

      // Later transient 502 must not bring the pre-logout data back.
      await qc.refetchQueries({ queryKey: ['nodes'] })
      expect(fn).toHaveBeenCalledTimes(2)
      expect(qc.getQueryData(['nodes'])).toBeUndefined()
      expect(qc.getQueryState(['nodes'])?.status).toBe('error')

      // Once a request succeeds again, fresh data populates the cache.
      await qc.refetchQueries({ queryKey: ['nodes'] })
      expect(fn).toHaveBeenCalledTimes(3)
      expect(qc.getQueryData(['nodes'])).toEqual(['n1', 'n2'])
    } finally {
      unsub()
      qc.clear()
    }
  })

  it('keeps cached data when the error is transient (502)', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const fn = vi.fn<() => Promise<string[]>>().mockRejectedValueOnce(new RpcError(502, 'HTTP 502'))
    qc.setQueryData(['nodes'], ['n1'])
    const obs = new QueryObserver<string[]>(qc, { queryKey: ['nodes'], queryFn: fn, staleTime: 60_000, retry: false })
    const unsub = obs.subscribe(() => {})
    try {
      await qc.refetchQueries({ queryKey: ['nodes'] })
      dropDeniedData(qc, ['nodes'])
      expect(qc.getQueryData(['nodes'])).toEqual(['n1'])
    } finally {
      unsub()
      qc.clear()
    }
  })
})
