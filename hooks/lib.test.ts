import { expect, test } from 'claude-code/testing'
import type { SessionContextBreakdown } from 'claude-code'

import {
  DAY,
  HOUR,
  MINUTE,
  TIPS,
  WEEKLY,
  addSample,
  addWeeklySample,
  duration,
  forecast,
  k,
  limitLabel,
  parseLimit,
  report,
} from './lib'

test('parseLimit reads the ways people type a number', async () => {
  expect(parseLimit('150k')).toBe(150_000)
  expect(parseLimit('1.5k')).toBe(1500)
  expect(parseLimit('120000')).toBe(120_000)
  expect(parseLimit('120 000')).toBe(120_000)
  expect(parseLimit('120.000')).toBe(120_000)
  expect(parseLimit('120,000')).toBe(120_000)
  expect(parseLimit('1,5k')).toBe(1500)
  expect(parseLimit('1,500')).toBe(1500)
  expect(parseLimit('')).toBe(null)
  expect(parseLimit('abc')).toBe(null)
  expect(parseLimit('500')).toBe(null)
})

test('k and duration format compactly', async () => {
  expect(k(999)).toBe('999')
  expect(k(84_400)).toBe('84k')
  expect(k(1500)).toBe('1.5k')
  expect(k(2000)).toBe('2k')
  expect(k(999_600)).toBe('1M')
  expect(k(1_500_000)).toBe('1.5M')
  expect(duration(25 * MINUTE)).toBe('25m')
  expect(duration(80 * MINUTE)).toBe('1h 20m')
  expect(duration(2 * HOUR)).toBe('2h')
  expect(duration(50 * HOUR)).toBe('2d 2h')
  expect(duration(0)).toBe('1m')
})

test('addSample starts over when the window resets', async () => {
  let h = addSample([], { t: 0, pct: 40 })
  h = addSample(h, { t: 5 * MINUTE, pct: 45 })
  expect(h.length).toBe(2)
  h = addSample(h, { t: 6 * MINUTE, pct: 2 })
  expect(h).toEqual([{ t: 6 * MINUTE, pct: 2 }])
})

test('addSample keeps only the last 30 minutes', async () => {
  let h = addSample([], { t: 0, pct: 10 })
  h = addSample(h, { t: 20 * MINUTE, pct: 20 })
  h = addSample(h, { t: 40 * MINUTE, pct: 30 })
  expect(h.map(s => s.pct)).toEqual([20, 30])
})

test('forecast: 1% every 2 minutes from 60% runs out in 80 minutes', async () => {
  const h = [
    { t: 0, pct: 50 },
    { t: 20 * MINUTE, pct: 60 },
  ]
  const f = forecast(h, 20 * MINUTE, 20 * MINUTE + 3 * HOUR)
  expect(f.fullInMs).toBe(80 * MINUTE)
  expect(f.resetsInMs).toBe(3 * HOUR)
  expect(limitLabel('5h', 60, f)).toBe('5h 60% · full in ~1h 20m')
})

test('forecast: no warning when the window resets first', async () => {
  const h = [
    { t: 0, pct: 50 },
    { t: 20 * MINUTE, pct: 60 },
  ]
  const f = forecast(h, 20 * MINUTE, 20 * MINUTE + 30 * MINUTE)
  expect(f.fullInMs).toBe(null)
  expect(limitLabel('5h', 60, f)).toBe('5h 60% · resets in 30m')
})

test('forecast: too little history or no rise gives no estimate', async () => {
  expect(forecast([{ t: 0, pct: 10 }], 0, null).fullInMs).toBe(null)
  expect(
    forecast(
      [
        { t: 0, pct: 10 },
        { t: MINUTE, pct: 12 },
      ],
      MINUTE,
      null,
    ).fullInMs,
  ).toBe(null)
  expect(
    forecast(
      [
        { t: 0, pct: 10 },
        { t: 10 * MINUTE, pct: 10 },
      ],
      10 * MINUTE,
      null,
    ).fullInMs,
  ).toBe(null)
  expect(limitLabel('5h', 10, { fullInMs: null, resetsInMs: null })).toBe('5h 10%')
})

