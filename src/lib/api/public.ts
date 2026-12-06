import { useQuery } from '@tanstack/react-query'
import { fetchJson } from '../rpc'
import type { PublicSettings } from '../types'

async function getPublic(signal?: AbortSignal): Promise<PublicSettings> {
  const json = (await fetchJson(`${import.meta.env.BASE_URL}api/public`, { credentials: 'same-origin' }, signal)) as {
    status?: string
    message?: string
    data?: PublicSettings
  }
  if (json?.status !== 'success') throw new Error(json?.message || 'failed to load /api/public')
  return json.data as PublicSettings
}

export function usePublicSettings() {
  return useQuery({ queryKey: ['public'], queryFn: ({ signal }) => getPublic(signal), staleTime: 60_000 })
}
