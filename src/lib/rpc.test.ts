import { afterEach, describe, expect, it, vi } from 'vitest'
import { RpcError, rpc, rpcBatch } from './rpc'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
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
    expect(err).toMatchObject({ code: -32601, message: 'method not found' })
  })

  it('throws RpcError with HTTP status as code on a non-2xx reply', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Bad Gateway', { status: 502 })),
    )

    const err = await rpc('public:getMe').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RpcError)
    expect((err as RpcError).code).toBe(502)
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
})