test('forecast: at 100% it points at the reset, not at a limit already hit', async () => {
  const h = [
    { t: 0, pct: 90 },
    { t: 10 * MINUTE, pct: 100 },
  ]
  const f = forecast(h, 10 * MINUTE, 10 * MINUTE + HOUR)
  expect(f.fullInMs).toBe(null)
  expect(limitLabel('5h', 100, f)).toBe('5h 100% · resets in 1h')
})

test('forecast: the pace slows while you are idle', async () => {
  const h = [
    { t: 0, pct: 50 },
    { t: 20 * MINUTE, pct: 60 },
  ]
  // 20 idle minutes: 10 points in 40 minutes, so 40 points take 160 minutes.
  expect(forecast(h, 40 * MINUTE, 40 * MINUTE + 3 * HOUR).fullInMs).toBe(160 * MINUTE)
  // No reading for over half an hour: no idea of the pace.
  expect(forecast(h, 51 * MINUTE, null).fullInMs).toBe(null)
})

test('forecast: one point is rounding, not a pace', async () => {
  const at = (pct: number) => [
    { t: 0, pct: 91 },
    { t: 3 * MINUTE, pct },
  ]
  expect(forecast(at(92), 3 * MINUTE, 2 * HOUR).fullInMs).toBe(null)
  expect(forecast(at(93), 3 * MINUTE, 2 * HOUR).fullInMs).toBe(10.5 * MINUTE)
})

test('forecast: nothing to say once the window has reset', async () => {
  const h = [
    { t: 0, pct: 50 },
    { t: 20 * MINUTE, pct: 60 },
  ]
  expect(forecast(h, 25 * MINUTE, 22 * MINUTE)).toEqual({ fullInMs: null, resetsInMs: null })
})

test('weekly forecast: a first reading is measured from the start of the week', async () => {
  // Day 3 of the week at 72%: 1% an hour, so the last 28 points take 28 hours.
  const h = addWeeklySample([], { t: 3 * DAY, pct: 72 }, 7 * DAY)
  expect(h).toEqual([
    { t: 0, pct: 0 },
    { t: 3 * DAY, pct: 72 },
  ])
  const f = forecast(h, 3 * DAY, 7 * DAY, WEEKLY)
  expect(limitLabel('weekly', 72, f)).toBe('weekly 72% · full in ~1d 4h')
  // Same pace, but the week ends first.
  expect(limitLabel('weekly', 72, forecast(h, 3 * DAY, 4 * DAY, WEEKLY))).toBe('weekly 72% · resets in 1d')
})

test('weekly forecast: no estimate from less than a day, or after two days without a reading', async () => {
  const busy = addWeeklySample([], { t: 10 * HOUR, pct: 40 }, 7 * DAY)
  expect(forecast(busy, 10 * HOUR, 7 * DAY, WEEKLY).fullInMs).toBe(null)
  const h = addWeeklySample([], { t: 2 * DAY, pct: 60 }, 7 * DAY)
  expect(forecast(h, 3 * DAY, 7 * DAY, WEEKLY).fullInMs).toBe(2 * DAY)
  expect(forecast(h, 4 * DAY + HOUR, 7 * DAY, WEEKLY).fullInMs).toBe(null)
})

test('addWeeklySample starts over when the week resets, seen or not', async () => {
  const old = [
    { t: 5 * DAY, pct: 20 },
    { t: 6 * DAY, pct: 30 },
  ]
  // Already past last week's 30%, so only the time tells that it reset.
  expect(addWeeklySample(old, { t: 9 * DAY, pct: 45 }, 14 * DAY)).toEqual([
    { t: 7 * DAY, pct: 0 },
    { t: 9 * DAY, pct: 45 },
  ])
  // A reset in the middle of the week shows as a drop.
  expect(addWeeklySample(old, { t: 6.5 * DAY, pct: 1 }, 7 * DAY)).toEqual([{ t: 6.5 * DAY, pct: 1 }])
})

