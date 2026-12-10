import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FOLD_HEADING, describeRange, foldMarkOf, parseFoldLine, renderFoldSection, turnRangesOf } from '../src/shared/star-fold.js'
import { traceOf } from '../src/shared/star-trace.js'

const fixture = name => JSON.parse(readFileSync(new URL(`./fixtures/star-fold/${name}`, import.meta.url), 'utf8'))
const short = fixture('events-short.json')
const medium = fixture('events-medium.json')
const long = fixture('events-long.json')

test('a turn runs from its turn/start to the event before the next one', () => {
  // msgFrom/msgTo: the turn's own messages, which is what a checkpoint range is made of.
  assert.deepEqual(turnRangesOf(short), [{ n: 1, fromSeq: 0, toSeq: 7, msgFrom: 1, msgTo: 5 }])
  assert.deepEqual(turnRangesOf(medium).map(span => [span.n, span.fromSeq, span.toSeq, span.msgFrom, span.msgTo]), [
    [1, 0, 7, 1, 5],
    [2, 8, 27, 9, 25],
    [3, 28, 30, 29, 29],
  ])
  // The last turn ends at the last event of the log, not at its turn/start.
  const spans = turnRangesOf(long)
  assert.equal(spans.length, 6)
  assert.deepEqual(spans.at(-1), { n: 6, fromSeq: 47, toSeq: 51, msgFrom: 48, msgTo: 51 })
})

test('a turn with no steps, or one event, still gets one span', () => {
  const spans = turnRangesOf([
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'turn/start', data: { turn: 2 } },
    { seq: 2, type: 'turn/end', data: { reason: { kind: 'completed' } } },
    { seq: 3, type: 'turn/start', data: { turn: 3 } },
  ])
  assert.deepEqual(spans, [
    { n: 1, fromSeq: 0, toSeq: 0, msgFrom: 0, msgTo: 0 },
    { n: 2, fromSeq: 1, toSeq: 2, msgFrom: 1, msgTo: 1 },
    { n: 3, fromSeq: 3, toSeq: 3, msgFrom: 3, msgTo: 3 },
  ])
  // The session header carries no seq and is not a turn.
  assert.deepEqual(turnRangesOf([{ type: 'session', id: 's1' }]), [])
  assert.deepEqual(turnRangesOf(undefined), [])
})

test('a range describes the turns wholly inside it, and counts what it cannot name', () => {
  const spans = turnRangesOf(medium)
  const trace = traceOf(medium)
  const all = describeRange(trace, { fromSeq: 0, toSeq: 30 }, spans)
  assert.deepEqual(all.turns, [1, 2, 3])
  assert.equal(all.steps, 5)
  assert.deepEqual(all.outcomes, { ok: 4, failed: 1, pending: 0, running: 0 })
  assert.deepEqual(all.places, ['file:/tmp/star-fold/workspace/src/slugify.js'])
  // A turn cut in half is neither named nor counted: the first turn ends at seq 7.
  const cut = describeRange(trace, { fromSeq: 4, toSeq: 27 }, spans)
  assert.deepEqual(cut.turns, [2])
  assert.equal(cut.steps, 4)
  // Nothing of the log is in the range.
  const none = describeRange(trace, { fromSeq: 90, toSeq: 99 }, spans)
  assert.deepEqual(none.turns, [])
  assert.equal(none.steps, 0)
})

test('a turn still under way is counted as running and never named', () => {
  const spans = turnRangesOf(long)
  const trace = traceOf(long)
  const all = describeRange(trace, { fromSeq: 0, toSeq: 51 }, spans)
  assert.deepEqual(all.turns, [1, 2, 3, 4, 5])
  assert.equal(all.outcomes.running, 1)
  assert.equal(all.steps, 8)
  // A range that holds only the running turn has nothing to say.
  const only = describeRange(trace, { fromSeq: 47, toSeq: 51 }, spans)
  assert.deepEqual(only.turns, [])
  assert.equal(only.outcomes.running, 1)
  assert.equal(renderFoldSection({ id: 'f1', tier: 1, fromSeq: 47, toSeq: 51, steps: only.steps, turns: only.turns, places: only.places, outcomes: only.outcomes }), '')
})

