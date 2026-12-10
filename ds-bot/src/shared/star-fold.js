// A condense range described in the star map's own language: which turns it took, how
// many steps, which places the agent touched, and how they ended. Pure: no clock, no
// model, no runtime. The context-compaction module renders this into the checkpoint it
// writes, so the map a person opens and the checkpoint a model reads name the same turns
// and the same seq numbers.
//
// This layer only describes a range the caller has already chosen. It never picks one.
import { placeOf } from './star-model.js'

// The contract of a fold block. Only additions are allowed.
export const FOLD_VERSION = 1
// What the section is called in a checkpoint, so a model and a reader can tell it apart.
export const FOLD_HEADING = '## This range on the star map'
export const FOLD_POINTER = '- Read any of it back word for word with read_own_chat (search, or around an anchor).'
// The target length of the section: it is written into a message the search index keeps.
export const FOLD_LIMIT = 600
// A place a reader can look up again: files, not errands or questions.
const PLACES_MAX = 8
// How many of them the one line names before it says how many are left.
const PLACES_SHOWN = 3
const MARK_HEAD = '(star-fold v'
// The events a checkpoint can replace: the ones the model is shown. A turn/start is not
// one of them, so it lies just before the range a checkpoint covers.
const MESSAGES = new Set(['system/message', 'user/message', 'assistant/message', 'tool/result'])

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

// A turn's span in seq numbers: from its turn/start to the last event before the next
// turn/start. The trace keeps a turn's start and end as timestamps (star-trace.js:83), so
// the numbers a checkpoint and read_own_chat both use are derived here from the events.
export function turnRangesOf(events) {
  const spans = []
  let lastSeq = -1
  for (const event of events ?? []) {
    if (!Number.isInteger(event?.seq)) continue
    if (event.seq > lastSeq) lastSeq = event.seq
    if (event.type !== 'turn/start' || !Number.isInteger(event.data?.turn)) continue
    const previous = spans.at(-1)
    if (previous !== undefined) previous.toSeq = event.seq - 1
    spans.push({ n: event.data.turn, fromSeq: event.seq, toSeq: event.seq, msgFrom: undefined, msgTo: undefined })
  }
  const last = spans.at(-1)
  if (last !== undefined) last.toSeq = lastSeq
  // Where the turn's own messages begin and end: the range a checkpoint covers is made of
  // messages, so a turn is wholly inside it only when these are.
  for (const event of events ?? []) {
    if (!Number.isInteger(event?.seq) || !MESSAGES.has(event.type)) continue
    for (const span of spans) {
      if (event.seq <= span.fromSeq || event.seq > span.toSeq) continue
      if (span.msgFrom === undefined) span.msgFrom = event.seq
      span.msgTo = event.seq
    }
  }
  for (const span of spans) {
    if (span.msgFrom === undefined) { span.msgFrom = span.fromSeq; span.msgTo = span.fromSeq }
  }
  return spans
}

// '12-14' for turns that follow each other, '12, 14' for ones that do not.
function turnsText(turns) {
  const runs = []
  for (const n of turns) {
    const run = runs.at(-1)
    if (run !== undefined && n === run.at + 1) { run.at = n; continue }
    runs.push({ from: n, at: n })
  }
  return runs.map(run => (run.from === run.at ? String(run.from) : `${run.from}-${run.at}`)).join(', ')
}

// What a chosen range was, in the map's words. A turn still under way is counted, not
// named: the map names a turn once its last step has an outcome.
export function describeRange(trace, range, turnRanges = []) {
  const outcomes = { ok: 0, failed: 0, pending: 0, running: 0 }
  const turns = []
  const places = []
  for (const span of turnRanges) {
    // Only a turn wholly inside the range can be named: a turn cut in half is neither
    // described nor counted, rather than reported as something it is not.
    const msgFrom = span.msgFrom ?? span.fromSeq
    const msgTo = span.msgTo ?? span.toSeq
    if (msgFrom < range.fromSeq || msgTo > range.toSeq) continue
    const turn = trace?.turns?.find(entry => entry.n === span.n)
    if (turn === undefined) continue
    const steps = []
    let open = false
    for (const step of turn.steps) {
      if (turn.done !== true || step.done !== true) { open = true; outcomes.running += 1; continue }
      if (step.calls.some(call => call.done !== true)) { outcomes.pending += 1; continue }
      if (step.calls.some(call => call.isError === true)) outcomes.failed += 1
      else outcomes.ok += 1
      steps.push(step)
    }
    if (open) continue
    turns.push(span.n)
    for (const step of steps) {
      for (const call of step.calls) {
        const place = call.place ?? placeOf(call.name, call.args)
        if (place.kind === 'file' && !places.includes(place.key)) places.push(place.key)
      }
    }
  }
  const steps = outcomes.ok + outcomes.failed + outcomes.pending + outcomes.running
  return { turns, steps, places: places.slice(0, PLACES_MAX), outcomes }
}

