// Counts the messages a person sent, from lines of the saved conversation.
// The engine's own counter starts over when a long conversation is summarized.
// A conversation reopened after a summary goes on in a new file, which lists the
// files it came from and names the message it goes on from.

type Row = {
  type?: string
  subtype?: string
  uuid?: string
  logicalParentUuid?: string
  isMeta?: boolean
  isSidechain?: boolean
  origin?: { kind?: string }
  attachment?: { type?: string; isMeta?: boolean; origin?: { kind?: string } }
  sessions?: string | { id: string; via: string }[]
}

const parse = (line: string): Row | undefined => {
  try {
    return JSON.parse(line) as Row
  } catch {
    return undefined
  }
}

const isSent = (row: Row): boolean => {
  if (row.isSidechain) return false
  if (row.type === 'user') return row.origin?.kind === 'human' && !row.isMeta

  // A message sent while Claude was working.
  const sent = row.type === 'attachment' ? row.attachment : undefined

  return sent?.type === 'queued_command' && sent.origin?.kind === 'human' && !sent.isMeta
}

export type Tally = {
  path: string
  offset: number
  rest: string
  /** The ids of the messages sent: a copy in another file counts once. */
  ids: Set<string>
  /** The sessions this one goes on from, oldest first. */
  older: string[]
  /** Where in the older file this one goes on from. */
  from: string | undefined
  hasRows: boolean
  /** The last row to read, when a later file branches off there. */
  until: string | undefined
  isDone: boolean
}

export const newTally = (path: string, until?: string): Tally => ({
  path,
  offset: 0,
  rest: '',
  ids: new Set(),
  older: [],
  from: undefined,
  hasRows: false,
  until,
  isDone: false,
})

const addLine = (tally: Tally, line: string): void => {
  if (!tally.hasRows && line.includes('"parentUuid"')) {
    tally.hasRows = true
    const row = parse(line)
    if (row?.subtype === 'compact_boundary') tally.from = row.logicalParentUuid
  }
  if (line.includes('"type":"derived-from"')) {
    const row = parse(line)
    if (row?.type === 'derived-from' && row.sessions !== undefined) {
      try {
        const list = typeof row.sessions === 'string' ? JSON.parse(row.sessions) : row.sessions
        tally.older = (list as { id: string; via: string }[])
          .filter(one => one.via === 'compact')
          .map(one => one.id)
      } catch {
        // A list this version cannot read: only this file counts.
      }
    }
  }
  // Most lines are replies and tool results: skip them unparsed.
  if (line.includes('"kind":"human"')) {
    const row = parse(line)
    if (row && isSent(row)) tally.ids.add(row.uuid ?? `${tally.path}#${tally.ids.size}`)
  }
  if (tally.until !== undefined && line.includes(`"uuid":"${tally.until}"`)) {
    tally.isDone = true
  }
}

/** Adds the next piece of the file; a line cut at its end waits for more. */
export const addPiece = (tally: Tally, piece: string): void => {
  const lines = (tally.rest + piece).split('\n')
  tally.rest = lines.pop() ?? ''
  for (const line of lines) {
    if (tally.isDone) return
    addLine(tally, line)
  }
}

/** The file of another session, kept beside this one. */
export const besidePath = (path: string, id: string): string =>
  path.replace(/[^\\/]+$/, `${id}.jsonl`)
