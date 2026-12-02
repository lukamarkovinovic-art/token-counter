import { atom, read, update } from 'claude-code'
import type { Register, SessionContextUsage, SessionRateLimit, SessionCost } from 'claude-code'

import type { Snapshot } from '../types'

const DEFAULT_LIMIT = 150_000
const RATE_WARN = 80

const snap = atom({ plugin: 'token-counter', key: 'snap' } as const, null)
const limit = atom({ plugin: 'token-counter', key: 'limit' } as const, DEFAULT_LIMIT)
const warnedContext = atom({ plugin: 'token-counter', key: 'warnedContext' } as const, false)
const warnedRate = atom({ plugin: 'token-counter', key: 'warnedRate' } as const, false)

const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)

const toSnap = (
  context: SessionContextUsage,
  rateLimits: SessionRateLimit[],
  cost?: SessionCost,
): Snapshot => ({
  tokens: context.tokens ?? null,
  window: context.window,
  fiveHour: rateLimits.find(r => r.kind === 'five_hour')?.percentUsed ?? null,
  weekly: rateLimits.find(r => r.kind === 'seven_day')?.percentUsed ?? null,
  usd: cost?.usd ?? null,
})

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const saved = Number(await $.store.get('limit'))
    if (saved > 0) await update($, limit, () => saved)

    await $.command.register({
      name: 'granica-tokena',
      description: 'Postavi granicu tokena za upozorenje, npr. /granica-tokena 120000',
    })

    const u = await $.session.usage()
    await update($, snap, () => toSnap(u.context, u.rateLimits, u.cost))

    return next(e)
  })

  on('command.run', { command: 'granica-tokena' }, async ($, e) => {
    const raw = e.args.trim().toLowerCase().replace(/[.\s_]/g, '')
    const n = raw.endsWith('k') ? Number(raw.slice(0, -1)) * 1000 : Number(raw)
    if (!raw) {
      return {
        text: `Trenutna granica: ${k(await read($, limit))} tokena. Promjena: /granica-tokena 120000 (ili 120k).`,
      }
    }
    if (!Number.isFinite(n) || n < 1000) {
      return { text: 'Upiši broj tokena, npr. /granica-tokena 120000 ili /granica-tokena 120k.' }
    }
    await update($, limit, () => n)
    await update($, warnedContext, () => false)
    await $.store.set('limit', n)

    return { text: `Granica postavljena na ${k(n)} tokena.` }
  })

  on('session.measure', async ($, e, next) => {
    const s = toSnap(e.context, e.rateLimits, e.cost)
    await update($, snap, () => s)

    const max = await read($, limit)
    if (s.tokens !== null) {
      if (s.tokens >= max && !(await read($, warnedContext))) {
        await update($, warnedContext, () => true)
        $.ui.toast(
          `Razgovor je prešao ${k(max)} tokena (sada ${k(s.tokens)}). Razmisli o /compact ili novom razgovoru.`,
          { key: 'token-counter-kontekst' },
        )
      } else if (s.tokens < max * 0.9) {
        await update($, warnedContext, () => false)
      }
    }

    const rate = Math.max(s.fiveHour ?? 0, s.weekly ?? 0)
    if (rate >= RATE_WARN && !(await read($, warnedRate))) {
      await update($, warnedRate, () => true)
      $.ui.toast(`Potrošio si ${Math.round(rate)}% limita pretplate.`, { key: 'token-counter-limit' })
    } else if (rate < RATE_WARN - 5) {
      await update($, warnedRate, () => false)
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, snap)
    if (e.props.hasSurvey || s === null) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const max = await read($, limit)
    const used = s.tokens ?? 0
    const share = used / max
    const color = share >= 1 ? 'error' : share >= 0.8 ? 'warning' : undefined
    const pct = s.window > 0 ? Math.round((used / s.window) * 100) : 0

    const parts: string[] = []
    if (s.fiveHour !== null) parts.push(`5h limit ${Math.round(s.fiveHour)}%`)
    if (s.weekly !== null) parts.push(`tjedni ${Math.round(s.weekly)}%`)
    if (s.usd !== null && s.usd > 0) parts.push(`~$${s.usd.toFixed(2)} (procjena)`)

    const main =
      s.tokens === null
        ? 'Tokeni: još nema podataka'
        : `Tokeni: ${k(used)} / ${k(max)} (${pct}% konteksta)${share >= 1 ? ' · PREŠAO SI GRANICU' : ''}`

    return (
      <Box>
        <Text color={color} dimColor={!color}>
          {main}
        </Text>
        {parts.length > 0 && <Text dimColor>{'  ·  ' + parts.join('  ·  ')}</Text>}
      </Box>
    )
  })
}
