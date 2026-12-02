export type Snapshot = {
  tokens: number | null
  window: number
  fiveHour: number | null
  weekly: number | null
  usd: number | null
}

declare module 'claude-code' {
  interface PluginState {
    'token-counter': {
      snap: Snapshot | null
      limit: number
      warnedContext: boolean
      warnedRate: boolean
    }
  }
}
