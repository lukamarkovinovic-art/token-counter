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

/** One reading of a plan limit: when, and how much was used. */
export type Sample = { t: number; pct: number }

declare module 'claude-code' {
  interface PluginState {
    'token-counter': {
      snap: Snapshot | null
      limit: number
      warnedContext: boolean
      warnedFiveHour: boolean
      warnedWeekly: boolean
      warnedForecast: boolean
      samples: Sample[]
      /** Readings of the weekly limit; the store keeps them across conversations. */
      weeklySamples: Sample[]
      /** Ticks every minute so the countdowns above the prompt stay current. */
      now: number
    }
  }
}
