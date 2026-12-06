import { useQuery, useQueryClient, type Query, type QueryClient, type QueryFilters } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { isAuthDenied, isPermanent, rpc } from '../rpc'

/** Current viewer; Komari answers with a `Guest` placeholder when nobody is logged in. */
export interface Me {
  logged_in: boolean
  username: string
}

export function useMe() {
  return useQuery<Me>({
    queryKey: ['me'],
    queryFn: ({ signal }) => rpc<Me>('public:getMe', {}, signal),
    staleTime: 60_000,
    // Logging in or out happens in the admin pages, often in another tab; check again whenever the
    // viewer comes back, even within staleTime, so login-only content does not linger.
    refetchOnWindowFocus: 'always',
    retry: (failureCount, error) => !isPermanent(error) && failureCount < 1,
  })
}

export type KnownSession = 'guest' | 'admin'
export type SessionState = KnownSession | 'unknown'
export type SessionChange = 'admin-init' | 'login' | 'logout' | null

/**
 * Session state from `useMe()`. On a private site a guest gets HTTP 401/403 instead of
 * `{ logged_in: false }`, and react-query keeps stale `data` across failed refetches, so an auth
 * denial overrides stale `data`; transient errors keep the last known state.
 */
export function sessionState(me: { data: Me | undefined; error: unknown }): SessionState {
  if (isAuthDenied(me.error)) return 'guest'
  if (me.data) return me.data.logged_in === true ? 'admin' : 'guest'
  return 'unknown'
}

/**
 * Advances the last known session (`prev`) with `next`, reporting:
 * - `'admin-init'` on the first confirmed admin (only retries queries previously denied with auth errors),
 * - `'login'` / `'logout'` on transitions after a session was already known,
 * - `null` for initial guest, unchanged states, and temporary `unknown` states (such as an in-flight
 *   refetch with no cached data).
 */
export function stepSession(prev: KnownSession | null, next: SessionState): { known: KnownSession | null; change: SessionChange } {
  if (next === 'unknown') return { known: prev, change: null }
  if (prev === null) return { known: next, change: next === 'admin' ? 'admin-init' : null }
  if (prev === next) return { known: next, change: null }
  return { known: next, change: next === 'admin' ? 'login' : 'logout' }
}

const SESSION_QUERY_KEYS = [['nodes'], ['status'], ['sparklines'], ['traffic-month'], ['traffic-before']] as const
const PRIVATE_SITE_RETRY_KEYS = [['metric-defs'], ['ping-tasks']] as const

function collectQueries(queryClient: QueryClient, filters: QueryFilters, into: Set<Query>) {
  for (const q of queryClient.getQueryCache().findAll(filters)) into.add(q)
}

/**
 * Syncs the query cache when the session is confirmed or changes in another tab:
 * - `'logout'`: clears stale private-site `logged_in: true`, cancels and removes `['admin']`, and
 *   invalidates session-dependent queries.
 * - `'login'`: cancels in-flight guest requests and refetches session queries, errored/fetching
 *   private-site metadata, and any auth-denied queries.
 * - `'admin-init'`: refetches only queries whose last error was an auth denial (a normal admin
 *   load has none, so it sends no extra requests).
 */
export function applySessionChange(queryClient: QueryClient, change: Exclude<SessionChange, null>) {
  if (change === 'logout') {
    // Clear stale `{ logged_in: true }` kept across a private-site 401 so a later transient error
    // cannot make `sessionState` read logged-in again.
    if (queryClient.getQueryData<Me>(['me'])?.logged_in) {
      queryClient.setQueryData<Me>(['me'], { logged_in: false, username: '' })
    }
    void queryClient.cancelQueries({ queryKey: ['admin'] })
    queryClient.removeQueries({ queryKey: ['admin'] })
    for (const queryKey of SESSION_QUERY_KEYS) {
      void queryClient.invalidateQueries({ queryKey })
    }
    return
  }

  const matched = new Set<Query>()
  // Whenever the session becomes admin (first time or after guest), retry anything whose last
  // error was an auth denial; a normal admin load has none so it sends no extra requests.
  collectQueries(queryClient, { predicate: (q) => isAuthDenied(q.state.error) }, matched)
  if (change === 'login') {
    for (const queryKey of SESSION_QUERY_KEYS) collectQueries(queryClient, { queryKey }, matched)
    // On a private site these have long staleTimes and no polling; refetch if errored or still
    // carrying a guest request in flight.
    for (const queryKey of PRIVATE_SITE_RETRY_KEYS) {
      collectQueries(queryClient, { queryKey, predicate: (q) => q.state.status === 'error' || q.state.fetchStatus === 'fetching' }, matched)
    }
  }
  if (!matched.size) return
  const predicate = (q: Query) => matched.has(q)
  // Cancel before invalidating so an in-flight guest request with no cached data is aborted
  // instead of reused (which would let its late 401 leave the query failed until reload).
  void queryClient.cancelQueries({ predicate })
  void queryClient.invalidateQueries({ predicate })
}

/**
 * Drops stale cached data from a query whose latest attempt failed with an auth denial, without
 * changing its error state or triggering a refetch.
 */
export function dropDeniedData(queryClient: QueryClient, queryKey: readonly unknown[]) {
  const query = queryClient.getQueryCache().find({ queryKey, exact: true })
  if (query && isAuthDenied(query.state.error) && query.state.data !== undefined) {
    query.setState({ data: undefined, dataUpdatedAt: 0 })
  }
}

/** Follows logins and logouts made in another tab, updating the query cache on confirmed changes. */
export function useSessionSync(session: SessionState) {
  const queryClient = useQueryClient()
  const known = useRef<KnownSession | null>(null)
  useEffect(() => {
    const step = stepSession(known.current, session)
    known.current = step.known
    if (step.change) applySessionChange(queryClient, step.change)
  }, [session, queryClient])
}

/**
 * True only when Komari last confirmed a logged-in session and the latest check was not denied.
 * While getMe is pending (or failed without a session) the page renders as for a guest, so
 * login-only content never flashes up for one.
 */
export function useIsAdmin() {
  return sessionState(useMe()) === 'admin'
}
