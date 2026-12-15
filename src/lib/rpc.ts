import { create } from 'zustand'

// JSON-RPC 2.0 client for Komari's `POST /api/rpc2` endpoint and shared `fetchJson` helper.

const ENDPOINT = `${import.meta.env.BASE_URL}api/rpc2`

/** Per-request deadline (ms) covering both response headers and body read. */
const REQUEST_TIMEOUT_MS = 20_000
const TIMEOUT_CODE = -32011

export class RpcError extends Error {
  readonly code: number
  readonly method?: string
  constructor(code: number, message: string, method?: string) {
    super(message)
    this.code = code
    if (method) this.method = method
  }
}

const AUTH_DENIED_CODES = new Set([401, 403, -32040, -32041])
const PERMANENT_CODES = new Set([...AUTH_DENIED_CODES, 404, -32044, -32050, -32601, -32602])

/** Earliest Komari release providing every JSON-RPC method, field, and manifest setting used by the theme. */
export const MIN_KOMARI_VERSION = '1.4.3'

/** Returns true when Komari rejected the request due to missing authentication or permission. */
export function isAuthDenied(error: unknown): boolean {
  return error instanceof RpcError && AUTH_DENIED_CODES.has(error.code)
}

/** Returns true for non-transient errors that automatic retries cannot resolve. */
export function isPermanent(error: unknown): boolean {
  return error instanceof RpcError && PERMANENT_CODES.has(error.code)
}

/** Returns true for JSON-RPC `-32601` (`Method not found`), indicating an older Komari backend. */
export function isMethodNotFound(error: unknown): boolean {
  return error instanceof RpcError && error.code === -32601
}

/** Extracts the unsupported RPC method name from a `-32601` `RpcError`. */
export function missingMethodOf(error: unknown): string | null {
  if (!isMethodNotFound(error)) return null
  const err = error as RpcError
  if (err.method?.trim()) return err.method.trim()
  const m = err.message.trim().match(/^method not found(?::\s*|\s+)(.+)$/i)
  return m?.[1]?.trim() || err.message.trim() || null
}

export interface KomariCompatState {
  /** Set once any RPC request fails with `-32601` (`Method not found`). */
  tooOld: boolean
  /** Deduplicated list of missing RPC method names in arrival order. */
  missingMethods: string[]
  /** Set when the viewer dismisses the compatibility banner for the current page session. */
  dismissed: boolean
}

export const useKomariCompat = create<KomariCompatState>(() => ({
  tooOld: false,
  missingMethods: [],
  dismissed: false,
}))

/** Records `-32601` errors into `useKomariCompat`; ignores all other errors. */
export function recordRpcError(error: unknown) {
  if (!isMethodNotFound(error)) return
  const method = missingMethodOf(error)
  useKomariCompat.setState((s) => {
    if (!method || s.missingMethods.includes(method)) return s.tooOld ? s : { ...s, tooOld: true }
    return { ...s, tooOld: true, missingMethods: [...s.missingMethods, method] }
  })
}

export function dismissKomariNotice() {
  useKomariCompat.setState({ dismissed: true })
}

export function resetKomariCompat() {
  useKomariCompat.setState({ tooOld: false, missingMethods: [], dismissed: false })
}

export interface LoadErrorCopy {
  message: string
  detail: string | null
}

/**
 * Formats error copy for board and drawer error panels, translating `-32601` into a minimum
 * Komari version message with the raw server error preserved as secondary detail.
 */
export function describeLoadError(error: unknown, versionNotice: (version: string) => string): LoadErrorCopy {
  const raw = error instanceof Error ? error.message.trim() : ''
  if (isMethodNotFound(error)) {
    return { message: versionNotice(MIN_KOMARI_VERSION), detail: raw || null }
  }
  return { message: raw, detail: null }
}

let nextId = 1

/** Round-trip duration (ms) of the most recent completed RPC request, displayed in the status bar. */
export let lastLatency: number | null = null

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function bodyMessage(body: unknown, fallback: string) {
  return isRecord(body) && typeof body.message === 'string' && body.message.trim() ? body.message : fallback
}

