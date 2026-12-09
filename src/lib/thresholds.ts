// Shared percentage thresholds keeping board cells, overview counts, status-bar alerts, and
// detail events aligned on consistent severity boundaries.

/** Usage bar and cell colors: amber at `>= 70%`, red at `>= 85%`. */
export const LEVEL = { warn: 70, danger: 85 } as const

/** High-load node filter (`CPU >= 80%` or `RAM >= 90%`; excludes disk usage and 1m load average). */
export const HOT = { cpu: 80, ram: 90 } as const

/** Status-bar alert ticker thresholds (`CPU >= 80%`, `RAM >= 85%`, `Disk >= 85%`). */
export const ALERT = {
  cpu: Math.min(HOT.cpu, LEVEL.danger),
  ram: Math.min(HOT.ram, LEVEL.danger),
  disk: LEVEL.danger,
} as const

/** Monthly traffic quota meter thresholds (`warn >= 75%`, `danger >= 90%`). */
export const QUOTA = { warn: 75, danger: 90 } as const

/** Detail CPU event hysteresis: triggers `rise` after 3 buckets `>= 80%`, `fall` after 2 buckets `< 75%`. */
export const CPU_EVENT = { rise: HOT.cpu, fall: HOT.cpu - 5 } as const
