import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { isAuthDenied, rpc } from '../rpc'
import type { NodeInfo, NodeStatus } from '../types'
import { dropDeniedData } from './session'

export function useNodes() {
  const queryClient = useQueryClient()
  const q = useQuery({
    queryKey: ['nodes'],
    queryFn: async ({ signal }) => {
      const res = await rpc<NodeInfo[] | Record<string, NodeInfo>>('public:getNodesInformation', {}, signal)
      // Komari includes `hidden: true` nodes only when the session is authenticated.
      const list = Array.isArray(res) ? res : Object.values(res ?? {})
      return list.sort((a, b) => a.weight - b.weight || a.name.localeCompare(b.name))
    },
    refetchInterval: 60_000,
  })
  // Evict pre-logout cached nodes on auth denial (private-site logout) so a subsequent transient
  // error cannot resurface them before a fresh authenticated fetch succeeds.
  useEffect(() => {
    if (isAuthDenied(q.error) && q.data !== undefined) dropDeniedData(queryClient, ['nodes'])
  }, [q.error, q.data, queryClient])
  return q
}

export function useLatestStatus(refreshSeconds: number) {
  return useQuery<Record<string, NodeStatus>>({
    queryKey: ['status'],
    queryFn: ({ signal }) => rpc<Record<string, NodeStatus>>('common:getNodesLatestStatus', {}, signal).then((r) => r ?? {}),
    refetchInterval: refreshSeconds * 1000,
    refetchIntervalInBackground: false,
    // Refetch immediately when returning from a background tab so the badge does not linger in `'stale'`.
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
  })
}
