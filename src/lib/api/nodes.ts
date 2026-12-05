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
      // Komari returns hidden nodes only to logged-in sessions, so whatever arrives may be shown;
      // hidden ones carry a 隐藏 mark.
      const list = Array.isArray(res) ? res : Object.values(res ?? {})
      return list.sort((a, b) => a.weight - b.weight || a.name.localeCompare(b.name))
    },
    refetchInterval: 60_000,
  })
  // Once the node list is denied (private-site logout), drop the pre-logout data from cache so a
  // later transient error (e.g. 502) cannot surface it again before a request succeeds.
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
    // Polling pauses in a background tab; on return, fetch at once instead of showing 陈旧 for a period.
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
  })
}