test('addWeeklySample merges close readings and keeps one from before the pace window', async () => {
  let h: { t: number; pct: number }[] = []
  for (let m = 0; m <= 4 * 24 * 60; m += 5) h = addWeeklySample(h, { t: m * MINUTE, pct: m / 100 }, null)
  expect(h.length).toBeLessThan(110)
  expect(h[h.length - 1]).toEqual({ t: 4 * DAY, pct: 57.6 })
  expect(h.filter(s => s.t < 2 * DAY).length).toBe(1)
  // After a long weekend there is still something to measure from.
  expect(addWeeklySample(h, { t: 7 * DAY, pct: 58 }, null)).toEqual([
    { t: 4 * DAY, pct: 57.6 },
    { t: 7 * DAY, pct: 58 },
  ])
})

const breakdown = (over: Partial<SessionContextBreakdown> = {}): SessionContextBreakdown =>
  ({
    categories: [
      { id: 'system_prompt', name: 'System prompt', tokens: 3_000, color: 'x', isDeferred: false, kind: 'used' },
      { id: 'system_tools', name: 'System tools', tokens: 12_000, color: 'x', isDeferred: false, kind: 'used' },
      { id: 'mcp_tools', name: 'MCP tools', tokens: 14_000, color: 'x', isDeferred: false, kind: 'used' },
      { id: 'messages', name: 'Messages', tokens: 71_000, color: 'x', isDeferred: false, kind: 'used' },
      { id: 'free_space', name: 'Free space', tokens: 100_000, color: 'x', isDeferred: false, kind: 'free' },
    ],
    totalTokens: 100_000,
    maxTokens: 200_000,
    rawMaxTokens: 200_000,
    percentage: 50,
    memoryFiles: [{ path: '/p/CLAUDE.md', type: 'Project', tokens: 2_000 }],
    mcpTools: [
      { name: 'mcp__linear__a', serverName: 'linear', tokens: 8_000, isLoaded: true },
      { name: 'mcp__linear__b', serverName: 'linear', tokens: 4_000, isLoaded: true },
      { name: 'mcp__slack__a', serverName: 'slack', tokens: 2_000, isLoaded: true },
      { name: 'mcp__notion__a', serverName: 'notion', tokens: 9_000, isLoaded: false },
    ],
    messageBreakdown: {
      toolCallTokens: 6_000,
      toolResultTokens: 50_000,
      attachmentTokens: 1_000,
      assistantMessageTokens: 9_000,
      userMessageTokens: 5_000,
      redirectedContextTokens: 0,
      unattributedTokens: 0,
      toolCallsByType: [
        { name: 'Read', callTokens: 1_000, resultTokens: 38_000 },
        { name: 'Bash', callTokens: 3_000, resultTokens: 12_000 },
      ],
      attachmentsByType: [],
    },
    ...over,
  }) as SessionContextBreakdown

test('report lists categories by size, heaviest tools and MCP servers', async () => {
  const { text } = report(breakdown())
  expect(text).toContain('Context: 100k of 200k (50%)')
  const messages = text.indexOf('Messages')
  const mcp = text.indexOf('MCP tools')
  const system = text.indexOf('System prompt')
  expect(messages < mcp && mcp < system).toBe(true)
  expect(text).toContain('tool results')
  expect(text).toMatch(/Read\s+39k/)
  expect(text).toMatch(/linear \(2 tools\)\s+12k/)
  // A schema that is not loaded costs nothing yet.
  expect(text).not.toContain('notion')
  expect(text).not.toContain('Free space')
})

test('report tips point at what is worth acting on', async () => {
  const { tips } = report(breakdown())
  expect(tips.length).toBe(2)
  expect(tips[0]).toContain('Tool output is 50%')
  expect(tips[1]).toContain('linear MCP server adds 12k')
})

