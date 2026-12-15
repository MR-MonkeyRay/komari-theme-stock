import { lazy } from 'react'

// Shared lazy `KLineChart` boundary so `lightweight-charts` loads only when a node drawer opens.
export const KLineChart = lazy(() => import('./KLineChart'))
