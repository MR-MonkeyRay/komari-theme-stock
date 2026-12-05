import { QueryCache, QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MIN_KOMARI_VERSION, RpcError, describeLoadError, dismissKomariNotice, fetchJson, isAuthDenied, isMethodNotFound, isPermanent, lastLatency, missingMethodOf, recordRpcError, resetKomariCompat, rpc, rpcBatch, useKomariCompat } from './rpc'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function abortableFetch() {
  return vi.fn((_input: unknown, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      const s = init?.signal
      if (s?.aborted) {
        reject(s.reason)
        return
      }
      s?.addEventListener('abort', () => reject(s.reason), { once: true })
    })
  })
}

function stalledBodyFetch(status = 200) {
  return vi.fn((_input: unknown, init?: RequestInit) => {
    const s = init?.signal
    if (s?.aborted) return Promise.reject(s.reason)
    const body = new ReadableStream({
      start(ctrl) {
        s?.addEventListener('abort', () => ctrl.error(s.reason), { once: true })
      },
    })
    return Promise.resolve(new Response(body, { status }))
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  resetKomariCompat()
})

describe('rpc', () => {
  it('returns the JSON-RPC result on success', async () => {
    const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
      const req = JSON.parse(String(init?.body)) as { id: number; method: string; params: Record<string, unknown> }
      return jsonResponse({ jsonrpc: '2.0', id: req.id, result: { ok: true, method: req.method } })
    })
    vi.stubGlobal('fetch', fetchMock)

    const res = await rpc<{ ok: boolean; method: string }>('public:getMe', { foo: 'bar' })
    expect(res).toEqual({ ok: true, method: 'public:getMe' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(lastLatency).toBeTypeOf('number')
  })

  it('resolves to null when the JSON-RPC result is null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const req = JSON.parse(String(init?.body)) as { id: number }
        return jsonResponse({ jsonrpc: '2.0', id: req.id, result: null })
      }),
    )

    const res = await rpc<null>('public:getPublicPingTasks')
    expect(res).toBeNull()
  })

  it('resolves when neither result nor error is present (omitempty null result)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const req = JSON.parse(String(init?.body)) as { id: number }
        return jsonResponse({ jsonrpc: '2.0', id: req.id })
      }),
    )

    const res = await rpc<unknown>('public:getPublicPingTasks')
    expect(res).toBeUndefined()
  })

  it('throws RpcError with code and message on a JSON-RPC error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const req = JSON.parse(String(init?.body)) as { id: number }
        return jsonResponse({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'method not found' } })
      }),
    )

    const err = await rpc('unknown:method').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32601, message: 'method not found', method: 'unknown:method' })
  })

  it('still throws the RPC error code and message when an error reply omits jsonrpc or mismatches id', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { code: -32601, message: 'method not found' } })),
    )

    const err = await rpc('unknown:method').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32601, message: 'method not found', method: 'unknown:method' })
  })

  it.each([
    ['empty object', () => ({})],
    ['non-RPC payload', () => ({ data: [1, 2, 3] })],
    ['wrong id', (id: number) => ({ jsonrpc: '2.0', id: id + 1, result: 'ok' })],
    ['missing id', () => ({ jsonrpc: '2.0', result: 'ok' })],
    ['missing jsonrpc', (id: number) => ({ id, result: 'ok' })],
    ['wrong jsonrpc version', (id: number) => ({ jsonrpc: '1.0', id, result: 'ok' })],
  ])('throws -32603 on a 200 reply without a matching JSON-RPC 2.0 envelope (%s)', async (_label, makeBody) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const req = JSON.parse(String(init?.body)) as { id: number }
        return jsonResponse(makeBody(req.id))
      }),
    )

    const err = await rpc('public:getNodesInformation').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32603, message: 'invalid RPC response' })
  })

  it.each([
    ['string error', 'something failed'],
    ['object without code', { message: 'missing code' }],
  ])('throws -32603 on a malformed error field (%s)', async (_label, malformed) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const req = JSON.parse(String(init?.body)) as { id: number }
        return jsonResponse({ jsonrpc: '2.0', id: req.id, error: malformed })
      }),
    )

    const err = await rpc('public:getMe').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32603, message: 'invalid RPC error' })
  })

  it('uses Komari REST error message on a 401 reply', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ status: 'error', message: 'Private site is enabled, please login first.' }, 401),
      ),
    )

    const err = await rpc('public:getNodesInformation').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: 401, message: 'Private site is enabled, please login first.' })
  })

  it('throws RpcError with HTTP status as code and HTTP <status> on an HTML 502 reply', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html><body><h1>502 Bad Gateway</h1></body></html>', { status: 502, headers: { 'Content-Type': 'text/html' } })),
    )

    const err = await rpc('public:getMe').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: 502, message: 'HTTP 502' })
  })

  it('keeps the HTTP status on a non-2xx reply with an empty body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 504 })),
    )

    const err = await rpc('public:getMe').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: 504, message: 'HTTP 504' })
  })

  it('throws on a 2xx reply containing a REST error envelope', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ status: 'error', message: 'database unavailable' }, 200)),
    )

    const err = await rpc('public:getNodesInformation').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32603, message: 'database unavailable' })
  })

  it('does not update lastLatency when a request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const req = JSON.parse(String(init?.body)) as { id: number }
        return jsonResponse({ jsonrpc: '2.0', id: req.id, result: 'ok' })
      }),
    )
    await rpc('public:getMe')
    const before = lastLatency

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Bad Gateway', { status: 502 })),
    )
    await rpc('public:getMe').catch(() => {})
    expect(lastLatency).toBe(before)
  })
})

