import { expect, test } from 'claude-code/testing'
import type { SessionContextBreakdown } from 'claude-code'

import { HOUR, MINUTE, addSample, duration, forecast, k, limitLabel, parseLimit, report } from './lib'

test('parseLimit reads the ways people type a number', async () => {
  expect(parseLimit('150k')).toBe(150_000)
  expect(parseLimit('1.5k')).toBe(1500)
  expect(parseLimit('120000')).toBe(120_000)
  expect(parseLimit('120 000')).toBe(120_000)
  expect(parseLimit('120.000')).toBe(120_000)
  expect(parseLimit('120,000')).toBe(120_000)
  expect(parseLimit('')).toBe(null)
  expect(parseLimit('abc')).toBe(null)
  expect(parseLimit('500')).toBe(null)
})

test('k and duration format compactly', async () => {
  expect(k(999)).toBe('999')
  expect(k(84_400)).toBe('84k')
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
