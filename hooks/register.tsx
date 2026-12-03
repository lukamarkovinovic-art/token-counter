import { atom, read, update } from 'claude-code'
import type { Register, SessionContextUsage, SessionRateLimit, SessionCost, Timer } from 'claude-code'

import type { Sample, Snapshot } from '../types'
import {
  DAY,
  MINUTE,
  WEEKLY,
  addSample,
  addWeeklySample,
  duration,
  forecast,
  k,
  limitLabel,
  parseLimit,
  parseTime,
  report,
  weekStart,
} from './lib'
import type { Forecast } from './lib'

const DEFAULT_LIMIT = 150_000
const RATE_WARN = 80
/** Warn when the 5-hour limit will run out within this long at the current pace. */
const FORECAST_WARN = 30 * MINUTE
/** The same for the weekly limit: a day leaves time to plan around it. */
const WEEKLY_WARN = DAY
/**
 * Warnings stay up twice the default. No `key`: the engine drops a keyed toast
 * unless it goes on the bar, and the warned* flags already stop repeats.
 */
const WARNING = { timeoutMs: 8000 }

const snap = atom({ plugin: 'token-counter', key: 'snap' } as const, null)
const limit = atom({ plugin: 'token-counter', key: 'limit' } as const, DEFAULT_LIMIT)
const warnedContext = atom({ plugin: 'token-counter', key: 'warnedContext' } as const, false)
const warnedFiveHour = atom({ plugin: 'token-counter', key: 'warnedFiveHour' } as const, false)
const warnedWeekly = atom({ plugin: 'token-counter', key: 'warnedWeekly' } as const, false)
const warnedForecast = atom({ plugin: 'token-counter', key: 'warnedForecast' } as const, false)
const samples = atom({ plugin: 'token-counter', key: 'samples' } as const, [])
const weeklySamples = atom({ plugin: 'token-counter', key: 'weeklySamples' } as const, [])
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

const rateText = (name: string, rate: number) => `You have used ${Math.round(rate)}% of your ${name} limit.`

const forecastText = (name: string, fullInMs: number, f: Forecast) =>
  `At this pace you will hit your ${name} limit in about ${duration(fullInMs)}.` +
  (f.resetsInMs !== null ? ` It resets in ${duration(f.resetsInMs)}.` : '')

const asSamples = (v: unknown) => (Array.isArray(v) ? (v as Sample[]) : [])

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const saved = Number(await $.store.get('limit'))
    if (saved > 0) await update($, limit, () => saved)

    const week = asSamples(await $.store.get('weeklySamples'))
    await update($, weeklySamples, () => week)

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

    // Plan limits: a flat warning at 80%, for each limit on its own (the engine wants
    // every atom named where it is read, so no loop)...
    const fiveHour = s.fiveHour ?? 0
    if (fiveHour >= RATE_WARN && !(await read($, warnedFiveHour))) {
      await update($, warnedFiveHour, () => true)
      $.ui.toast(rateText('5-hour', fiveHour), WARNING)
    } else if (fiveHour < RATE_WARN - 5) {
      await update($, warnedFiveHour, () => false)
    }
    const weekly = s.weekly ?? 0
    if (weekly >= RATE_WARN && !(await read($, warnedWeekly))) {
      await update($, warnedWeekly, () => true)
      $.ui.toast(rateText('weekly', weekly), WARNING)
    } else if (weekly < RATE_WARN - 5) {
      await update($, warnedWeekly, () => false)
    }

    // ...and a forecast: at this pace, when does the 5-hour limit run out?
    if (s.fiveHour !== null) {
      const history = await update($, samples, h => addSample(h ?? [], { t, pct: fiveHour }))
      const f = forecast(history, t, s.fiveHourResetsAt ?? null)
      if (f.fullInMs !== null && f.fullInMs <= FORECAST_WARN && !(await read($, warnedForecast))) {
        await update($, warnedForecast, () => true)
        $.ui.toast(forecastText('5-hour', f.fullInMs, f), WARNING)
      } else if (f.fullInMs === null || f.fullInMs > FORECAST_WARN * 1.5) {
        await update($, warnedForecast, () => false)
      }
    }

    // The same for the weekly limit. Other conversations write to this history
    // too, so it is read afresh, and only a new reading goes in: an old one from
    // an idle conversation would look like a reset.
    if (s.weekly !== null && e.changed.includes('rateLimits')) {
      const resetsAt = s.weeklyResetsAt ?? null
      const history = addWeeklySample(asSamples(await $.store.get('weeklySamples')), { t, pct: s.weekly }, resetsAt)
      await update($, weeklySamples, () => history)
      await $.store.set('weeklySamples', history)
      const f = forecast(history, t, resetsAt, WEEKLY)
      if (f.fullInMs !== null && f.fullInMs <= WEEKLY_WARN) {
        // Once a week, whichever conversation gets there first.
        const warnedAt = Number((await $.store.get('weeklyWarnedAt')) ?? 0)
        if (warnedAt < (weekStart(resetsAt) ?? t - 7 * DAY)) {
          await $.store.set('weeklyWarnedAt', t)
          $.ui.toast(forecastText('weekly', f.fullInMs, f), WARNING)
        }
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
      const f = forecast(await read($, weeklySamples), t, s.weeklyResetsAt ?? null, WEEKLY)
      parts.push(limitLabel('weekly', s.weekly, f))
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