describe('rpcBatch', () => {
  it('returns results in call order even when responses arrive out of order', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const reqs = JSON.parse(String(init?.body)) as { id: number; method: string }[]
        const reversed = reqs.map((r) => ({ jsonrpc: '2.0', id: r.id, result: r.method })).reverse()
        return jsonResponse(reversed)
      }),
    )

    const results = await rpcBatch<[string, string, string]>([
      { method: 'first' },
      { method: 'second' },
      { method: 'third' },
    ])
    expect(results).toEqual(['first', 'second', 'third'])
  })

  it('throws RpcError when a response id is missing from the batch reply', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const reqs = JSON.parse(String(init?.body)) as { id: number; method: string }[]
        return jsonResponse([
          { jsonrpc: '2.0', id: reqs[0].id, result: 'first' },
          { jsonrpc: '2.0', id: reqs[1].id + 999, result: 'unexpected' },
        ])
      }),
    )

    const err = await rpcBatch([
      { method: 'first' },
      { method: 'second' },
    ]).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32603, message: 'missing response' })
  })

  it('throws with the RPC error code when a batch reply is a top-level error object', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } })),
    )

    const err = await rpcBatch([{ method: 'first' }]).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32600, message: 'Invalid Request' })
  })

  it('throws -32603 when a non-array batch reply carries a malformed error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ jsonrpc: '2.0', id: null, error: 'bad batch' })),
    )

    const err = await rpcBatch([{ method: 'first' }]).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32603, message: 'invalid RPC error' })
  })

  it('throws -32603 when a batch item carries a malformed error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const reqs = JSON.parse(String(init?.body)) as { id: number }[]
        return jsonResponse([{ jsonrpc: '2.0', id: reqs[0].id, error: { message: 'no code' } }])
      }),
    )

    const err = await rpcBatch([{ method: 'first' }]).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32603, message: 'invalid RPC error' })
  })

  it.each([
    ['missing jsonrpc', (id: number) => ({ id, result: 'second' })],
    ['wrong jsonrpc version', (id: number) => ({ jsonrpc: '1.0', id, result: 'second' })],
  ])('throws -32603 when a batch item lacks a jsonrpc 2.0 header (%s)', async (_label, makeBadItem) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const reqs = JSON.parse(String(init?.body)) as { id: number }[]
        return jsonResponse([
          { jsonrpc: '2.0', id: reqs[0].id, result: 'first' },
          makeBadItem(reqs[1].id),
        ])
      }),
    )

    const err = await rpcBatch([{ method: 'first' }, { method: 'second' }]).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32603, message: 'invalid RPC response' })
  })

  it('still throws the RPC error code and message when a batch error item omits jsonrpc', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const reqs = JSON.parse(String(init?.body)) as { id: number }[]
        return jsonResponse([{ id: reqs[0].id, error: { code: -32601, message: 'method not found' } }])
      }),
    )

    const err = await rpcBatch([{ method: 'unknown:method' }]).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32601, message: 'method not found', method: 'unknown:method' })
  })

  it('throws -32603 when a batch reply is neither an array nor an error object', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ jsonrpc: '2.0', id: 1, result: 'unexpected' })),
    )

    const err = await rpcBatch([{ method: 'first' }]).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32603 })
    expect((err as RpcError).message).toBeTruthy()
  })
})

