import { atom, read, update } from 'claude-code'
import type { Register, SessionContextUsage, SessionRateLimit, SessionCost, Timer } from 'claude-code'

import type { Snapshot } from '../types'
import { MINUTE, addSample, duration, forecast, k, limitLabel, parseLimit, parseTime, report } from './lib'

const DEFAULT_LIMIT = 150_000
const RATE_WARN = 80
/** Warn when the 5-hour limit will run out within this long at the current pace. */
const FORECAST_WARN = 30 * MINUTE
/**
 * Warnings stay up twice the default. No `key`: the engine drops a keyed toast
 * unless it goes on the bar, and the warned* flags already stop repeats.
 */
const WARNING = { timeoutMs: 8000 }

const snap = atom({ plugin: 'token-counter', key: 'snap' } as const, null)
const limit = atom({ plugin: 'token-counter', key: 'limit' } as const, DEFAULT_LIMIT)
const warnedContext = atom({ plugin: 'token-counter', key: 'warnedContext' } as const, false)
const warnedRate = atom({ plugin: 'token-counter', key: 'warnedRate' } as const, false)
const warnedForecast = atom({ plugin: 'token-counter', key: 'warnedForecast' } as const, false)
const samples = atom({ plugin: 'token-counter', key: 'samples' } as const, [])
const now = atom({ plugin: 'token-counter', key: 'now' } as const, 0)

// Module variables start over on a reload, and the old timer stops with it.
let tick: Timer | undefined

const toSnap = (context: SessionContextUsage, rateLimits: SessionRateLimit[], cost?: SessionCost): Snapshot => {
  const five = rateLimits.find(r => r.kind === 'five_hour')
  const week = rateLimits.find(r => r.kind === 'seven_day')
  return {
    tokens: context.tokens ?? null,
    window: context.window,
    fiveHour: five?.percentUsed ?? null,
    weekly: week?.percentUsed ?? null,
    fiveHourResetsAt: parseTime(five?.resetsAt),
    weeklyResetsAt: parseTime(week?.resetsAt),
    usd: cost?.usd ?? null,
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const saved = Number(await $.store.get('limit'))
    if (saved > 0) await update($, limit, () => saved)

    await $.command.register({
      name: 'token-limit',
      description: 'Set the token limit for the warning, e.g. /token-limit 120k',
    })
    await $.command.register({
      name: 'token-usage',
      description: 'Show where this conversation’s tokens go, with tips to save some',
    })

    const u = await $.session.usage()
    await update($, snap, () => toSnap(u.context, u.rateLimits, u.cost))

    tick?.cancel()
    const startedAt = await $.clock.now()
    await update($, now, () => startedAt)
    tick = $.clock.every(MINUTE, async () => {
      const t = await $.clock.now()
      await update($, now, () => t)
    })

    return next(e)
  })

  on('command.run', { command: 'token-limit' }, async ($, e) => {
    if (!e.args.trim()) {
      return {
        text: `Current limit: ${k(await read($, limit))} tokens. Change it with /token-limit 120000 (or 120k).`,
      }
    }
    const n = parseLimit(e.args)
    if (n === null) {
      return { text: 'Enter a number of tokens, e.g. /token-limit 120000 or /token-limit 120k.' }
    }
    await update($, limit, () => n)
    await update($, warnedContext, () => false)
    await $.store.set('limit', n)

    return { text: `Limit set to ${k(n)} tokens.` }
  })

  on('command.run', { command: 'token-usage' }, async $ => {
    // `summary` estimates locally: no extra API requests, nothing billed.
    const u = await $.session.usage({ breakdown: 'summary' })
    if (!u.context.breakdown) {
      return { text: 'No breakdown yet. Send a message first, then try again.' }
    }
    return { text: report(u.context.breakdown).text }
  })

  on('session.measure', async ($, e, next) => {
    const s = toSnap(e.context, e.rateLimits, e.cost)
    await update($, snap, () => s)
    const t = await $.clock.now()

    // Context limit
    const max = await read($, limit)
    if (s.tokens !== null) {
      if (s.tokens >= max && !(await read($, warnedContext))) {
        await update($, warnedContext, () => true)
        $.ui.toast(
          `This conversation passed ${k(max)} tokens (now ${k(s.tokens)}). Consider /compact or a new conversation.`,
          WARNING,
        )
      } else if (s.tokens < max * 0.9) {
        await update($, warnedContext, () => false)
      }
    }

    // Plan limits: a flat warning at 80%...
    const rate = Math.max(s.fiveHour ?? 0, s.weekly ?? 0)
    if (rate >= RATE_WARN && !(await read($, warnedRate))) {
      await update($, warnedRate, () => true)
      $.ui.toast(`You have used ${Math.round(rate)}% of your plan limit.`, WARNING)
    } else if (rate < RATE_WARN - 5) {
      await update($, warnedRate, () => false)
    }

    // ...and a forecast: at this pace, when does the 5-hour limit run out?
    if (s.fiveHour !== null) {
      const fiveHour = s.fiveHour
      const history = await update($, samples, h => addSample(h ?? [], { t, pct: fiveHour }))
      const f = forecast(history, t, s.fiveHourResetsAt ?? null)
      if (f.fullInMs !== null && f.fullInMs <= FORECAST_WARN && !(await read($, warnedForecast))) {
        await update($, warnedForecast, () => true)
        const reset = f.resetsInMs !== null ? ` It resets in ${duration(f.resetsInMs)}.` : ''
        $.ui.toast(`At this pace you will hit your 5-hour limit in about ${duration(f.fullInMs)}.${reset}`, WARNING)
      } else if (f.fullInMs === null || f.fullInMs > FORECAST_WARN * 1.5) {
        await update($, warnedForecast, () => false)
      }
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, snap)
    if (e.props.hasSurvey || s === null) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const max = await read($, limit)
    const t = (await read($, now)) || (await $.clock.now())
    const used = s.tokens ?? 0
    const share = used / max
    const color = share >= 1 ? 'error' : share >= 0.8 ? 'warning' : undefined
    // Share of the user's own limit: the model's window and the compaction window
    // differ (1M vs 400k), and /token-usage already shows how full the context is.
    const pct = Math.round(share * 100)

    const parts: string[] = []
    if (s.fiveHour !== null) {
      const f = forecast(await read($, samples), t, s.fiveHourResetsAt ?? null)
      parts.push(limitLabel('5h', s.fiveHour, f))
    }
    if (s.weekly !== null) {
      const resetsAt = s.weeklyResetsAt ?? null
      parts.push(limitLabel('weekly', s.weekly, { fullInMs: null, resetsInMs: resetsAt !== null && resetsAt > t ? resetsAt - t : null }))
    }
    if (s.usd !== null && s.usd > 0) parts.push(`~$${s.usd.toFixed(2)} (estimate)`)

    const main =
      s.tokens === null
        ? 'Tokens: no data yet'
        : `Tokens: ${k(used)} / ${k(max)} (${pct}%)${share >= 1 ? ' · LIMIT PASSED' : ''}`

    // One Text so the row stays on one line and is cut at the end when narrow;
    // two sibling Texts in a row Box each shrink and wrap on their own.
    return (
      <Box>
        <Text wrap="truncate-end" dimColor>
          <Text color={color} dimColor={!color}>
            {main}
          </Text>
          {parts.length > 0 ? '  ·  ' + parts.join('  ·  ') : ''}
        </Text>
      </Box>
    )
  })
}
