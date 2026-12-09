// The star-map section as the checkpoint writer actually produces it: one section in the
// text, dropped before anything else when the checkpoint has to shrink, no model call of
// its own, and nothing at all while the switch is off.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { removeHome } from './tmp-home.mjs'
import { COMPACTION_FEATURE_ID, installCompaction } from '../src/features/context-compaction/host/compaction.js'
import { checkpointText } from '../src/features/context/host/steward.js'
import { FOLD_HEADING, renderFoldSection } from '../src/shared/star-fold.js'

const fixture = name => JSON.parse(readFileSync(new URL('./fixtures/star-fold/' + name, import.meta.url), 'utf8'))
const golden = name => readFileSync(new URL('./fixtures/star-fold/' + name, import.meta.url), 'utf8')
const input = fixture('checkpoint-input.json')
const events = fixture('events-medium.json')

// The surface of the fixture: every message the model can see, in order.
const SURFACE = events.filter(event => ['user/message', 'assistant/message', 'tool/result'].includes(event.type)).map(event => event.seq)
const bySeq = new Map(events.map(event => [event.seq, event]))
const say = (role, text) => ({ role, region: true, content: [{ type: 'text', text }] })

// The messages DSH derives from that surface, in the same order.
const derived = SURFACE.map(seq => {
  const event = bySeq.get(seq)
  const role = event.type === 'user/message' ? 'user' : event.type === 'tool/result' ? 'tool' : 'assistant'
  return say(role, event.type === 'user/message' ? event.data.content[0].text : 'reply')
})

const textOfMessage = message => (Array.isArray(message?.content)
  ? message.content.filter(block => block?.type === 'text').map(block => block.text ?? '').join('')
  : '')

function harness({ scale, estimate, featureOn = true, tail = 0, part = 2, summary = '- Done: the first batch' } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-star-fold-cp-'))
  const calls = []
  const warned = []
  const pruned = []
  const regions = []
  const meter = {
    estimateMessage: estimate ?? (() => scale),
    measure: () => ({ totalTokens: scale * 10, nodes: SURFACE.map(seq => ({ seq, tokens: scale })) }),
  }
  const session = {
    id: 's1',
    requestHeader: () => ({ config: { provider: 'p', model: 'm', maxTokens: 256 } }),
    deriveMessages: () => [...derived.slice(0, derived.length - tail), ...(tail > 0 ? [say('assistant', 'kept verbatim')] : [])],
    snapshotEvents: () => events,
    surface: { nodes: SURFACE },
    eventAt: seq => bySeq.get(seq),
    toolHistory: () => [],
  }
  const agent = { id: 'bot1', session }
  const rt = {
    home,
    warn: (...args) => warned.push(args),
    featureEnabled: id => (id === COMPACTION_FEATURE_ID ? featureOn : undefined),
    selfOf: id => (id === 's1' ? 'bot1' : undefined),
    roomOf: () => undefined,
    botOf: () => undefined,
    desiredModel: () => undefined,
    config: {},
    assembleLlm: async (options) => {
      calls.push(options)
      return { finish: { kind: 'stop' }, blocks: () => [{ type: 'text', text: summary }], usage: { inputTokens: 1, outputTokens: 1 } }
    },
  }
  const engine = {
    async compactIfNeeded() { return null },
    async compactNow() { return null },
    // The backend's own region request: it summarizes the region it was given.
    async compactRegion(start, end) {
      regions.push([start, end])
      return this.summarize({ messages: derived.slice(0, derived.length - tail) }, agent)
    },
    async summarize() { return { summary: [{ type: 'text', text: 'backend' }] } },
  }
  const ctx = {
    get: (name) => {
      if (name === 'tokenMeter') return meter
      if (name === 'compaction') return engine
      if (name === 'toolResultPruner') return { pruneSession: () => { pruned.push(1); return { pruned: [] } } }
      return undefined
    },
    effect: () => () => {},
    on: () => {},
    logger: { info: () => {} },
    sessions: { flush: async () => {} },
  }
  // Enough of the part to fill the recent exchanges and leave words for the messages
  // section, so a budget can be chosen that only the star-map section does not fit.
  const lines = Array.from({ length: 24 }, (_, at) => ({
    seq: 24 - at,
    who: at === 4 ? 'you' : 'bot',
    text: `${at === 4 ? 'User' : 'Bot'}: ${'step report line '.repeat(3).trim()} ${24 - at}`,
    time: 1,
  }))
  const host = {
    rt, ctx, engine,
    clock: () => '12-10 06:00',
    placeOf: () => ({ botId: 'bot1', part }),
    partLines: async function* () { for (const line of lines) yield line },
    recentToolActivity: async () => ['[part 2 #61 · 12-10 06:30] bash: npm test → 0'],
    notePlan: async () => ({ limit: 256, window: 8_000 }),
    fitHistoryForOutput: messages => messages,
    stripToolBlocks: messages => messages,
    CHECKPOINT_RETRY_SHORTER: 'shorter',
    CHECKPOINT_PARTIAL_MIN: 10,
    NO_SUMMARY: '(no summary)',
    RECENT_TOKENS: 500,
    RECENT_LINE_MAX: 200,
    TOOL_TRAIL_TOKENS: 100,
    HANDOFF_READ_MS: 1_000,
    NOTE_RETRY_MAX_TOKENS: 256,
    NOTE_TIMEOUT_MS: 1_000,
    STEWARD_MAX_TOKENS: 256,
    STEWARD_TIMEOUT_MS: 1_000,
    STEWARD_LINES: 40,
    ORIGINAL_COMPACT: Symbol.for('ds-bot/compaction'),
    isSizeError: () => false,
    measureOf: () => meter.measure(),
    tokensOf: () => meter.measure().totalTokens,
    sizeOf: () => meter.measure().totalTokens,
    localPart: () => undefined,
    contextLines: async () => ({ check: 1_000, hard: 940, usable: 1_000 }),
    partsOf: () => [1, 2],
    partsOfThread: () => [1, 2],
    switches: new Set(),
    freshParts: new Set(),
    checking: new Set(),
    partBase: new Map(),
    cutOffs: new Map(),
    noteFailures: new Map(),
    lowerPartBase: () => {},
    grown: () => true,
    isAgentIdle: () => true,
    readOnly: () => undefined,
    canMakeRoom: async () => true,
    startSwitch: () => true,
    lastTurnEnd: () => undefined,
  }
  const installed = installCompaction(host)
  installed.adoptCompaction(agent)
  const messages = derived.slice(0, derived.length - tail)
  const run = async (overrides = {}) => {
    const result = await engine.summarize({ ...(overrides.input ?? { messages }) }, agent)
    return { result, text: result?.summary?.[0]?.text, calls: calls.length }
  }
  return { home, rt, engine, installed, agent, run, calls, warned, pruned, regions, lines, session, derived }
}