test('the section names the turns, the places and how they ended', () => {
  const block = {
    id: 'f2', tier: 1, fromSeq: 1204, toSeq: 1398, steps: 35,
    turns: [12, 13, 14],
    places: ['file:app/electron-builder.yml', 'file:ds-bot/scripts/build-client.mjs'],
    outcomes: { ok: 31, failed: 4, pending: 0, running: 0 },
    verified: ['package-size 118.4/120 MB'],
  }
  assert.equal(renderFoldSection(block), [
    FOLD_HEADING,
    '- Turns 12-14 (seq 1204-1398): 35 steps, 2 places (app/electron-builder.yml, ds-bot/scripts/build-client.mjs); 31 ok, 4 failed; verified: package-size 118.4/120 MB.',
    '- Read any of it back word for word with read_own_chat (search, or around an anchor).',
    '(star-fold v1 f2 t1 turns 12-14 seq 1204-1398)',
  ].join('\n'))
  // One turn reads as one turn, and one step as one step.
  const one = renderFoldSection({ id: 'f1', tier: 1, fromSeq: 0, toSeq: 7, steps: 1, turns: [1], places: [], outcomes: { ok: 1, failed: 0, pending: 0, running: 0 } })
  assert.match(one, /^- Turn 1 \(seq 0-7\): 1 step; 1 ok\.$/m)
  // Turns that do not follow each other keep both.
  assert.match(renderFoldSection({ id: 'f1', tier: 1, fromSeq: 0, toSeq: 9, steps: 2, turns: [3, 7], outcomes: { ok: 2 } }), /^- Turns 3, 7 \(seq 0-9\): 2 steps; 2 ok\.$/m)
  // More places than the line names: the rest is a count, not a longer line.
  const many = renderFoldSection({ id: 'f1', tier: 1, fromSeq: 0, toSeq: 9, steps: 9, turns: [1], places: ['file:a', 'file:b', 'file:c', 'file:d', 'file:e'], outcomes: { ok: 9 } })
  assert.match(many, /5 places \(a, b, c, and 2 more\)/)
  assert.ok(many.length <= 600, `${many.length} chars`)
})

test('the mark line round-trips, and a section that lost its ledger can be read again', () => {
  const blocks = [
    { id: 'f1', tier: 1, fromSeq: 0, toSeq: 30, steps: 5, turns: [1, 2, 3], places: [], outcomes: { ok: 5 } },
    { id: 'f2', tier: 1, fromSeq: 31, toSeq: 51, steps: 3, turns: [4, 6], places: [], outcomes: { ok: 3 } },
  ]
  for (const block of blocks) assert.deepEqual(parseFoldLine(renderFoldSection(block)), [
    { version: 1, id: block.id, tier: 1, turns: block.turns, fromSeq: block.fromSeq, toSeq: block.toSeq },
  ])
  const text = [renderFoldSection(blocks[0]), '', 'unrelated text', renderFoldSection(blocks[1])].join('\n')
  assert.equal(parseFoldLine(text).length, 2)
  // Anything that is not a mark is not one: typed text, another version, a broken range.
  assert.deepEqual(parseFoldLine('(star-fold v1 f2 t1 turns 12-14 seq 1204)'), [])
  assert.deepEqual(parseFoldLine('(star-fold v1 f2 t1 turns twelve seq 1-2)'), [])
  assert.deepEqual(parseFoldLine('star-fold v1 f2 t1 turns 12-14 seq 1204-1398'), [])
  assert.deepEqual(parseFoldLine(undefined), [])
  assert.equal(foldMarkOf(blocks[1]), '(star-fold v1 f2 t1 turns 4, 6 seq 31-51)')
})

test('the section never copies what the person said, and the recorded session lines up', () => {
  const events = fixture('events-medium.json')
  const spans = turnRangesOf(events)
  const described = describeRange(traceOf(events), { fromSeq: 0, toSeq: 30 }, spans)
  const section = renderFoldSection({ id: 'f1', tier: 1, fromSeq: 0, toSeq: 30, steps: described.steps, turns: described.turns, places: described.places, outcomes: described.outcomes })
  assert.doesNotMatch(section, /slugify 里挂的那个用例|就改那个函数/)
  // The recorded session in the star map's own fixture: real events, four turns.
  const real = JSON.parse(readFileSync(new URL('./fixtures/star-map/session-events.json', import.meta.url), 'utf8'))
  const realSpans = turnRangesOf(real)
  assert.equal(realSpans.length, 4)
  assert.deepEqual(realSpans.map(span => span.n), [1, 2, 3, 4])
  const realDescribed = describeRange(traceOf(real), { fromSeq: realSpans[0].fromSeq, toSeq: realSpans.at(-1).toSeq }, realSpans)
  assert.deepEqual(realDescribed.turns, [1, 2, 3, 4])
  assert.equal(realDescribed.steps, 62)
  assert.deepEqual(realDescribed.outcomes, { ok: 58, failed: 4, pending: 0, running: 0 })
  assert.ok(realDescribed.places.length > 0 && realDescribed.places.length <= 8)
  assert.ok(realDescribed.places.every(key => key.startsWith('file:')))
})
