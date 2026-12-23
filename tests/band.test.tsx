import { expect, mock, test } from 'claude-code/testing'

const BAND = {
  plugin: 'usage-band',
  component: 'AbovePrompt',
  surface: 'desktop',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 9 },
    view: {},
  },
} as const

const NOW = Date.parse('2026-01-01T00:00:00Z')

test('shows the figures, counts down and hides', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let spent = 2.98
  on('command.register', () => ({ value: { command: 'usage-band' } }))
  on('session.turns', () => ({ value: 4 }))
  on('session.usage', () => ({
    value: {
      startedAt: NOW,
      context: { window: 200000, tokens: 58000, percent: 29 },
      cost: { usd: spent },
      promptCache: { isWarm: true, expiresAt: NOW + 3_565_000, ttl: '1h' as const },
      rateLimits: [
        { kind: 'seven_day', percentUsed: 5 },
        { kind: 'five_hour', percentUsed: 23.5, resetsAt: '2026-01-01T01:30:00Z' },
      ],
    },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'hi', turnId: 't1' })
  spent = 5.79

  const ui = await $.ui.mount(BAND)
  const texts = async () => (await ui.findAll({ type: 'Text' })).map(one => one.text)
  expect(await texts()).toEqual([
    '#', '4', '--/s', '$2.81', '|', '$5.79', '24%', '|', '90m', '59:25', '29%', '×',
  ])
  await clock.advance(1000)
  expect((await texts())[9]).toBe('59:24')
  await clock.advance(59_000)
  expect((await texts())[8]).toBe('89m')
  expect((await texts())[9]).toBe('58:25')
  await ui.press({ key: 'hide' })
  expect(await ui.find({ key: 'hide' })).toBeUndefined()
  await ui.unmount()
})

test('shows placeholders before the first reading', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('session.turns', () => ({ value: 0 }))
  on('session.usage', () => ({
    value: { startedAt: NOW, context: { window: 200000 }, rateLimits: [] },
  }))
  const ui = await $.ui.mount(BAND)
  const texts = (await ui.findAll({ type: 'Text' })).map(one => one.text)
  expect(texts).toEqual(['#', '0', '--/s', '--', '|', '--', '--', '--', '×'])
  await ui.unmount()
})

test('the cache countdown stops at zero', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'usage-band' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.turns', () => ({ value: 1 }))
  on('session.usage', () => ({
    value: {
      startedAt: NOW,
      context: { window: 200000 },
      rateLimits: [],
      promptCache: { isWarm: true, expiresAt: NOW + 3000, ttl: '1h' as const },
    },
  }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Text', text: /^0:03$/ })).toBeDefined()
  await clock.advance(10_000)
  expect(await ui.find({ type: 'Text', text: /^0:00$/ })).toBeDefined()
  await ui.unmount()
})

test('counts messages from before a summary, and new ones as they are saved', async ($, on) => {
  const human = { kind: 'human' }
  const row = (value: unknown) => JSON.stringify(value) + '\n'
  let saved =
    row({ type: 'user', origin: human, message: { content: 'one' } }) +
    row({ type: 'user', message: { content: [{ type: 'tool_result' }] } }) +
    row({ type: 'attachment', attachment: { type: 'queued_command', origin: human } }) +
    row({ type: 'attachment', attachment: { type: 'queued_command', origin: { kind: 'peer' }, isMeta: true } }) +
    row({ type: 'user', isCompactSummary: true, message: { content: 'says "kind":"human"' } }) +
    row({ type: 'user', origin: human, message: { content: 'two' } })
  const clock = mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'usage-band' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.turns', () => ({ value: 1 }))
  on('session.info', () => ({ value: { transcriptPath: '/saved.jsonl' } }) as never)
  on('fs.stat', () => ({ value: { kind: 'file', size: saved.length, mtimeMs: NOW, isLink: false } }) as never)
  on('fs.read', (_, e) => {
    const { offset = 0, length = 0 } = e as { offset?: number; length?: number }

    return { value: saved.slice(offset, offset + length) } as never
  })
  on('session.usage', () => ({
    value: { startedAt: NOW, context: { window: 200000 }, rateLimits: [] },
  }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(10)
  const ui = await $.ui.mount(BAND)
  expect((await ui.findAll({ type: 'Text' }))[1]?.text).toBe('3')
  saved += row({ type: 'user', origin: human, message: { content: 'three' } })
  await clock.advance(30_000)
  expect((await ui.findAll({ type: 'Text' }))[1]?.text).toBe('4')
  await ui.unmount()
})

test('follows a conversation back through its older files', async ($, on) => {
  const human = { kind: 'human' }
  const row = (value: unknown) => JSON.stringify(value) + '\n'
  const said = (uuid: string) => row({ parentUuid: null, type: 'user', origin: human, uuid })
  const files: Record<string, string> = {
    '/a/new.jsonl':
      row({
        type: 'derived-from',
        sessions: JSON.stringify([
          { id: 'other', via: 'launch' },
          { id: 'gone', via: 'compact' },
          { id: 'old', via: 'compact' },
          { id: 'new', via: 'compact' },
        ]),
      }) +
      row({ parentUuid: null, type: 'system', subtype: 'compact_boundary', logicalParentUuid: 'm2' }) +
      said('m2') +
      said('m3'),
    // The last message was sent after the newer file branched off.
    '/a/old.jsonl': said('m1') + said('m2') + said('elsewhere'),
    '/a/other.jsonl': said('unrelated'),
  }
  const at = (e: unknown) => {
    const name = (e as { path: string }).path.split(/[\\/]/).pop()
    const text = files[`/a/${name}`]
    if (text === undefined) throw new Error('ENOENT')

    return text
  }
  const clock = mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'usage-band' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.turns', () => ({ value: 1 }))
  on('session.info', () => ({ value: { transcriptPath: '/a/new.jsonl' } }) as never)
  on('fs.stat', (_, e) => ({ value: { kind: 'file', size: at(e).length, mtimeMs: NOW, isLink: false } }) as never)
  on('fs.read', (_, e) => {
    const { offset = 0, length = 0 } = e as { offset?: number; length?: number }

    return { value: at(e).slice(offset, offset + length) } as never
  })
  on('session.usage', () => ({
    value: { startedAt: NOW, context: { window: 200000 }, rateLimits: [] },
  }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(10)
  const ui = await $.ui.mount(BAND)
  expect((await ui.findAll({ type: 'Text' }))[1]?.text).toBe('3')
  await ui.unmount()
})