test('report says so when nothing stands out', async () => {
  const quiet = breakdown({
    mcpTools: [],
    messageBreakdown: undefined,
    totalTokens: 20_000,
    percentage: 10,
  })
  const r = report(quiet)
  expect(r.tips).toEqual([])
  expect(r.text).toContain('Nothing stands out.')
})

test('report suggests /compact when the context is filling up', async () => {
  const { tips } = report(breakdown({ totalTokens: 150_000, percentage: 75 }))
  expect(tips.some(t => t.includes('/compact'))).toBe(true)
})

test('report keeps numbers in one column and leaves out parts bigger than Messages', async () => {
  const { text } = report(
    breakdown({
      categories: [
        { id: 'messages', name: 'Messages', tokens: 8_000, color: 'x', isDeferred: false, kind: 'used' },
        { id: 'mcp_instructions', name: 'MCP server instructions', tokens: 4_000, color: 'x', isDeferred: false, kind: 'used' },
      ],
      mcpTools: [{ name: 'mcp__x__a', serverName: 'claude_ai_Claude_Docs', tokens: 698, isLoaded: true }],
      messageBreakdown: {
        ...breakdown().messageBreakdown!,
        toolResultTokens: 0,
        toolCallTokens: 0,
        attachmentTokens: 53_000,
        assistantMessageTokens: 3_000,
        userMessageTokens: 1_000,
        toolCallsByType: [],
      },
    }),
  )
  expect(text).not.toContain('attachments')
  const lines = text.split('\n')
  const shared = lines.filter(l => /^  \S.*\d%$/.test(l))
  const server = lines.find(l => l.includes('claude_ai_Claude_Docs'))!
  // Every row's number ends in the same column, the long labels too.
  expect(shared.length).toBe(2)
  expect(new Set(shared.map(l => l.length)).size).toBe(1)
  expect(server.length).toBe(shared[0]!.length - 6)
})

test('report names the heaviest kinds of attachment', async () => {
  const { text } = report(
    breakdown({
      messageBreakdown: {
        ...breakdown().messageBreakdown!,
        attachmentTokens: 20_000,
        attachmentsByType: [
          { name: 'skill_listing', tokens: 9_000 },
          { name: 'prompt_snapshot', tokens: 10_000 },
          { name: 'deferred_tools_delta', tokens: 800 },
          { name: 'environment', tokens: 200 },
          { name: 'edited_text_file', tokens: 600 },
        ],
      },
    }),
  )
  const lines = text.split('\n')
  const at = lines.findIndex(l => l.trim().startsWith('attachments'))
  expect(lines[at + 1]).toMatch(/^      prompt snapshot\s+10k$/)
  expect(lines[at + 2]).toMatch(/^      skill listing\s+9k$/)
  expect(lines[at + 3]).toMatch(/^      deferred tools delta\s+800$/)
  // Top three only, and nothing under 500 tokens.
  expect(text).not.toContain('edited text file')
  expect(text).not.toContain('environment')
})

test('report tips: the skill list counts once, and so do the names of connector tools', async () => {
  const withLists = (skills: number, listing: number, tools: number) =>
    report(
      breakdown({
        categories: [{ id: 'skills', name: 'Skills', tokens: skills, color: 'x', isDeferred: false, kind: 'used' }],
        mcpTools: [],
        messageBreakdown: {
          ...breakdown().messageBreakdown!,
          toolResultTokens: 0,
          attachmentsByType: [
            { name: 'skill_listing', tokens: listing },
            { name: 'deferred_tools_delta', tokens: tools },
          ],
        },
      }),
    ).tips

  const tips = withLists(10_000, 9_200, 9_000)
  expect(tips.length).toBe(2)
  expect(tips[0]).toContain('list of your skills adds 10k')
  expect(tips[0]).toContain('/plugin')
  expect(tips[1]).toContain("connectors' tools add 9k")
  expect(tips[1]).toContain('/mcp')

  // Either source of the skill list is enough; two small ones are not added up.
  expect(withLists(0, TIPS.skillListTokens, 0).length).toBe(1)
  expect(withLists(5_000, 5_000, TIPS.toolListTokens - 1)).toEqual([])
})