describe('deadline and abort handling', () => {
  it('rejects with timeout RpcError when the request exceeds the deadline', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', abortableFetch())

    const pending = rpc('public:getMe').catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(20_000)

    const err = await pending
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32011, message: 'request timed out' })
  })

  it('rejects with timeout RpcError when a caller signal is provided and stays active past the deadline', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', abortableFetch())

    const controller = new AbortController()
    const pending = rpc('public:getMe', {}, controller.signal).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(20_000)

    const err = await pending
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32011, message: 'request timed out' })
  })

  it('rejects with timeout RpcError when reading the response body exceeds the deadline', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', stalledBodyFetch())

    const pending = rpc('public:getMe').catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(20_000)

    const err = await pending
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32011, message: 'request timed out' })
  })

  it('rejects with the original AbortError on an external abort, not the timeout error', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', abortableFetch())

    const controller = new AbortController()
    const pending = rpc('public:getMe', {}, controller.signal).catch((e: unknown) => e)
    controller.abort()

    const err = await pending
    expect(err).not.toBeInstanceOf(RpcError)
    expect(err).toBe(controller.signal.reason)
    expect((err as Error).name).toBe('AbortError')
  })

  it('rejects immediately with the caller reason when the caller signal is already aborted', async () => {
    vi.stubGlobal('fetch', abortableFetch())

    const controller = new AbortController()
    const reason = new DOMException('already cancelled', 'AbortError')
    controller.abort(reason)

    const err = await rpc('public:getMe', {}, controller.signal).catch((e: unknown) => e)
    expect(err).toBe(reason)
  })

  it('rejects with AbortError when externally aborted while reading the body', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', stalledBodyFetch())

    const controller = new AbortController()
    const pending = rpc('public:getMe', {}, controller.signal).catch((e: unknown) => e)
    await Promise.resolve()
    controller.abort()

    const err = await pending
    expect(err).not.toBeInstanceOf(RpcError)
    expect(err).toBe(controller.signal.reason)
    expect((err as Error).name).toBe('AbortError')
  })

  it('classifies as timeout when deadline fires first and caller aborts before catch runs', async () => {
    vi.useFakeTimers()
    const caller = new AbortController()
    // Simulate a browser whose fetch rejects with a plain AbortError rather than signal.reason.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_input: unknown, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('The operation was aborted.', 'AbortError')),
              { once: true },
            )
          }),
      ),
    )

    const pending = rpc('public:getMe', {}, caller.signal).catch((e: unknown) => e)
    vi.advanceTimersByTime(20_000)
    caller.abort()

    const err = await pending
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: -32011, message: 'request timed out' })
  })

  it('classifies as caller abort when caller aborts first and deadline fires before catch runs', async () => {
    vi.useFakeTimers()
    const caller = new AbortController()
    vi.stubGlobal('fetch', abortableFetch())

    const pending = rpc('public:getMe', {}, caller.signal).catch((e: unknown) => e)
    caller.abort()
    vi.advanceTimersByTime(20_000)

    const err = await pending
    expect(err).not.toBeInstanceOf(RpcError)
    expect(err).toBe(caller.signal.reason)
    expect((err as Error).name).toBe('AbortError')
  })

  it('applies deadline and REST error parsing in fetchJson (shared with getPublic)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ status: 'error', message: 'site disabled' }, 403)),
    )

    const err = await fetchJson('/api/public', { credentials: 'same-origin' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect(err).toMatchObject({ code: 403, message: 'site disabled' })
  })
})

describe('isPermanent', () => {
  it.each([401, 403, 404, -32040, -32041, -32044, -32050, -32601, -32602])('returns true for permanent code %i', (code) => {
    expect(isPermanent(new RpcError(code, 'err'))).toBe(true)
  })

  it.each([408, 429, 500, 502, 503, 504, -32700, -32600, -32603, -32051, -32011])('returns false for transient code %i', (code) => {
    expect(isPermanent(new RpcError(code, 'err'))).toBe(false)
  })

  it('returns false for non-RpcError values', () => {
    expect(isPermanent(new Error('network down'))).toBe(false)
    expect(isPermanent(new TypeError('Failed to fetch'))).toBe(false)
    expect(isPermanent(new DOMException('aborted', 'AbortError'))).toBe(false)
    expect(isPermanent({ code: 401, message: 'fake' })).toBe(false)
    expect(isPermanent(null)).toBe(false)
    expect(isPermanent(undefined)).toBe(false)
  })
})

describe('isAuthDenied', () => {
  it.each([401, 403, -32040, -32041])('returns true for auth denial code %i', (code) => {
    expect(isAuthDenied(new RpcError(code, 'denied'))).toBe(true)
  })

  it.each([404, 408, 429, 500, 502, 503, 504, -32044, -32050, -32601, -32602, -32603, -32011])('returns false for non-auth code %i', (code) => {
    expect(isAuthDenied(new RpcError(code, 'other'))).toBe(false)
  })

  it('returns false for non-RpcError values', () => {
    expect(isAuthDenied(new Error('401'))).toBe(false)
    expect(isAuthDenied(new TypeError('Failed to fetch'))).toBe(false)
    expect(isAuthDenied({ code: 401, message: 'fake' })).toBe(false)
    expect(isAuthDenied(null)).toBe(false)
    expect(isAuthDenied(undefined)).toBe(false)
  })
})