test('without a section the checkpoint text is the one this code wrote before the change', () => {
  // The goldens were written by the untouched writer, before the star-map section existed.
  assert.equal(checkpointText(input.full), golden('golden-checkpoint-full.txt'))
  assert.equal(checkpointText(input.kept), golden('golden-checkpoint-kept.txt'))
  // An empty section is the same as none at all.
  assert.equal(checkpointText({ ...input.full, fold: '' }), golden('golden-checkpoint-full.txt'))
  assert.equal(checkpointText({ ...input.kept, fold: '' }), golden('golden-checkpoint-kept.txt'))
})

test('the section says what the range was, and one row points at the checkpoint', async (t) => {
  const h = harness({ scale: 10_000 })
  t.after(() => removeHome(h.home))
  const { text, calls } = await h.run()
  assert.match(text, /^\[Checkpoint 1\]/)
  assert.ok(text.includes(FOLD_HEADING), text)
  assert.match(text, /^- Turns 1-3 \(seq \d+-\d+\): 5 steps, 1 place \(\/tmp\/star-fold\/workspace\/src\/slugify\.js\); 4 ok, 1 failed\.$/m)
  assert.match(text, /\(star-fold v1 f1 t1 turns 1-3 seq \d+-\d+\)/)
  // One model call for the summary, as before: the section is written, not summarized.
  assert.equal(calls, 1)
  assert.equal(h.pruned.length, 0)
  const ledger = join(h.home, 'star-fold', 's1.jsonl')
  assert.ok(existsSync(ledger))
  const rows = readFileSync(ledger, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].version, 1)
  assert.equal(rows[0].session, 's1')
  assert.equal(rows[0].part, 2)
  const block = rows[0].blocks[0]
  assert.equal(block.id, 'f1')
  assert.equal(block.tier, 1)
  assert.equal(block.part, 2)
  assert.deepEqual(block.turns, [1, 2, 3])
  assert.equal(block.summaryRef, 1)
  assert.equal(block.tokensIn, SURFACE.length * 10_000)
  assert.ok(block.renderedChars > 0)
  // The summary still comes from the one request, and the body is what it always was.
  assert.match(text, /- Done: the first batch/)
})

