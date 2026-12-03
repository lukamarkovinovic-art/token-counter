import { expect, mock, test } from 'claude-code/testing'
import type { On, SessionRateLimit } from 'claude-code'

import { DAY, HOUR, MINUTE } from './lib'

const T0 = Date.parse('2026-12-02T10:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()

const BAND = {
  plugin: 'token-counter',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 4,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 4 },
  },
} as const

/** The engine beneath the mod: commands, usage, store, clock, toasts. */
function engine(on: On, usage: (e: { breakdown?: string }) => unknown = () => ({
  startedAt: T0,
  context: { window: 200_000 },
  rateLimits: [],
})) {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const toasts: string[] = []
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('session.usage', (_, e) => ({ value: usage(e) }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  return { clock, toasts }
}

const fiveHour = (pct: number, resetsAt: number): SessionRateLimit => ({
  kind: 'five_hour',
  percentUsed: pct,
  resetsAt: iso(resetsAt),
})

test('the band shows tokens, a forecast and a toast when the 5-hour limit is near', async ($, on) => {
  const { clock, toasts } = engine(on)
  const resetsAt = T0 + 3 * HOUR
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  // 1% every 2 minutes: from 76% at 20 min, full in 48 min. Not yet worth a toast.
  await $.session.measure({
    context: { tokens: 42_000, window: 200_000 },
    rateLimits: [fiveHour(66, resetsAt)],
    changed: ['context', 'rateLimits'],
  })
  await clock.advance(20 * MINUTE)
  await $.session.measure({
    context: { tokens: 84_000, window: 200_000 },
    rateLimits: [fiveHour(76, resetsAt)],
    changed: ['context', 'rateLimits'],
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    // One Text holds the whole row, so it stays on one line in a narrow terminal.
    expect((await ui.find({ type: 'Text', text: /^Tokens/ }))?.text).toBe('Tokens: 84k / 150k (56%)  ·  5h 76% · full in ~48m')
    await ui.unmount()
  }
  expect(toasts.filter(t => t.includes('At this pace'))).toEqual([])

  // Ten minutes later at 86%: 20 points in 30 minutes, so 14 points take 21 minutes.
  // That is inside the 30-minute warning, so one toast.
  await clock.advance(10 * MINUTE)
  await $.session.measure({
    context: { tokens: 90_000, window: 200_000 },
    rateLimits: [fiveHour(86, resetsAt)],
    changed: ['rateLimits'],
  })
  const forecastToasts = toasts.filter(t => t.includes('At this pace'))
  expect(forecastToasts.length).toBe(1)
  expect(forecastToasts[0]).toContain('in about 21m. It resets in 2h 30m.')

  // Measuring again does not repeat it.
  await clock.advance(MINUTE)
  await $.session.measure({
    context: { tokens: 91_000, window: 200_000 },
    rateLimits: [fiveHour(86.5, resetsAt)],
    changed: ['rateLimits'],
  })
  expect(toasts.filter(t => t.includes('At this pace')).length).toBe(1)
})

test('the band counts down to the reset when the pace is safe', async ($, on) => {
  const { clock } = engine(on)
  const resetsAt = T0 + 2 * HOUR
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.session.measure({
    context: { tokens: 10_000, window: 200_000 },
    rateLimits: [fiveHour(20, resetsAt), { kind: 'seven_day', percentUsed: 31, resetsAt: iso(T0 + 50 * HOUR) }],
    changed: ['context', 'rateLimits'],
  })

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /5h/ }))?.text).toContain('5h 20% · resets in 2h  ·  weekly 31% · resets in 2d 2h')

  // The minute timer keeps the countdown current with no new measurement.
  await clock.advance(30 * MINUTE)
  expect((await ui.find({ type: 'Text', text: /5h/ }))?.text).toContain('5h 20% · resets in 1h 30m')
  await ui.unmount()
})