describe('isMethodNotFound', () => {
  it('returns true only for RpcError with code -32601', () => {
    expect(isMethodNotFound(new RpcError(-32601, 'Method not found'))).toBe(true)
    expect(isMethodNotFound(new RpcError(-32602, 'Invalid params'))).toBe(false)
    expect(isMethodNotFound(new RpcError(404, 'HTTP 404'))).toBe(false)
    expect(isMethodNotFound(new Error('Method not found'))).toBe(false)
    expect(isMethodNotFound({ code: -32601, message: 'Method not found' })).toBe(false)
    expect(isMethodNotFound(null)).toBe(false)
  })
})

describe('describeLoadError', () => {
  const notice = (version: string) => `Requires Komari ${version}+`

  it('replaces -32601 with the minimum-version notice and keeps the raw message as secondary detail', () => {
    expect(describeLoadError(new RpcError(-32601, 'Method not found: public:getNodesInformation'), notice)).toEqual({
      message: `Requires Komari ${MIN_KOMARI_VERSION}+`,
      detail: 'Method not found: public:getNodesInformation',
    })
  })

  it('omits secondary detail when a -32601 error has a blank message', () => {
    expect(describeLoadError(new RpcError(-32601, '   '), notice)).toEqual({
      message: `Requires Komari ${MIN_KOMARI_VERSION}+`,
      detail: null,
    })
  })

  it('passes non-32601 errors through unchanged without invoking the version notice', () => {
    const spy = vi.fn(notice)
    expect(describeLoadError(new RpcError(502, 'HTTP 502'), spy)).toEqual({ message: 'HTTP 502', detail: null })
    expect(describeLoadError(new Error('network down'), spy)).toEqual({ message: 'network down', detail: null })
    expect(describeLoadError(null, spy)).toEqual({ message: '', detail: null })
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('missingMethodOf', () => {
  it('prefers the called RPC method name even when the server sends a generic message', () => {
    expect(missingMethodOf(new RpcError(-32601, 'Method not found', 'public:queryMetrics'))).toBe('public:queryMetrics')
  })

  it('extracts the method name from Komari-style messages when method is not attached', () => {
    expect(missingMethodOf(new RpcError(-32601, 'Method not found: public:getPingMetricStats'))).toBe('public:getPingMetricStats')
    expect(missingMethodOf(new RpcError(-32601, 'Method not found'))).toBe('Method not found')
  })

  it('returns null for non-32601 errors or blank -32601 messages', () => {
    expect(missingMethodOf(new RpcError(502, 'HTTP 502', 'public:queryMetrics'))).toBeNull()
    expect(missingMethodOf(new RpcError(-32601, '   '))).toBeNull()
    expect(missingMethodOf(new Error('Method not found'))).toBeNull()
  })
})

describe('recordRpcError and useKomariCompat', () => {
  it('ignores non-32601 errors and deduplicates missing method names in arrival order', () => {
    recordRpcError(new RpcError(502, 'HTTP 502', 'public:queryMetrics'))
    recordRpcError(new Error('network error'))
    expect(useKomariCompat.getState()).toEqual({ tooOld: false, missingMethods: [], dismissed: false })

    recordRpcError(new RpcError(-32601, 'Method not found', 'public:queryMetrics'))
    recordRpcError(new RpcError(-32601, 'Method not found: public:queryMetrics', 'public:queryMetrics'))
    recordRpcError(new RpcError(-32601, 'Method not found', 'public:getPingMetricStats'))
    expect(useKomariCompat.getState()).toEqual({
      tooOld: true,
      missingMethods: ['public:queryMetrics', 'public:getPingMetricStats'],
      dismissed: false,
    })

    dismissKomariNotice()
    expect(useKomariCompat.getState().dismissed).toBe(true)

    resetKomariCompat()
    expect(useKomariCompat.getState()).toEqual({ tooOld: false, missingMethods: [], dismissed: false })
  })

  it('still flags tooOld when a -32601 error carries no method name', () => {
    recordRpcError(new RpcError(-32601, '   '))
    expect(useKomariCompat.getState()).toEqual({ tooOld: true, missingMethods: [], dismissed: false })
  })

  it('captures -32601 errors through TanStack QueryCache onError', async () => {
    const qc = new QueryClient({
      queryCache: new QueryCache({ onError: recordRpcError }),
      defaultOptions: { queries: { retry: false } },
    })
    try {
      await qc
        .fetchQuery({
          queryKey: ['test-old'],
          queryFn: () => Promise.reject(new RpcError(-32601, 'Method not found', 'public:queryMetrics')),
        })
        .catch(() => {})
      expect(useKomariCompat.getState()).toEqual({
        tooOld: true,
        missingMethods: ['public:queryMetrics'],
        dismissed: false,
      })
    } finally {
      qc.clear()
    }
  })
})