test('the section is dropped first, and the text is then the one without a section', async (t) => {
  // A budget nothing fits in: the run with a section and the run without one must end on
  // the same bytes, which is only true while the section goes first.
  const withSection = harness({ scale: 10 })
  t.after(() => removeHome(withSection.home))
  const dropped = await withSection.run()
  assert.ok(!dropped.text.includes(FOLD_HEADING), dropped.text)
  // The same writer, but nothing for the section to describe: the messages outrun the
  // surface, so no range is lined up and no section is built at all.
  const withoutSection = harness({ scale: 10 })
  t.after(() => removeHome(withoutSection.home))
  const plain = await withoutSection.run({ input: { messages: [...withSection.derived, say('user', 'one too many')] } })
  assert.ok(!plain.text.includes(FOLD_HEADING))
  assert.equal(dropped.text, plain.text)
  // Neither run left a row: the section never landed.
  assert.equal(existsSync(join(withSection.home, 'star-fold', 's1.jsonl')), false)
  assert.equal(existsSync(join(withoutSection.home, 'star-fold', 's1.jsonl')), false)
  // The kept messages went the way they always did.
  assert.match(dropped.text, /\(none\)$/)
  assert.equal(dropped.calls, 1)
})

test('a section that does not fit goes alone: the messages, the tool trail and the recent exchanges stay', async (t) => {
  // Everything fits, so the checkpoint is its full self: the section, the recent exchanges,
  // the tool trail and the messages. This is the text to keep.
  const wide = harness({ scale: 10_000 })
  t.after(() => removeHome(wide.home))
  const full = await wide.run()
  const block = JSON.parse(readFileSync(join(wide.home, 'star-fold', 's1.jsonl'), 'utf8').trim()).blocks[0]
  const section = renderFoldSection(block)
  assert.ok(full.text.includes(section), full.text)
  const without = full.text.replace(section + '\n\n', '')
  // The budget now sits between the two: only the section is too much. Nothing else may go.
  const perMessage = Math.ceil(textOfMessage(derived[0]).length / 4)
  const costOf = text => Math.ceil(text.length / 4)
  const between = Math.ceil((costOf(without) + costOf(full.text)) / 2)
  const regionCost = Math.ceil((between + 112) / 0.95 / derived.length)
  assert.ok(regionCost > perMessage, 'the fixture must be worth more than its own text')
  const narrow = harness({ estimate: message => (message?.region === true ? regionCost : costOf(textOfMessage(message))) })
  t.after(() => removeHome(narrow.home))
  const dropped = await narrow.run()
  assert.ok(!dropped.text.includes(FOLD_HEADING), dropped.text)
  assert.equal(dropped.text, without)
  // Nothing of the messages, the trail or the exchanges was spent on it: the recent
  // exchanges, the tool trail and the messages kept word for word are all still there.
  for (const [what, piece] of [
    ['the newest exchange', '[part 2 #24 '],
    ['an older exchange', '[part 2 #21 '],
    ['the tool trail', '[part 2 #61 '],
    ['the oldest message kept word for word', '[part 2 #17 '],
  ]) assert.ok(dropped.text.includes(piece), `${what} went missing\n${dropped.text}`)
  assert.equal(dropped.calls, 1)
  // And no row was written for a section that never landed.
  assert.equal(existsSync(join(narrow.home, 'star-fold', 's1.jsonl')), false)
})

test('a model switch carries no section, and the range is the one DSH asked for', async (t) => {
  const h = harness({ scale: 10_000 })
  t.after(() => removeHome(h.home))
  const first = await h.engine.compactRegion(1, 27, h.agent)
  assert.ok(!String(first.summary[0].text).includes(FOLD_HEADING))
  assert.deepEqual(h.regions, [[1, 27]])
  assert.equal(existsSync(join(h.home, 'star-fold', 's1.jsonl')), false)
  // A different trace, the same range: what the writer describes never moves the range.
  h.session.snapshotEvents = () => events.slice(0, 20)
  await h.engine.compactRegion(1, 27, h.agent)
  assert.deepEqual(h.regions, [[1, 27], [1, 27]])
})

test('switched off, no checkpoint is written at all, so no section and no row', async (t) => {
  const h = harness({ scale: 10_000, featureOn: false })
  t.after(() => removeHome(h.home))
  assert.equal(h.installed.isEnabled(), false)
  // A part past its line moves on: the steward is never asked and no checkpoint is written.
  assert.equal(await h.installed.decide(h.agent, { midTurn: false }), 'switch')
  assert.equal(h.calls.length, 0)
  assert.equal(existsSync(join(h.home, 'star-fold', 's1.jsonl')), false)
  // Pruning is not part of this switch and still runs.
  const pruned = await h.installed.pruneToolResults(h.agent, { inTurn: true })
  assert.equal(pruned.pruned, 0)
  assert.equal(h.pruned.length, 1)
})
