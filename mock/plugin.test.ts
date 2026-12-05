import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { nodesInformation } from './fixture.ts'
import { createMockMiddleware, MOCK_SCENARIOS } from './plugin.ts'

interface Reply {
  status: number
  headers: Record<string, string | string[]>
  body: string
  nextCalled: boolean
}

async function dispatch(
  middleware: ReturnType<typeof createMockMiddleware>,
  opts: { url: string; method?: string; cookie?: string; body?: unknown },
): Promise<Reply> {
  const req = new EventEmitter() as IncomingMessage
  req.url = opts.url
  req.method = opts.method ?? 'GET'
  req.headers = opts.cookie ? { cookie: opts.cookie } : {}

  const headers: Record<string, string | string[]> = {}
  let status = 200
  let body = ''
  let nextCalled = false

  const res = {
    get statusCode() {
      return status
    },
    set statusCode(code: number) {
      status = code
    },
    setHeader(name: string, value: string | string[]) {
      headers[name.toLowerCase()] = value
    },
    end(chunk?: string) {
      if (chunk) body += chunk
    },
  } as unknown as ServerResponse

  const pending = middleware(req, res, () => {
    nextCalled = true
  })

  if (opts.body !== undefined) {
    queueMicrotask(() => {
      req.emit('data', JSON.stringify(opts.body))
      req.emit('end')
    })
  }

  await pending
  return { status, headers, body, nextCalled }
}

function rpc(
  middleware: ReturnType<typeof createMockMiddleware>,
  method: string,
  params: Record<string, unknown> = {},
  cookie?: string,
) {
  return dispatch(middleware, {
    url: '/api/rpc2',
    method: 'POST',
    cookie,
    body: { jsonrpc: '2.0', id: 1, method, params },
  })
}

