import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { adminSettings, latestStatus, listClients, metricDefinitions, nodesInformation, offlineNotifications, pingStats, pingTasks, publicSettings, queryMetrics } from './fixture.ts'

// `vite --mode mock` serves the Komari public API from the offline fixture
// instead of proxying to a backend. Never included in production builds.
//
// Login is simulated with a cookie: the theme's 登录 link (/admin/login) sets it and returns to
// the page, /__mock/logout clears it. Logged in, the fixture also returns the hidden node and the
// admin methods; as a guest, admin methods fail like Komari's (-32041 Permission denied).
//
// Scenarios are also selected per browser with a cookie: /__mock/scenario/<name> sets it and
// redirects to /, and /__mock/scenario/default clears it.

interface RpcRequest {
  jsonrpc: '2.0'
  id?: number | string
  method: string
  params?: Record<string, unknown>
}

export const MOCK_SCENARIOS = ['short-retention', 'private', 'empty', 'rpc-error', 'old-komari'] as const
export type MockScenario = 'default' | (typeof MOCK_SCENARIOS)[number]

const ADMIN_COOKIE = 'komari_mock_admin'
const SCENARIO_COOKIE = 'komari_mock_scenario'
const ME_ADMIN = { logged_in: true, username: 'admin', uuid: '00000000-0000-4000-8000-000000000001', sso_id: '', sso_type: '', '2fa_enabled': false }
const ME_GUEST = { username: 'Guest', logged_in: false }
const PRIVATE_DENIED = { status: 'error', message: 'Private site is enabled, please login first.' }

const SCENARIO_SET = new Set<string>(MOCK_SCENARIOS)
const OLD_KOMARI_MISSING = new Set(['public:queryMetrics', 'public:getPingMetricStats'])

function readCookie(req: IncomingMessage, name: string): string | undefined {
  const prefix = `${name}=`
  for (const part of (req.headers.cookie ?? '').split(/;\s*/)) {
    if (part.startsWith(prefix)) return part.slice(prefix.length)
  }
  return undefined
}

const isAdmin = (req: IncomingMessage) => readCookie(req, ADMIN_COOKIE) === '1'

export function readScenario(req: IncomingMessage): MockScenario {
  const raw = readCookie(req, SCENARIO_COOKIE)
  return raw && SCENARIO_SET.has(raw) ? (raw as MockScenario) : 'default'
}

function publicSettingsFor(scenario: MockScenario) {
  return scenario === 'private' ? { ...publicSettings, private_site: true } : publicSettings
}

function safeRedirect(url: URL) {
  // Only same-site paths, like Komari's redirect parameter. Resolving it also rejects `/\host`
  // and percent-encodes what a header cannot carry.
  const back = new URL(url.searchParams.get('redirect') ?? '/', 'http://mock.invalid')
  return back.origin === 'http://mock.invalid' ? back.pathname + back.search + back.hash : '/'
}

export function callRpc(req: RpcRequest, admin: boolean, scenario: MockScenario = 'default') {
  const p = (req.params ?? {}) as never
  if (req.method.startsWith('admin:') && !admin) throw Object.assign(new Error('Permission denied'), { code: -32041 })
  if (scenario === 'old-komari' && OLD_KOMARI_MISSING.has(req.method)) {
    throw Object.assign(new Error(`Method not found: ${req.method}`), { code: -32601 })
  }
  if (scenario === 'rpc-error' && req.method === 'common:getNodesLatestStatus') {
    throw Object.assign(new Error('Internal server error'), { code: -32603 })
  }

  const empty = scenario === 'empty'
  const retentionDays = scenario === 'short-retention' ? 1 : undefined

  switch (req.method) {
    case 'public:getNodesInformation':
      return empty ? [] : nodesInformation(admin)
    case 'common:getNodesLatestStatus':
      return empty ? {} : latestStatus(admin)
    case 'public:queryMetrics':
      return empty
        ? queryMetrics({ ...(req.params ?? {}), entity_id: undefined, entity_ids: [] }, admin)
        : queryMetrics(p, admin, retentionDays !== undefined ? { retentionDays } : {})
    case 'admin:listClients':
      return empty ? [] : listClients()
    case 'admin:getSettings':
      return adminSettings
    case 'admin:listOfflineNotifications':
      return empty ? [] : offlineNotifications()
    case 'public:listMetricDefinitions':
      return metricDefinitions(retentionDays)
    case 'public:getPublicSettings':
      return publicSettingsFor(scenario)
    case 'public:getPublicPingTasks':
      return empty ? [] : pingTasks(admin)
    case 'public:getPingMetricStats':
      return empty ? pingStats({ ...(req.params ?? {}), uuid: '' }, admin) : pingStats(p, admin)
    case 'public:getMe':
      return admin ? ME_ADMIN : ME_GUEST
    case 'common:getVersion':
    case 'public:getVersion':
      return { version: '1.6.2', hash: 'mock' }
    default:
      throw Object.assign(new Error(`Method not found: ${req.method}`), { code: -32601 })
  }
}

