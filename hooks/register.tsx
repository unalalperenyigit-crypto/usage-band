import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Speed } from '../types'
import { addPiece, besidePath, newTally } from './messages'
import type { Tally } from './messages'

const PIECE = 2 * 1024 * 1024

// Output tokens per second of the latest response, waiting time included.
const speed = atom({ plugin: 'usage-band', key: 'speed' } as const, null as Speed)
// The session's cost when the latest turn began.
const turnStartUsd = atom({ plugin: 'usage-band', key: 'turnStartUsd' } as const, null)
const isHidden = atom({ plugin: 'usage-band', key: 'isHidden' } as const, false)

const pct = (value: number | undefined) =>
  value === undefined ? '--' : `${Math.round(value)}%`
// Minutes and seconds left, 59:25.
const countdown = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000))

  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
const usd = (value: number) => `$${value.toFixed(2)}`

const icon = (color: string, inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`

const GAUGE = icon(
  '#8b7cf6',
  '<path d="M3.7 14.3A7.5 7.5 0 1 1 14.3 14.3M9 10.5L12 6.6"/>',
)
const DOLLAR = icon(
  '#3fa66b',
  '<circle cx="9" cy="9" r="7.5"/><path d="M11.3 6.7C10.8 6 10 5.7 9 5.7C7.700 5.7 6.700 6.3 6.700 7.3C6.700 9.700 11.4 8.300 11.4 10.700C11.4 11.700 10.4 12.3 9 12.3C7.900 12.3 7 12 6.5 11.2M9 4V5.5M9 12.5V14"/>',
)
const HOURGLASS = icon(
  '#2fa39a',
  '<circle cx="9" cy="9" r="7.5"/><path d="M6.3 5.2H11.7L6.3 12.8H11.7Z"/>',
)
const CLOCK = icon(
  '#e0944a',
  '<circle cx="9" cy="9" r="7.5"/><path d="M9 5V9.3L11.8 11"/>',
)
const ring = (percent: number) => {
  const around = 2 * Math.PI * 7
  const filled = (Math.min(100, Math.max(0, percent)) / 100) * around
  const color = percent >= 85 ? '#d9534f' : '#5b9bd5'

  return `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="3"><circle cx="9" cy="9" r="7" stroke="#888888" stroke-opacity="0.4"/><circle cx="9" cy="9" r="7" stroke="${color}" stroke-dasharray="${filled.toFixed(2)} ${around.toFixed(2)}" transform="rotate(-90 9 9)"/></svg>`
}

// The messages found so far in the saved conversation; null until read once.
let sent: number | null = null
let tally = newTally('')
// The messages of the older files this conversation goes on from.
let olderIds: Set<string> = new Set()
let isReading = false

// Reads what a saved conversation gained since the last call.
const readOn = async ($: EngineInterface, one: Tally, size: number) => {
  while (one.offset < size && !one.isDone) {
    const length = Math.min(PIECE, size - one.offset)
    addPiece(one, await $.fs.read(one.path, { offset: one.offset, length }))
    one.offset += length
  }
}

const readOlder = async ($: EngineInterface, newest: Tally) => {
  const ids = new Set<string>()
  let from = newest.from
  for (const id of [...newest.older].reverse()) {
    const path = besidePath(newest.path, id)
    if (path === newest.path) continue
    try {
      const { size } = await $.fs.stat(path)
      const one = newTally(path, from)
      await readOn($, one, size)
      for (const found of one.ids) ids.add(found)
      from = one.from
    } catch {
      // That file is gone: count the others.
      from = undefined
    }
  }

  return ids
}

const show = ($: EngineInterface) => {
  let count = tally.ids.size
  for (const id of olderIds) if (!tally.ids.has(id)) count += 1
  if (sent === count) return
  sent = count
  $.ui.invalidate('ui.render')
}

const countSent = async ($: EngineInterface) => {
  if (isReading) return
  isReading = true
  try {
    const { transcriptPath } = await $.session.info()
    if (transcriptPath === '') {
      sent = null
      return
    }
    const { size } = await $.fs.stat(transcriptPath)
    const isNew = tally.path !== transcriptPath || size < tally.offset
    if (isNew) {
      tally = newTally(transcriptPath)
      olderIds = new Set()
    }
    await readOn($, tally, size)
    show($)
    if (isNew) {
      olderIds = await readOlder($, tally)
      show($)
    }
  } catch {
    // No saved conversation to read: the engine's own count shows.
    sent = null
  } finally {
    isReading = false
  }
}

export const register: Register = on => {
  // Whether the last drawing showed a running cache countdown.
  let isCounting = false

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'usage-band',
      description: 'Show or hide the usage bar above the message box',
    })
    // The countdown moves while the session is idle.
    $.clock.every(30_000, () => {
      void countSent($)
      $.ui.invalidate('ui.render')
    })
    void countSent($)
    $.clock.every(1000, () => {
      if (isCounting) $.ui.invalidate('ui.render')
    })

    return next(e)
  })

  on('command.run', { command: 'usage-band' }, async $ => {
    const wasHidden = await read($, isHidden)
    await update($, isHidden, () => !wasHidden)

    return { text: wasHidden ? 'Usage bar shown.' : 'Usage bar hidden.' }
  })

  on('session.measure', ($, e, next) => {
    void countSent($)
    $.ui.invalidate('ui.render')

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const { cost } = await $.session.usage()
      await update($, turnStartUsd, () => cost?.usd ?? null)
      // The message is saved a moment after its turn starts.
      $.clock.after(1000, () => void countSent($))
    }

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const startedAt = await $.clock.now()
    const result = yield* next(e)

    if (e.agentId === undefined && result.usage) {
      const seconds = ((await $.clock.now()) - startedAt) / 1000
      const tokens = result.usage.output_tokens
      if (seconds > 0) {
        await update($, speed, () => Math.round(tokens / seconds))
      }
    }

    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // The terminal has its own status line for these figures.
    if (e.surface !== 'desktop' || e.props.hasSurvey || (await read($, isHidden))) {
      return next(e)
    }

    const { context, rateLimits, cost, promptCache } = await $.session.usage()
    const turns = Math.max(sent ?? 0, await $.session.turns())
    const perSecond = await read($, speed)
    const startUsd = await read($, turnStartUsd)
    const now = await $.clock.now()
    const five = rateLimits.find(limit => limit.kind === 'five_hour')
    const resetsAt = five?.resetsAt ? Date.parse(five.resetsAt) : NaN
    const reset = Number.isNaN(resetsAt)
      ? '--'
      : `${Math.max(0, Math.ceil((resetsAt - now) / 60_000))}m`

    const cacheLeft =
      promptCache?.expiresAt === undefined ? undefined : promptCache.expiresAt - now
    isCounting = cacheLeft !== undefined && cacheLeft > 0

    const { Box, Button, Svg, Text } = $.ui.resolve(e)

    return (
      <Box width="100%" height={1} marginY={-0.45} alignItems="center" justifyContent="space-between" columnGap="sm">
        <Box alignItems="center" gap="xs">
          <Text size="caption" dimColor>#</Text>
          <Text size="caption" weight="semibold" tabular>{`${turns}`}</Text>
        </Box>
        <Box alignItems="center" gap="xs">
          <Svg source={GAUGE} alt="Tokens per second" width={16} height={16} />
          <Text size="caption" weight="semibold" tabular>
            {perSecond === null ? '--/s' : `${perSecond}/s`}
          </Text>
        </Box>
        {cost && (
          <Box alignItems="center" gap="xs">
            <Svg source={DOLLAR} alt="Estimated cost: last turn, session" width={16} height={16} />
            {startUsd !== null && (
              <Text size="caption" color="success" tabular>{usd(Math.max(0, cost.usd - startUsd))}</Text>
            )}
            {startUsd !== null && <Text size="caption" dimColor>|</Text>}
            <Text size="caption" weight="semibold" tabular>{usd(cost.usd)}</Text>
          </Box>
        )}
        <Box alignItems="center" gap="xs">
          <Svg source={HOURGLASS} alt="5-hour limit: used, time until reset" width={16} height={16} />
          <Text size="caption" weight="semibold" tabular>{pct(five?.percentUsed)}</Text>
          <Text size="caption" dimColor>|</Text>
          <Text size="caption" weight="semibold" tabular>{reset}</Text>
        </Box>
        <Box alignItems="center" gap="xs">
          <Svg source={CLOCK} alt="Time until the conversation cache expires" width={16} height={16} />
          <Text size="caption" weight="semibold" tabular>
            {cacheLeft === undefined ? '--' : countdown(cacheLeft)}
          </Text>
        </Box>
        <Box alignItems="center" gap="xs">
          <Svg source={ring(context.percent ?? 0)} alt="Context used" width={16} height={16} />
          <Text size="caption" weight="semibold" tabular>{pct(context.percent)}</Text>
        </Box>
        <Button
          key="hide"
          label="Hide usage bar"
          plain
          onPress={() => update($, isHidden, () => true)}
        >
          <Box>
            <Text size="caption" dimColor>×</Text>
          </Box>
        </Button>
      </Box>
    )
  })
}