test('the band forecasts the weekly limit and warns once a week, across conversations', async ($, on) => {
  const { clock, toasts } = engine(on)
  const resetsAt = T0 + 4 * DAY
  const measure = (pct: number, changed: ('context' | 'rateLimits')[] = ['rateLimits']) =>
    $.session.measure({
      context: { tokens: 10_000, window: 200_000 },
      rateLimits: [{ kind: 'seven_day', percentUsed: pct, resetsAt: iso(resetsAt) }],
      changed,
    })
  const weeklyToasts = () => toasts.filter(t => t.includes('At this pace'))

  // Three days into the week at 72%: 28 hours left. Shown, not yet worth a toast.
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await measure(72)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^Tokens/ }))?.text).toContain('weekly 72% · full in ~1d 4h')
  expect(weeklyToasts()).toEqual([])

  // 8 points in 8 hours more: 20 hours left, so one toast.
  await clock.advance(8 * HOUR)
  await measure(80)
  expect(weeklyToasts()).toEqual(['At this pace you will hit your weekly limit in about 20h. It resets in 3d 16h.'])

  // A new conversation picks up the history and does not warn again.
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(HOUR)
  await measure(81)
  expect(weeklyToasts().length).toBe(1)
  expect((await ui.find({ type: 'Text', text: /^Tokens/ }))?.text).toContain('weekly 81% · full in ~19h')

  // An old reading from an idle conversation is not taken for a reset.
  await measure(60, ['context'])
  await measure(81)
  expect((await ui.find({ type: 'Text', text: /^Tokens/ }))?.text).toContain('weekly 81% · full in ~19h')
  await ui.unmount()
})

test('/token-limit reads and sets the limit', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  expect((await $.command.run({ command: 'token-limit', args: '' })).text).toContain('Current limit: 150k')
  expect((await $.command.run({ command: 'token-limit', args: '120.000' })).text).toBe('Limit set to 120k tokens.')
  expect((await $.command.run({ command: 'token-limit', args: 'lots' })).text).toContain('Enter a number')
  expect((await $.command.run({ command: 'token-limit', args: '' })).text).toContain('Current limit: 120k')
})

test('/token-usage prints the breakdown', async ($, on) => {
  engine(on, e => ({
      startedAt: T0,
      context: {
        tokens: 60_000,
        window: 200_000,
        breakdown: e.breakdown
          ? {
              categories: [
                { id: 'messages', name: 'Messages', tokens: 50_000, color: 'x', isDeferred: false, kind: 'used' },
                { id: 'system_tools', name: 'System tools', tokens: 10_000, color: 'x', isDeferred: false, kind: 'used' },
              ],
              totalTokens: 60_000,
              maxTokens: 200_000,
              rawMaxTokens: 200_000,
              percentage: 30,
              memoryFiles: [],
              mcpTools: [],
              agents: [],
              gridRows: [],
              model: 'x',
              autocompactSource: 'auto',
              isAutoCompactEnabled: true,
              apiUsage: null,
            }
          : undefined,
      },
      rateLimits: [],
  }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const { text } = await $.command.run({ command: 'token-usage', args: '' })
  expect(text).toContain('Context: 60k of 200k (30%)')
  expect(text).toMatch(/Messages\s+50k\s+83%/)
  expect(text).toContain('Nothing stands out.')
})

test('passing the token limit shows one warning', async ($, on) => {
  const { toasts } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'token-limit', args: '100k' })

  for (const tokens of [90_000, 105_000, 110_000]) {
    await $.session.measure({ context: { tokens, window: 200_000 }, rateLimits: [], changed: ['context'] })
  }
  expect(toasts).toEqual(['This conversation passed 100k tokens (now 105k). Consider /compact or a new conversation.'])
})

test('80% of a plan limit shows one warning, and 100% no forecast', async ($, on) => {
  const { clock, toasts } = engine(on)
  const resetsAt = T0 + HOUR
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const pct of [70, 81, 90, 100]) {
    await $.session.measure({ context: { tokens: 10_000, window: 200_000 }, rateLimits: [fiveHour(pct, resetsAt)], changed: ['rateLimits'] })
    await clock.advance(5 * MINUTE)
  }
  // The 80% warning fires once. Before 100% the pace runs out within 30
  // minutes, so one forecast; at 100% there is nothing left to forecast.
  expect(toasts.filter(t => t.includes('You have used'))).toEqual(['You have used 81% of your 5-hour limit.'])
  expect(toasts.filter(t => t.includes('At this pace')).length).toBe(1)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^Tokens/ }))?.text).toContain('5h 100% · resets in 40m')
  await ui.unmount()
})

test('each plan limit gets its own 80% warning', async ($, on) => {
  const { clock, toasts } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  // The weekly limit is past 80% all along; the 5-hour one gets there later.
  const weekly: SessionRateLimit = { kind: 'seven_day', percentUsed: 85, resetsAt: iso(T0 + 10 * HOUR) }
  for (const pct of [60, 70, 81, 90]) {
    await $.session.measure({
      context: { tokens: 10_000, window: 200_000 },
      rateLimits: [fiveHour(pct, T0 + 4.5 * HOUR), weekly],
      changed: ['rateLimits'],
    })
    await clock.advance(HOUR)
  }
  expect(toasts.filter(t => t.includes('You have used'))).toEqual([
    'You have used 85% of your weekly limit.',
    'You have used 81% of your 5-hour limit.',
  ])
})
