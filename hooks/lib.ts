// Pure helpers: no `$`, no engine calls, so tests can run them directly.
import type { SessionContextBreakdown } from 'claude-code'

import type { Sample } from '../types'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

/** 999 -> "999", 1500 -> "1.5k", 84_400 -> "84k", 1_000_000 -> "1M". */
export function k(n: number): string {
  if (n < 1000) return `${n}`
  if (Math.round(n / 1000) >= 1000) return `${+(n / 1_000_000).toFixed(1)}M`
  if (n < 10_000) return `${+(n / 1000).toFixed(1)}k`
  return `${Math.round(n / 1000)}k`
}

/** "120k", "120000", "120 000", "1.5k" -> tokens; null when it is not a usable number. */
export function parseLimit(input: string): number | null {
  let raw = input.trim().toLowerCase().replace(/[\s_]/g, '')
  if (!raw) return null
  // "120.000" and "120,000" group thousands; "1.5k" and "1,5k" have a decimal point.
  if (/^\d{1,3}([.,]\d{3})+$/.test(raw)) raw = raw.replace(/[.,]/g, '')
  else raw = raw.replace(',', '.')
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
// Forecast: when will a plan limit run out at the current pace?

export type Pace = {
  /** How far back the pace is measured; with no reading for this long there is none. */
  window: number
  /** Less history than this is too noisy to forecast from. */
  minSpan: number
}

export const FIVE_HOUR: Pace = { window: 30 * MINUTE, minSpan: 3 * MINUTE }
/**
 * Days, not minutes: a weekly pace has to count the nights too, or every busy
 * afternoon would look like the limit is about to run out.
 */
export const WEEKLY: Pace = { window: 2 * DAY, minSpan: DAY }

/**
 * Readings come in whole percents, so a rise of one point can be any pace at
 * all: 91.4 -> 91.6 reads as 91 -> 92.
 */
const MIN_RISE = 2

/** Usage only goes up within a window, so a drop means it was reset. */
const wasReset = (last: Sample | undefined, s: Sample) => last !== undefined && s.pct < last.pct - 0.5

/**
 * Adds a reading to the history. A drop in usage means the window reset, so the
 * history starts over; readings older than the pace window are dropped.
 */
export function addSample(samples: readonly Sample[], s: Sample): Sample[] {
  const last = samples[samples.length - 1]
  if (wasReset(last, s)) return [s]
  if (last && last.pct === s.pct && s.t - last.t < MINUTE) return [...samples]
  return [...samples, s].filter(x => s.t - x.t <= FIVE_HOUR.window).slice(-120)
}

/** Weekly readings closer together than this are merged: the history is kept on disk. */
const WEEKLY_SPACING = 30 * MINUTE

/** When the weekly window began; null when the engine did not say when it resets. */
export const weekStart = (resetsAt: number | null) => (resetsAt === null ? null : resetsAt - 7 * DAY)

/**
 * The same for the weekly limit, whose history outlives a conversation. That
 * changes two things: a reset can pass with no reading near it, so readings from
 * before this week are dropped by time; and the newest reading older than the
 * pace window is kept, so a weekend away does not erase the pace.
 */
export function addWeeklySample(samples: readonly Sample[], s: Sample, resetsAt: number | null): Sample[] {
  const start = weekStart(resetsAt)
  // An hour of slack, as the reported reset time may shift a little.
  let h = start === null ? [...samples] : samples.filter(x => x.t >= start - HOUR)
  // The week began at 0%: with that, a fresh install has a pace to go by.
  if (!h.length && start !== null && start < s.t) h = [{ t: start, pct: 0 }]
  const last = h[h.length - 1]
  if (wasReset(last, s)) return [s]
  const before = h[h.length - 2]
  if (last && before && last.t - before.t < WEEKLY_SPACING) h.pop()
  h.push(s)
  const isOld = (x: Sample) => s.t - x.t > WEEKLY.window
  return [...h.filter(isOld).slice(-1), ...h.filter(x => !isOld(x))]
}

export type Forecast = {
  /** Time until the limit is reached at the current pace; null when it will not be reached before the reset, or the pace is unknown. */
  fullInMs: number | null
  /** Time until the window resets; null when the engine did not say. */
  resetsInMs: number | null
}

export function forecast(samples: readonly Sample[], now: number, resetsAt: number | null, pace: Pace = FIVE_HOUR): Forecast {
  // The window these readings belong to is over.
  if (resetsAt !== null && resetsAt <= now) return { fullInMs: null, resetsInMs: null }
  const resetsInMs = resetsAt === null ? null : resetsAt - now
  const first = samples[0]
  const last = samples[samples.length - 1]
  // At 100% there is nothing left to forecast: the reset is what matters.
  if (!first || !last || last.pct >= 100) return { fullInMs: null, resetsInMs }

  const rise = last.pct - first.pct
  if (last.t - first.t < pace.minSpan || rise < MIN_RISE || now - last.t > pace.window) {
    return { fullInMs: null, resetsInMs }
  }

  // Time since the last reading counts as time with no rise, so the pace
  // slows while you are idle instead of the countdown running on.
  const perMs = rise / (Math.max(now, last.t) - first.t)
  const fullInMs = (100 - last.pct) / perMs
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
type Row = { label: string; tokens: number; share?: number; indent?: number }

/** Lines and rows -> text, with the numbers in one column however long the labels are. */
function table(items: (string | Row)[]): string[] {
  const rows = items.filter((x): x is Row => typeof x !== 'string')
  const width = Math.max(24, ...rows.map(r => (r.indent ?? 2) + r.label.length + 2))
  return items.map(x => {
    if (typeof x === 'string') return x
    const indent = x.indent ?? 2
    const share = x.share === undefined ? '' : `${String(x.share).padStart(5)}%`
    return `${' '.repeat(indent)}${x.label.padEnd(width - indent)}${k(x.tokens).padStart(6)}${share}`
  })
}

/** The heaviest kinds of attachment, top 3, with readable names. */
function attachmentKinds(list: { name: string; tokens: number }[] | undefined): Row[] {
  return (list ?? [])
    .filter(a => a.tokens >= 500)
    .sort((a, z) => z.tokens - a.tokens)
    .slice(0, 3)
    .map(a => ({ label: a.name.replace(/_/g, ' '), tokens: a.tokens }))
}

/** Thresholds for the tips; exported so tests and the README agree. */
export const TIPS = {
  toolResultsShare: 0.4,
  mcpServerTokens: 10_000,
  memoryTokens: 10_000,
  skillListTokens: 8_000,
  toolListTokens: 8_000,
  fillShare: 0.6,
}

export type Report = { text: string; tips: string[] }

export function report(b: SessionContextBreakdown): Report {
  const used = b.categories.filter(c => c.kind === 'used')
  const total = used.reduce((n, c) => n + c.tokens, 0)
  const lines: (string | Row)[] = []

  lines.push(`Context: ${k(b.totalTokens)} of ${k(b.rawMaxTokens)} (${b.percentage}%)`)
  lines.push('')
  lines.push('Where it goes:')
  for (const c of [...used].sort((a, z) => z.tokens - a.tokens)) {
    if (c.tokens <= 0) continue
    lines.push({ label: c.name, tokens: c.tokens, share: pct(c.tokens, total) })
    if (c.id === 'messages' && b.messageBreakdown) {
      const m = b.messageBreakdown
      const parts: [string, number][] = [
        ['tool results', m.toolResultTokens],
        ['tool calls', m.toolCallTokens],
        ['your messages', m.userMessageTokens],
        ["Claude's replies", m.assistantMessageTokens],
        ['attachments', m.attachmentTokens],
      ]
      // The engine can count a part (attachments, say) outside Messages; a
      // part bigger than its parent would only mislead, so it is left out.
      for (const [label, t] of parts.sort((a, z) => z[1] - a[1])) {
        if (!(t > 0 && t <= c.tokens)) continue
        lines.push({ label, tokens: t, indent: 4 })
        // "attachments" alone says little: name the kinds (skill list, deferred tools…).
        if (label === 'attachments') {
          for (const a of attachmentKinds(m.attachmentsByType)) lines.push({ ...a, indent: 6 })
        }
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
    for (const t of tools) lines.push({ label: t.name, tokens: t.tokens })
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
      lines.push({ label: `${name} (${s.count} ${s.count === 1 ? 'tool' : 'tools'})`, tokens: s.tokens })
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
  const attached = (kind: string) =>
    (b.messageBreakdown?.attachmentsByType ?? []).reduce((n, a) => (a.name === kind ? n + a.tokens : n), 0)
  // The Skills category and the skill_listing attachment are the same list, so
  // the bigger of the two, never the sum.
  const skills = Math.max(used.find(c => c.id === 'skills')?.tokens ?? 0, attached('skill_listing'))
  if (skills >= TIPS.skillListTokens) {
    tips.push(
      `The list of your skills adds ${k(skills)} to every request, used or not. Turn off what this project does not need: plugins in /plugin, single skills in /skills.`,
    )
  }
  const toolList = attached('deferred_tools_delta')
  if (toolList >= TIPS.toolListTokens) {
    tips.push(
      `The names of your connectors' tools add ${k(toolList)} to every request, used or not. Turn off the ones this project does not need in /mcp, or start one session without claude.ai connectors: ENABLE_CLAUDEAI_MCP_SERVERS=false claude`,
    )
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

  return { text: table(lines).join('\n'), tips }
}