function answer(req: RpcRequest, admin: boolean, scenario: MockScenario) {
  try {
    return { jsonrpc: '2.0', id: req.id, result: callRpc(req, admin, scenario) }
  } catch (err) {
    const e = err as Error & { code?: number }
    return { jsonrpc: '2.0', id: req.id, error: { code: e.code ?? -32603, message: e.message } }
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk) => (data += chunk))
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

function json(res: ServerResponse, body: unknown, status = 200) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

export function createMockMiddleware(delayMs = 60) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const admin = isAdmin(req)
    const scenario = readScenario(req)

    if (url.pathname === '/api/public') return json(res, { status: 'success', message: '', data: publicSettingsFor(scenario) })
    if (url.pathname === '/api/version') return json(res, { status: 'success', message: '', data: { version: '1.6.2', hash: 'mock' } })
    if (url.pathname === '/api/me') {
      if (scenario === 'private' && !admin) return json(res, PRIVATE_DENIED, 401)
      return json(res, admin ? ME_ADMIN : ME_GUEST)
    }
    if (url.pathname === '/admin/login' || url.pathname === '/__mock/logout') {
      const login = url.pathname === '/admin/login'
      res.statusCode = 302
      res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=1; Path=/; SameSite=Lax${login ? '' : '; Max-Age=0'}`)
      res.setHeader('Location', safeRedirect(url))
      return res.end()
    }
    if (url.pathname === '/__mock/scenario') {
      return json(res, { scenario, available: ['default', ...MOCK_SCENARIOS] })
    }
    if (url.pathname.startsWith('/__mock/scenario/')) {
      const raw = url.pathname.slice('/__mock/scenario/'.length)
      let name = raw
      try {
        name = decodeURIComponent(raw)
      } catch {
        return json(res, { error: `Unknown mock scenario: ${raw}`, available: ['default', ...MOCK_SCENARIOS] }, 404)
      }
      if (name !== 'default' && !SCENARIO_SET.has(name)) {
        return json(res, { error: `Unknown mock scenario: ${name}`, available: ['default', ...MOCK_SCENARIOS] }, 404)
      }
      res.statusCode = 302
      res.setHeader(
        'Set-Cookie',
        name === 'default' ? `${SCENARIO_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0` : `${SCENARIO_COOKIE}=${name}; Path=/; SameSite=Lax`,
      )
      res.setHeader('Location', safeRedirect(url))
      return res.end()
    }
    if (url.pathname === '/api/rpc2' && req.method === 'POST') {
      if (scenario === 'private' && !admin) return json(res, PRIVATE_DENIED, 401)
      const body = JSON.parse(await readBody(req)) as RpcRequest | RpcRequest[]
      // Small delay so loading states are visible in development.
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
      return json(res, Array.isArray(body) ? body.map((b) => answer(b, admin, scenario)) : answer(body, admin, scenario))
    }
    next()
  }
}

export function mockApiPlugin(): Plugin {
  const middleware = createMockMiddleware()
  return {
    name: 'komari-mock-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}