// The last line of the section: what a reader needs to find the block again when the
// ledger is gone. Short on purpose, since it lands in a message the index keeps.
export function foldMarkOf(block) {
  return `(star-fold v${FOLD_VERSION} ${block.id} t${block.tier} turns ${turnsText(block.turns)} seq ${block.fromSeq}-${block.toSeq})`
}

// The marks a checkpoint carries, oldest first. The ledger is the detail; these are
// enough to tell which turns were folded when the ledger is gone.
export function parseFoldLine(text) {
  const marks = []
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim()
    if (!line.startsWith(MARK_HEAD) || !line.endsWith(')')) continue
    const words = line.slice(1, -1).split(' ')
    // star-fold v1 f2 t1 turns 12-14 seq 1204-1398
    const at = words.indexOf('seq')
    if (at !== words.length - 2 || words[0] !== 'star-fold' || words[4] !== 'turns') continue
    // A turn list that skips a number carries a space after its comma: read it as one word.
    const turnText = words.slice(5, at).join('')
    const turnNumbers = turnText.split(',').flatMap(part => {
      const bounds = part.split('-').map(Number)
      if (bounds.some(value => !Number.isInteger(value))) return []
      if (bounds.length !== 2) return bounds
      return Array.from({ length: bounds[1] - bounds[0] + 1 }, (_, at) => bounds[0] + at)
    })
    const seqs = words[at + 1].split('-').map(Number)
    if (turnNumbers.length === 0 || seqs.length !== 2 || seqs.some(value => !Number.isInteger(value))) continue
    marks.push({
      version: Number(String(words[1]).slice(1)),
      id: words[2],
      tier: Number(String(words[3]).slice(1)),
      turns: turnNumbers,
      fromSeq: seqs[0],
      toSeq: seqs[1],
    })
  }
  return marks
}

// The one line that says what the range was, so a reader can tell what the checkpoint
// left out without opening the map.
function lineOf(block, places, verified) {
  const outcomes = block.outcomes ?? {}
  const said = [`${block.turns.length === 1 ? 'Turn' : 'Turns'} ${turnsText(block.turns)} (seq ${block.fromSeq}-${block.toSeq}): ${plural(block.steps ?? 0, 'step')}`]
  if (places.length > 0) {
    const shown = places.slice(0, PLACES_SHOWN).join(', ')
    const rest = places.length > PLACES_SHOWN ? `, and ${places.length - PLACES_SHOWN} more` : ''
    said.push(`${plural(places.length, 'place')} (${shown}${rest})`)
  }
  let line = said.join(', ')
  const counts = ['ok', 'failed', 'pending', 'running']
    .filter(key => Number(outcomes[key]) > 0)
    .map(key => `${Number(outcomes[key])} ${key}`)
  if (counts.length > 0) line += `; ${counts.join(', ')}`
  return `${line}${verified.length > 0 ? `; verified: ${verified.join('; ')}` : ''}.`
}

// One section of a checkpoint, or '' when there is nothing worth saying. A range whose
// turns were all still under way has no section: the summary above already covers it.
export function renderFoldSection(block, limit = FOLD_LIMIT) {
  if (block === undefined || block === null || !Array.isArray(block.turns) || block.turns.length === 0) return ''
  const places = (block.places ?? []).map(key => String(key).replace(/^file:/, ''))
  const verified = (block.verified ?? []).map(text => String(text).trim()).filter(text => text !== '')
  // Over the target, the parts a reader can look up elsewhere go first, never the turns.
  const tries = [[places, verified], [[], verified], [[], []]]
  let section = ''
  for (const [shownPlaces, shownVerified] of tries) {
    section = [FOLD_HEADING, `- ${lineOf(block, shownPlaces, shownVerified)}`, FOLD_POINTER, foldMarkOf(block)].join('\n')
    if (section.length <= limit) break
  }
  return section
}