function rpcErrorOf(v: unknown, method?: string): RpcError | null {
  if (!isRecord(v) || v.error == null) return null
  if (isRecord(v.error) && typeof v.error.code === 'number' && typeof v.error.message === 'string') {
    return new RpcError(v.error.code, v.error.message, method)
  }
  return new RpcError(-32603, 'invalid RPC error', method)
}

/**
 * Fetches JSON under a shared timeout covering both response headers and body read.
 * Non-2xx HTTP responses and 2xx `{ status: 'error' }` REST envelopes throw `RpcError`.
 */
export async function fetchJson(
  url: string,
  init: Omit<RequestInit, 'signal'> = {},
  signal?: AbortSignal,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<unknown> {
  const controller = new AbortController()
  let abortedBy: 'timeout' | 'caller' | null = null
  const timeoutError = () => new RpcError(TIMEOUT_CODE, 'request timed out')

  const onCallerAbort = () => {
    if (abortedBy) return
    abortedBy = 'caller'
    controller.abort(signal!.reason)
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  if (signal?.aborted) {
    onCallerAbort()
  } else {
    signal?.addEventListener('abort', onCallerAbort, { once: true })
    timer = setTimeout(() => {
      if (abortedBy) return
      abortedBy = 'timeout'
      controller.abort(timeoutError())
    }, timeoutMs)
  }

  try {
    const res = await fetch(url, { ...init, signal: controller.signal })
    if (!res.ok) {
      let message = `HTTP ${res.status}`
      try {
        message = bodyMessage(await res.json(), message)
      } catch (err) {
        // Rethrow aborts triggered while reading the error body so outer catch classifies timeouts and cancellations; ignore non-JSON parse errors.
        if (controller.signal.aborted) throw err
      }
      throw new RpcError(res.status, message)
    }
    const json: unknown = await res.json()
    if (isRecord(json) && json.status === 'error') {
      throw new RpcError(-32603, bodyMessage(json, 'request failed'))
    }
    return json
  } catch (err) {
    if (abortedBy === 'timeout') {
      throw controller.signal.reason instanceof RpcError ? controller.signal.reason : timeoutError()
    }
    if (abortedBy === 'caller') {
      throw signal?.reason ?? err
    }
    throw err
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onCallerAbort)
  }
}

async function post(body: unknown, signal?: AbortSignal) {
  const started = performance.now()
  const json = await fetchJson(
    ENDPOINT,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    },
    signal,
  )
  lastLatency = performance.now() - started
  return json
}

function unwrap<T>(res: unknown, expectedId: number, method?: string): T {
  if (!isRecord(res)) throw new RpcError(-32603, 'invalid RPC response', method)
  const err = rpcErrorOf(res, method)
  if (err) throw err
  // Verify `jsonrpc: '2.0'` and matching `id` so stray 2xx JSON (such as `{}` from a proxy) never resolves silently.
  if (res.jsonrpc !== '2.0' || res.id !== expectedId) throw new RpcError(-32603, 'invalid RPC response', method)
  return res.result as T
}

export async function rpc<T>(method: string, params: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
  const id = nextId++
  return unwrap(await post({ jsonrpc: '2.0', method, params, id }, signal), id, method)
}

/** Sends multiple JSON-RPC calls in a single HTTP POST and returns results ordered by `calls`. */
export async function rpcBatch<T extends unknown[]>(
  calls: { method: string; params?: Record<string, unknown> }[],
  signal?: AbortSignal,
): Promise<T> {
  const base = nextId
  nextId += calls.length
  const body = calls.map((c, i) => ({ jsonrpc: '2.0', method: c.method, params: c.params ?? {}, id: base + i }))
  const res = await post(body, signal)
  if (!Array.isArray(res)) {
    throw rpcErrorOf(res) ?? new RpcError(-32603, 'invalid batch response')
  }
  const byId = new Map<number, unknown>()
  for (const r of res) {
    if (isRecord(r) && typeof r.id === 'number') byId.set(r.id, r)
  }
  return calls.map((c, i) => {
    const id = base + i
    const item = byId.get(id)
    if (!item) throw new RpcError(-32603, 'missing response', c.method)
    return unwrap(item, id, c.method)
  }) as T
}
