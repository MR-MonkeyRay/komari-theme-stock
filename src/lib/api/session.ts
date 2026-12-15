import { useQuery, useQueryClient, type Query, type QueryClient, type QueryFilters } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { isAuthDenied, isPermanent, rpc } from '../rpc'

/** Current viewer returned by `public:getMe` (`logged_in: false` for unauthenticated guests). */
export interface Me {
  logged_in: boolean
  username: string
}

export function useMe() {
  return useQuery<Me>({
    queryKey: ['me'],
    queryFn: ({ signal }) => rpc<Me>('public:getMe', {}, signal),
    staleTime: 60_000,
    // Always re-verify on window focus so logins or logouts performed in admin tabs apply immediately.
    refetchOnWindowFocus: 'always',
    retry: (failureCount, error) => !isPermanent(error) && failureCount < 1,
  })
}

export type KnownSession = 'guest' | 'admin'
export type SessionState = KnownSession | 'unknown'
export type SessionChange = 'admin-init' | 'login' | 'logout' | null

/**
 * Derives session state from `useMe()`. Auth denials (`401`/`403`/`-32040`/`-32041` on private sites)
 * override stale `logged_in: true` data, while transient network/5xx errors retain the last known state.
 */
export function sessionState(me: { data: Me | undefined; error: unknown }): SessionState {
  if (isAuthDenied(me.error)) return 'guest'
  if (me.data) return me.data.logged_in === true ? 'admin' : 'guest'
  return 'unknown'
}

/**
 * Advances `prev` with `next`, emitting `'admin-init'` on initial confirmed admin, `'login'`/`'logout'`
 * on state transitions, and `null` on initial guest, unchanged states, or transient `'unknown'` states.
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
 * Synchronizes React Query cache on session transitions:
 * - `'logout'`: overwrites stale `logged_in: true`, removes `['admin']` queries, and invalidates session queries.
 * - `'login'`: aborts in-flight guest requests and refetches session queries, failed/in-flight metadata, and auth-denied queries.
 * - `'admin-init'`: retries only queries that previously failed with an auth denial.
 */
export function applySessionChange(queryClient: QueryClient, change: Exclude<SessionChange, null>) {
  if (change === 'logout') {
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
  collectQueries(queryClient, { predicate: (q) => isAuthDenied(q.state.error) }, matched)
  if (change === 'login') {
    for (const queryKey of SESSION_QUERY_KEYS) collectQueries(queryClient, { queryKey }, matched)
    for (const queryKey of PRIVATE_SITE_RETRY_KEYS) {
      collectQueries(queryClient, { queryKey, predicate: (q) => q.state.status === 'error' || q.state.fetchStatus === 'fetching' }, matched)
    }
  }
  if (!matched.size) return
  const predicate = (q: Query) => matched.has(q)
  // Cancel in-flight guest requests before invalidating so late 401 responses cannot poison the cache.
  void queryClient.cancelQueries({ predicate })
  void queryClient.invalidateQueries({ predicate })
}

/** Clears stale cached data on a query whose latest fetch failed with an auth denial without triggering a refetch. */
export function dropDeniedData(queryClient: QueryClient, queryKey: readonly unknown[]) {
  const query = queryClient.getQueryCache().find({ queryKey, exact: true })
  if (query && isAuthDenied(query.state.error) && query.state.data !== undefined) {
    query.setState({ data: undefined, dataUpdatedAt: 0 })
  }
}

/** Tracks cross-tab login/logout transitions and reconciles the query cache. */
export function useSessionSync(session: SessionState) {
  const queryClient = useQueryClient()
  const known = useRef<KnownSession | null>(null)
  useEffect(() => {
    const step = stepSession(known.current, session)
    known.current = step.known
    if (step.change) applySessionChange(queryClient, step.change)
  }, [session, queryClient])
}

/** Returns true only when `public:getMe` has confirmed an active session without auth denial. */
export function useIsAdmin() {
  return sessionState(useMe()) === 'admin'
}
