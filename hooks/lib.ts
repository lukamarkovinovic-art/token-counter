// Pure helpers: no `$`, no engine calls, so tests can run them directly.
import type { SessionContextBreakdown } from 'claude-code'

import type { Sample } from '../types'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE

/** 1234 -> "1k", 999 -> "999". */
export const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)

/** "120k", "120000", "120 000", "1.5k" -> tokens; null when it is not a usable number. */
export function parseLimit(input: string): number | null {
  let raw = input.trim().toLowerCase().replace(/[\s_,]/g, '')
  if (!raw) return null
  // "120.000" is a thousands separator, "1.5k" a decimal point.
  if (/^\d{1,3}(\.\d{3})+$/.test(raw)) raw = raw.replace(/\./g, '')
  const n = raw.endsWith('k') ? Number(raw.slice(0, -1)) * 1000 : Number(raw)
  return Number.isFinite(n) && n >= 1000 ? Math.round(n) : null
}

/** 25 min -> "25m", 80 min -> "1h 20m", 50 h -> "2d 2h". */
export function duration(ms: number): string {
  const m = Math.max(1, Math.round(ms / MINUTE))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`
}

/** ISO 8601 -> epoch ms, or null. */
export const parseTime = (iso?: string) => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? t : null
}

// ---------------------------------------------------------------------------
// Forecast: when will the 5-hour limit run out at the current pace?

/** How far back the pace is measured. */
export const PACE_WINDOW = 30 * MINUTE
/** Less history than this is too noisy to forecast from. */
export const MIN_SPAN = 3 * MINUTE

/**
 * Adds a reading to the history. A drop in usage means the window reset, so the
 * history starts over; readings older than PACE_WINDOW are dropped.
 */
export function addSample(samples: readonly Sample[], s: Sample): Sample[] {
  const last = samples[samples.length - 1]
  if (last && s.pct < last.pct - 0.5) return [s]
  if (last && last.pct === s.pct && s.t - last.t < MINUTE) return [...samples]
  return [...samples, s].filter(x => s.t - x.t <= PACE_WINDOW).slice(-120)
}

export type Forecast = {
  /** Time until the limit is reached at the current pace; null when it will not be reached before the reset, or the pace is unknown. */
  fullInMs: number | null
  /** Time until the window resets; null when the engine did not say. */
  resetsInMs: number | null
}

export function forecast(samples: readonly Sample[], now: number, resetsAt: number | null): Forecast {
  const resetsInMs = resetsAt !== null && resetsAt > now ? resetsAt - now : null
  const first = samples[0]
  const last = samples[samples.length - 1]
  if (!first || !last) return { fullInMs: null, resetsInMs }

  const span = last.t - first.t
  const rise = last.pct - first.pct
  if (span < MIN_SPAN || rise <= 0 || last.pct >= 100) {
    return { fullInMs: last.pct >= 100 ? 0 : null, resetsInMs }
  }

  const perMs = rise / span
  const fullInMs = Math.max(0, (100 - last.pct) / perMs - (now - last.t))
  if (resetsInMs !== null && fullInMs >= resetsInMs) return { fullInMs: null, resetsInMs }
  return { fullInMs, resetsInMs }
}

/** "5h 62% · full in ~40m", or "5h 62% · resets in 1h 20m". */
export function limitLabel(name: string, pct: number, f: Forecast): string {
  const head = `${name} ${Math.round(pct)}%`
  if (f.fullInMs !== null) return `${head} · full in ~${duration(f.fullInMs)}`
  if (f.resetsInMs !== null) return `${head} · resets in ${duration(f.resetsInMs)}`
  return head
}

// ---------------------------------------------------------------------------
// Breakdown: where the context window's tokens go.

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)
const row = (label: string, tokens: number, share?: number, indent = 2) =>
  `${' '.repeat(indent)}${label.padEnd(24 - indent)}${k(tokens).padStart(6)}${
    share === undefined ? '' : `${String(share).padStart(5)}%`
  }`

/** Thresholds for the tips; exported so tests and the README agree. */
export const TIPS = {
  toolResultsShare: 0.4,
  mcpServerTokens: 10_000,
  memoryTokens: 10_000,
  fillShare: 0.6,
}

export type Report = { text: string; tips: string[] }

export function report(b: SessionContextBreakdown): Report {
  const used = b.categories.filter(c => c.kind === 'used')
  const total = used.reduce((n, c) => n + c.tokens, 0)
  const lines: string[] = []

  lines.push(`Context: ${k(b.totalTokens)} of ${k(b.rawMaxTokens)} (${b.percentage}%)`)
  lines.push('')
  lines.push('Where it goes:')
  for (const c of [...used].sort((a, z) => z.tokens - a.tokens)) {
    if (c.tokens <= 0) continue
    lines.push(row(c.name, c.tokens, pct(c.tokens, total)))
    if (c.id === 'messages' && b.messageBreakdown) {
      const m = b.messageBreakdown
      const parts: [string, number][] = [
        ['tool results', m.toolResultTokens],
        ['tool calls', m.toolCallTokens],
        ['your messages', m.userMessageTokens],
        ["Claude's replies", m.assistantMessageTokens],
        ['attachments', m.attachmentTokens],
      ]
      for (const [label, t] of parts.sort((a, z) => z[1] - a[1])) {
        if (t > 0) lines.push(row(label, t, undefined, 4))
      }
    }
  }

  const tools = (b.messageBreakdown?.toolCallsByType ?? [])
    .map(t => ({ name: t.name, tokens: t.callTokens + t.resultTokens }))
    .filter(t => t.tokens > 0)
    .sort((a, z) => z.tokens - a.tokens)
    .slice(0, 5)
  if (tools.length) {
    lines.push('', 'Heaviest tools in this conversation:')
    for (const t of tools) lines.push(row(t.name, t.tokens))
  }

  const servers = new Map<string, { tokens: number; count: number }>()
  for (const t of b.mcpTools) {
    if (!t.isLoaded) continue
    const s = servers.get(t.serverName) ?? { tokens: 0, count: 0 }
    servers.set(t.serverName, { tokens: s.tokens + t.tokens, count: s.count + 1 })
  }
  const serverList = [...servers].sort((a, z) => z[1].tokens - a[1].tokens)
  if (serverList.length) {
    lines.push('', 'MCP servers (sent with every request):')
    for (const [name, s] of serverList.slice(0, 5)) {
      lines.push(row(`${name} (${s.count} ${s.count === 1 ? 'tool' : 'tools'})`, s.tokens))
    }
  }

  // Tips: only what is worth acting on.
  const tips: string[] = []
  const resultTokens = b.messageBreakdown?.toolResultTokens ?? 0
  if (total > 0 && resultTokens / total >= TIPS.toolResultsShare) {
    tips.push(
      `Tool output is ${pct(resultTokens, total)}% of the context. Big file reads and long command output are the usual cause: ask for a range of lines or a summary instead.`,
    )
  }
  for (const [name, s] of serverList) {
    if (s.tokens >= TIPS.mcpServerTokens) {
      tips.push(`The ${name} MCP server adds ${k(s.tokens)} to every request. Turn it off for this session if you are not using it.`)
    }
  }
  const memory = b.memoryFiles.reduce((n, f) => n + f.tokens, 0)
  if (memory >= TIPS.memoryTokens) {
    tips.push(`Memory files (CLAUDE.md and the like) take ${k(memory)}. Trimming them saves that on every request.`)
  }
  if (b.rawMaxTokens > 0 && b.totalTokens / b.rawMaxTokens >= TIPS.fillShare) {
    tips.push(`The context is ${b.percentage}% full. /compact keeps a summary and frees most of it.`)
  }

  lines.push('', 'Tips:')
  if (tips.length) for (const t of tips) lines.push(`  - ${t}`)
  else lines.push('  Nothing stands out.')

  return { text: lines.join('\n'), tips }
}
