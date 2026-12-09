// The fold ledger: what each checkpoint's star-map section said, kept beside the
// checkpoint so a reader can rebuild it without reading the conversation. Append-only,
// one file per Session, and never in the way: a row that cannot be written is warned
// and the checkpoint goes out anyway.
//
//   <home>/star-fold/<sessionId>.jsonl
//
// Nothing here decides anything. The range is the one the checkpoint writer is already
// condensing, and the words are the map's own (src/shared/star-fold.js).
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FOLD_VERSION, describeRange, parseFoldLine, renderFoldSection, turnRangesOf } from '../../../shared/star-fold.js'
import { traceOf } from '../../../shared/star-trace.js'

const safeName = id => String(id ?? 'session').replace(/[^A-Za-z0-9._-]/g, '_')
const ledgerPath = (rt, sessionId) => join(rt.home, 'star-fold', `${safeName(sessionId)}.jsonl`)

// Which surface seqs this checkpoint is replacing. The summarizer is handed the system
// head and then the shadowed region in surface order (DSH's SummarizationInput), so the
// region is the non-system messages, counted against the surface. Undefined when the two
// cannot be lined up: then there is nothing to describe, rather than a guess.
export function seqRangeOf(session, messages) {
  const surface = session?.surface?.nodes
  if (!Array.isArray(surface) || surface.length === 0) return undefined
  const list = messages ?? []
  // Everything the summarizer was handed, less the system head in front of it, is the
  // region; so is everything after the system head the surface opens with. When the two
  // heads differ the region is not the surface prefix, and no range is claimed.
  let head = 0
  while (head < list.length && list[head]?.role === 'system') head += 1
  const region = list.length - head
  if (region === 0) return undefined
  let skip = 0
  while (skip < surface.length && session.eventAt?.(surface[skip])?.type === 'system/message') skip += 1
  if (head !== skip) return undefined
  const inside = surface.slice(skip, skip + region)
  if (inside.length !== region) return undefined
  return { fromSeq: inside[0], toSeq: inside[inside.length - 1] }
}

// The rows already written for this Session, oldest first. A line that cannot be read is
// skipped: one bad row must not hide the others.
export function readFolds(rt, sessionId) {
  let text
  try {
    text = readFileSync(ledgerPath(rt, sessionId), 'utf8')
  } catch {
    return []
  }
  const blocks = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const row = JSON.parse(line)
      // Another version of the contract: read as an empty ledger instead of guessing.
      if (row?.version !== FOLD_VERSION || !Array.isArray(row.blocks)) continue
      for (const block of row.blocks) if (block?.id !== undefined) blocks.push(block)
    } catch {
      continue
    }
  }
  return blocks
}

// The next block id in this part, in the order the checkpoints were written.
export function nextIdOf(blocks, part) {
  let highest = 0
  for (const block of blocks ?? []) {
    if (block?.part !== part) continue
    const found = /^f(\d+)$/.exec(String(block.id ?? ''))
    if (found !== null) highest = Math.max(highest, Number(found[1]))
  }
  return `f${highest + 1}`
}

// One row for this checkpoint. False when it could not be written; the caller warns and
// keeps the checkpoint it already has.
export function appendFold(rt, sessionId, block) {
  if (rt.readOnly?.() !== undefined) return false
  const row = { version: FOLD_VERSION, session: sessionId, part: block.part, blocks: [block] }
  try {
    const file = ledgerPath(rt, sessionId)
    mkdirSync(join(rt.home, 'star-fold'), { recursive: true })
    appendFileSync(file, `${JSON.stringify(row)}\n`)
    return true
  } catch (error) {
    rt.warn?.('ds-bot: star-fold row not written for %s: %s', sessionId, error)
    return false
  }
}

// The blocks this Session's checkpoints still name, rebuilt from the checkpoint text
// alone (the mark line). Used when the ledger is gone, and by anything that has only the
// conversation: turns and seqs, without the counts the ledger keeps.
export function blocksFromText(text) {
  return parseFoldLine(text).map(mark => ({ ...mark, rebuilt: true }))
}

// The section this checkpoint carries, and the block it is described by. Undefined when
// the range cannot be lined up or no turn in it has finished; the checkpoint then has
// no section, exactly as it had before this feature.
export function foldOf({ rt, session, events, range, part, summaryRef, tokensIn, verified = [], now = Date.now() }) {
  if (range === undefined || !Array.isArray(events) || events.length === 0) return undefined
  const spans = turnRangesOf(events)
  const described = describeRange(traceOf(events), range, spans)
  if (described.turns.length === 0) return undefined
  const blocks = readFolds(rt, session.id)
  const block = {
    id: nextIdOf(blocks, part),
    tier: 1,
    part,
    turns: described.turns,
    fromSeq: range.fromSeq,
    toSeq: range.toSeq,
    steps: described.steps,
    places: described.places,
    outcomes: described.outcomes,
    verified: verified.filter(text => String(text).trim() !== ''),
    summaryRef,
    tokensIn: Number(tokensIn ?? 0),
    renderedChars: 0,
    createdAt: now,
  }
  const section = renderFoldSection(block)
  if (section === '') return undefined
  block.renderedChars = section.length
  return { block, section }
}