describe('mock scenarios', () => {
  const mw = createMockMiddleware(0)

  it('sets, inspects and clears the scenario cookie and rejects unknown names or off-site redirects', async () => {
    for (const name of MOCK_SCENARIOS) {
      const set = await dispatch(mw, { url: `/__mock/scenario/${name}` })
      expect(set.status).toBe(302)
      expect(set.headers['set-cookie']).toBe(`komari_mock_scenario=${name}; Path=/; SameSite=Lax`)
      expect(set.headers.location).toBe('/')
    }

    const withRedirect = await dispatch(mw, { url: '/__mock/scenario/empty?redirect=%2Finstance%2F1' })
    expect(withRedirect.headers.location).toBe('/instance/1')

    const offSite = await dispatch(mw, { url: '/__mock/scenario/empty?redirect=https%3A%2F%2Fevil.example' })
    expect(offSite.headers.location).toBe('/')

    const clear = await dispatch(mw, { url: '/__mock/scenario/default' })
    expect(clear.status).toBe(302)
    expect(clear.headers['set-cookie']).toBe('komari_mock_scenario=; Path=/; SameSite=Lax; Max-Age=0')

    const inspect = await dispatch(mw, { url: '/__mock/scenario', cookie: 'komari_mock_scenario=rpc-error' })
    expect(JSON.parse(inspect.body)).toEqual({ scenario: 'rpc-error', available: ['default', ...MOCK_SCENARIOS] })

    const unknown = await dispatch(mw, { url: '/__mock/scenario/nope' })
    expect(unknown.status).toBe(404)
  })

  it('short-retention reports retention_days: 1 and trims traffic and metric history to one day', async () => {
    const cookie = 'komari_mock_scenario=short-retention'
    const defsRes = JSON.parse((await rpc(mw, 'public:listMetricDefinitions', {}, cookie)).body) as {
      result: { name: string; retention_days: number }[]
    }
    expect(defsRes.result.every((d) => d.retention_days === 1)).toBe(true)

    const node = nodesInformation(false)[0]
    const now = Date.now()
    const olderEnd = new Date(now - 3 * 86_400_000).toISOString()
    const olderStart = new Date(now - 10 * 86_400_000).toISOString()
    const oldTraffic = JSON.parse(
      (
        await rpc(
          mw,
          'public:queryMetrics',
          { metric_keys: ['traffic.up', 'cpu.usage'], entity_ids: [node.uuid], start: olderStart, end: olderEnd, max_points: 30 },
          cookie,
        )
      ).body,
    ) as { result: { series: { retention_days: number; points: unknown[] }[] } }
    expect(oldTraffic.result.series.every((s) => s.retention_days === 1 && s.points.length === 0)).toBe(true)

    const recentTraffic = JSON.parse(
      (
        await rpc(
          mw,
          'public:queryMetrics',
          { metric_keys: ['traffic.up'], entity_ids: [node.uuid], start: olderStart, max_points: 31 },
          cookie,
        )
      ).body,
    ) as { result: { series: { points: { time: string }[]; interval_seconds: number }[] } }
    const pts = recentTraffic.result.series[0].points
    const stepMs = recentTraffic.result.series[0].interval_seconds * 1000
    expect(pts.length).toBeGreaterThan(0)
    // Every returned bucket overlaps the last 24h retention window.
    expect(pts.every((p) => Date.parse(p.time) + stepMs > now - 86_400_000 - 5_000)).toBe(true)
  })

  it('private sets private_site: true, rejects guests with HTTP 401 and allows logged-in admins', async () => {
    const guestCookie = 'komari_mock_scenario=private'
    const adminCookie = 'komari_mock_scenario=private; komari_mock_admin=1'

    const pub = JSON.parse((await dispatch(mw, { url: '/api/public', cookie: guestCookie })).body) as {
      data: { private_site: boolean }
    }
    expect(pub.data.private_site).toBe(true)

    const guestMe = await dispatch(mw, { url: '/api/me', cookie: guestCookie })
    expect(guestMe.status).toBe(401)

    const guestRpc = await rpc(mw, 'public:getNodesInformation', {}, guestCookie)
    expect(guestRpc.status).toBe(401)
    expect(JSON.parse(guestRpc.body)).toMatchObject({ status: 'error' })

    const adminRpc = await rpc(mw, 'public:getNodesInformation', {}, adminCookie)
    expect(adminRpc.status).toBe(200)
    const adminNodes = JSON.parse(adminRpc.body) as { result: unknown[] }
    expect(adminNodes.result.length).toBeGreaterThan(0)
  })

  it('empty returns no nodes, statuses, ping tasks or metric series', async () => {
    const cookie = 'komari_mock_scenario=empty'
    const nodes = JSON.parse((await rpc(mw, 'public:getNodesInformation', {}, cookie)).body) as { result: unknown[] }
    const status = JSON.parse((await rpc(mw, 'common:getNodesLatestStatus', {}, cookie)).body) as { result: Record<string, unknown> }
    const tasks = JSON.parse((await rpc(mw, 'public:getPublicPingTasks', {}, cookie)).body) as { result: unknown[] }
    const firstUuid = nodesInformation(false)[0].uuid
    const metrics = JSON.parse(
      (await rpc(mw, 'public:queryMetrics', { metric_keys: ['cpu.usage'], entity_ids: [firstUuid] }, cookie)).body,
    ) as { result: { series: unknown[]; count: number } }

    expect(nodes.result).toEqual([])
    expect(status.result).toEqual({})
    expect(tasks.result).toEqual([])
    expect(metrics.result.series).toEqual([])
    expect(metrics.result.count).toBe(0)
  })

  it('rpc-error fails common:getNodesLatestStatus with -32603 while keeping other methods working', async () => {
    const cookie = 'komari_mock_scenario=rpc-error'
    const status = JSON.parse((await rpc(mw, 'common:getNodesLatestStatus', {}, cookie)).body) as {
      error?: { code: number; message: string }
    }
    expect(status.error?.code).toBe(-32603)

    const nodes = JSON.parse((await rpc(mw, 'public:getNodesInformation', {}, cookie)).body) as { result?: unknown[] }
    expect(nodes.result?.length).toBeGreaterThan(0)
  })

  it('old-komari fails public:queryMetrics and public:getPingMetricStats with -32601', async () => {
    const cookie = 'komari_mock_scenario=old-komari'
    const query = JSON.parse((await rpc(mw, 'public:queryMetrics', { metric_keys: ['cpu.usage'] }, cookie)).body) as {
      error?: { code: number; message: string }
    }
    const ping = JSON.parse((await rpc(mw, 'public:getPingMetricStats', { uuid: 'x' }, cookie)).body) as {
      error?: { code: number; message: string }
    }
    const nodes = JSON.parse((await rpc(mw, 'public:getNodesInformation', {}, cookie)).body) as { result?: unknown[] }

    expect(query.error?.code).toBe(-32601)
    expect(ping.error?.code).toBe(-32601)
    expect(nodes.result?.length).toBeGreaterThan(0)
  })
})
