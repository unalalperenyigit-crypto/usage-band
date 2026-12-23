// Counts the messages a person sent, from lines of the saved conversation.
// The engine's own counter starts over when a long conversation is summarized.

type Row = {
  type?: string
  isMeta?: boolean
  isSidechain?: boolean
  origin?: { kind?: string }
  attachment?: { type?: string; isMeta?: boolean; origin?: { kind?: string } }
}

const isSent = (line: string): boolean => {
  // Most lines are replies and tool results: skip them unparsed.
  if (!line.includes('"kind":"human"')) return false

  try {
    const row = JSON.parse(line) as Row
    if (row.isSidechain) return false
    if (row.type === 'user') return row.origin?.kind === 'human' && !row.isMeta

    // A message sent while Claude was working.
    const sent = row.type === 'attachment' ? row.attachment : undefined

    return sent?.type === 'queued_command' && sent.origin?.kind === 'human' && !sent.isMeta
  } catch {
    return false
  }
}

export type Tally = { path: string; offset: number; rest: string; count: number }

export const newTally = (path: string): Tally => ({ path, offset: 0, rest: '', count: 0 })

/** Adds the next piece of the file; a line cut at its end waits for more. */
export const addPiece = (tally: Tally, piece: string): void => {
  const lines = (tally.rest + piece).split('\n')
  tally.rest = lines.pop() ?? ''
  for (const line of lines) if (isSent(line)) tally.count += 1
}
