export type Snapshot = {
  tokens: number | null
  window: number
  fiveHour: number | null
  weekly: number | null
  /** When each plan window resets, epoch ms; absent in values stored by 0.2. */
  fiveHourResetsAt?: number | null
  weeklyResetsAt?: number | null
  usd: number | null
}

/** One reading of the 5-hour limit: when, and how much was used. */
export type Sample = { t: number; pct: number }

declare module 'claude-code' {
  interface PluginState {
    'token-counter': {
      snap: Snapshot | null
      limit: number
      warnedContext: boolean
      warnedRate: boolean
      warnedForecast: boolean
      samples: Sample[]
      /** Ticks every minute so the countdowns above the prompt stay current. */
      now: number
    }
  }
}
