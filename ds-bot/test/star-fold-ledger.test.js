import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { removeHome } from './tmp-home.mjs'
import { appendFold, blocksFromText, nextIdOf, readFolds, seqRangeOf } from '../src/features/context-compaction/host/star-fold.js'
import { renderFoldSection } from '../src/shared/star-fold.js'

const blockOf = (id, part, fromSeq, toSeq) => ({
  id, tier: 1, part, turns: [part], fromSeq, toSeq, steps: 2,
  places: ['file:src/a.js'], outcomes: { ok: 2, failed: 0, pending: 0, running: 0 },
  verified: [], summaryRef: part, tokensIn: 1_000, renderedChars: 200, createdAt: 1,
})

const homeOf = () => mkdtempSync(join(tmpdir(), 'dsb-star-fold-'))

test('a row is appended per Session, and read back in the order it was written', (t) => {
  const home = homeOf()
  t.after(() => removeHome(home))
  const rt = { home, warn: () => {}, readOnly: () => undefined }
  assert.equal(appendFold(rt, 's1', blockOf('f1', 1, 0, 30)), true)
  assert.equal(appendFold(rt, 's1', blockOf('f2', 1, 31, 51)), true)
  assert.equal(appendFold(rt, 's2', blockOf('f1', 2, 0, 9)), true)
  assert.deepEqual(readFolds(rt, 's1').map(block => block.id), ['f1', 'f2'])
  assert.deepEqual(readFolds(rt, 's2').map(block => block.id), ['f1'])
  assert.deepEqual(readFolds(rt, 's3'), [])
  // One file per Session, and a Session id that is not a file name.
  appendFold(rt, 'a/b c', blockOf('f1', 1, 0, 1))
  assert.deepEqual(readFolds(rt, 'a/b c').map(block => block.id), ['f1'])
  assert.ok(existsSync(join(home, 'star-fold', 'a_b_c.jsonl')))
})

test('a row of another version, or one that cannot be read, is skipped and never throws', (t) => {
  const home = homeOf()
  t.after(() => removeHome(home))
  const rt = { home, warn: () => {}, readOnly: () => undefined }
  appendFold(rt, 's1', blockOf('f1', 1, 0, 30))
  const file = join(home, 'star-fold', 's1.jsonl')
  writeFileSync(file, readFileSync(file, 'utf8')
    + JSON.stringify({ version: 99, session: 's1', part: 1, blocks: [blockOf('f9', 1, 0, 1)] }) + '\n'
    + '{ this is not json\n'
    + JSON.stringify({ version: 1, session: 's1', part: 1, blocks: [blockOf('f3', 1, 60, 70)] }) + '\n')
  assert.deepEqual(readFolds(rt, 's1').map(block => block.id), ['f1', 'f3'])
})

test('the next id counts the blocks of this part only, from the last rows', () => {
  const blocks = [blockOf('f1', 1, 0, 9), blockOf('f2', 1, 10, 19), blockOf('f7', 2, 0, 9), { id: 'not-a-fold', part: 1 }]
  assert.equal(nextIdOf(blocks, 1), 'f3')
  assert.equal(nextIdOf(blocks, 2), 'f8')
  assert.equal(nextIdOf(blocks, 3), 'f1')
  assert.equal(nextIdOf([], 1), 'f1')
  assert.equal(nextIdOf(undefined, 1), 'f1')
})

test('a checkpoint text alone is enough to tell which turns were folded', () => {
  const block = blockOf('f2', 3, 1204, 1398)
  const text = ['[Checkpoint 3]', 'summary', '', renderFoldSection(block), '', '## Messages to you, word for word'].join('\n')
  assert.deepEqual(blocksFromText(text), [{ version: 1, id: 'f2', tier: 1, turns: [3], fromSeq: 1204, toSeq: 1398, rebuilt: true }])
  assert.deepEqual(blocksFromText('no mark here'), [])
})

test('nothing is written while the plugin is read-only, and a failure is warned not thrown', (t) => {
  const home = homeOf()
  t.after(() => removeHome(home))
  const warned = []
  const readOnly = { home, warn: () => {}, readOnly: () => 'read-only' }
  assert.equal(appendFold(readOnly, 's1', blockOf('f1', 1, 0, 9)), false)
  assert.equal(existsSync(join(home, 'star-fold')), false)
  // A path that cannot be written: false, one warning, no exception.
  const broken = { home: join(home, 'file-not-a-dir'), warn: (...args) => warned.push(args), readOnly: () => undefined }
  writeFileSync(broken.home, 'x')
  assert.equal(appendFold(broken, 's1', blockOf('f1', 1, 0, 9)), false)
  assert.equal(warned.length, 1)
  assert.match(String(warned[0][0]), /star-fold row not written/)
})

test('the range is the region the summarizer was handed, counted against the surface', () => {
  const events = [
    { seq: 0, type: 'system/message', data: {} },
    { seq: 1, type: 'user/message', data: {} },
    { seq: 2, type: 'assistant/message', data: {} },
    { seq: 3, type: 'tool/result', data: {} },
    { seq: 4, type: 'user/message', data: {} },
  ]
  const session = { surface: { nodes: [0, 1, 2, 3, 4] }, eventAt: seq => events[seq] }
  const say = role => ({ role, content: [] })
  // The system head is never part of the region; three messages to the Bot are.
  assert.deepEqual(seqRangeOf(session, [say('system'), say('user'), say('assistant'), say('tool')]), { fromSeq: 1, toSeq: 3 })
  // A surface that does not open with the system message lines up the same way.
  const noSystem = { surface: { nodes: [1, 2, 3] }, eventAt: seq => events[seq] }
  assert.deepEqual(seqRangeOf(noSystem, [say('user'), say('assistant')]), { fromSeq: 1, toSeq: 2 })
  // The whole surface, and nothing to describe.
  assert.deepEqual(seqRangeOf(session, [say('system'), say('user'), say('assistant'), say('tool'), say('user')]), { fromSeq: 1, toSeq: 4 })
  assert.equal(seqRangeOf(session, [say('system')]), undefined)
  // A system message inside the region counts as a message of the region, not as head.
  const midSystem = [
    { seq: 0, type: 'system/message', data: {} },
    { seq: 1, type: 'user/message', data: {} },
    { seq: 2, type: 'system/message', data: {} },
    { seq: 3, type: 'assistant/message', data: {} },
  ]
  const midSession = { surface: { nodes: [0, 1, 2, 3] }, eventAt: seq => midSystem[seq] }
  assert.deepEqual(seqRangeOf(midSession, [say('system'), say('user'), say('system'), say('assistant')]), { fromSeq: 1, toSeq: 3 })
  // A region that does not start where the surface starts its own head is not claimed.
  assert.equal(seqRangeOf(session, [say('user'), say('assistant')]), undefined)
  // The messages outrun the surface, or there is none: nothing to line up, so no range.
  assert.equal(seqRangeOf(session, [say('user'), say('user'), say('user'), say('user'), say('user'), say('user')]), undefined)
  assert.equal(seqRangeOf({}, [say('user')]), undefined)
  assert.equal(seqRangeOf(session, undefined), undefined)
})
