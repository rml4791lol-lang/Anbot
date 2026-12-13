import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FIRST_PASS_MIN, earnedTagsOf, entryOf, formOf, lineageOf, originOf, quoteOf } from '../src/features/growth/host/dex-detail.js'
import { ENGINES, engineOf } from '../src/features/local-agents/host/local-agents/engines.js'

const row = (firstPass, extra = {}) => ({
  fitItems: firstPass === undefined ? [] : [{ key: 'firstPass', ok: firstPass }],
  ...extra,
})
const run = () => row(undefined)

test('origin is native for a Bot on a local agent route and custom for every other Bot', () => {
  assert.equal(originOf(true), 'native')
  assert.equal(originOf(false), 'custom')
})

test('an earned tag needs a run of first-pass units; nothing shorter earns one', () => {
  assert.equal(FIRST_PASS_MIN, 3)
  assert.deepEqual(earnedTagsOf([]), [])
  assert.deepEqual(earnedTagsOf([row(true), row(true)]), [])
  assert.deepEqual(earnedTagsOf([row(true), row(true), row(true)]), [{ kind: 'earned', text: 'First pass ×{count}', count: 3 }])
  assert.deepEqual(earnedTagsOf(Array.from({ length: 12 }, () => row(true))), [{ kind: 'earned', text: 'First pass ×{count}', count: 12 }])
})

test('a reworked unit ends the run, and rows without a first-pass item do not', () => {
  // Three clean, then one reworked, then two clean: the run is the last two.
  assert.deepEqual(earnedTagsOf([row(true), row(true), row(true), row(false), row(true), row(true)]), [])
  // A workflow run and a hand-off without a check have no first-pass item; they are not a break.
  assert.deepEqual(earnedTagsOf([row(true), run(), row(true), run(), row(true)]), [{ kind: 'earned', text: 'First pass ×{count}', count: 3 }])
  // A rework further back is already behind the run.
  assert.deepEqual(earnedTagsOf([row(false), row(true), row(true), row(true)]), [{ kind: 'earned', text: 'First pass ×{count}', count: 3 }])
  assert.deepEqual(earnedTagsOf([row(false), row(false), row(false)]), [])
})

test('a malformed evidence row is skipped, not counted and not a break', () => {
  assert.deepEqual(earnedTagsOf([row(true), null, row(true), { fitItems: 'x' }, row(true)]), [{ kind: 'earned', text: 'First pass ×{count}', count: 3 }])
  assert.deepEqual(earnedTagsOf([row(true), { fitItems: [{ key: 'firstPass' }] }, row(true)]), [])
})

test('a Bot with no evolution on record is in its first form, named after itself', () => {
  const bot = { id: 'pro', name: 'Painter', createdAt: Date.UTC(2026, 11, 6, 8, 30) }
  assert.deepEqual(lineageOf(bot), [{ id: 'base:pro', kind: 'base', name: 'Painter', at: '2026-12-06T08:30:00.000Z' }])
  assert.deepEqual(formOf(bot), { id: 'base:pro', kind: 'base', name: 'Painter' })
})

test('a Bot record without a creation time still has a first form, with no date on it', () => {
  for (const createdAt of [undefined, null, 'last week', NaN]) {
    const bot = { id: 'old', name: 'Old', createdAt }
    assert.deepEqual(lineageOf(bot), [{ id: 'base:old', kind: 'base', name: 'Old' }])
    assert.deepEqual(formOf(bot), { id: 'base:old', kind: 'base', name: 'Old' })
  }
})

test('a quote is the first sentence of the newest answer the Bot itself said', () => {
  const tail = { kind: 'bot', preview: 'The build is green. The docs follow.', lastAt: 9, sessionId: 's1', seq: 42 }
  assert.deepEqual(quoteOf(tail), { id: 'said:s1:42', text: 'The build is green.' })
  // A user line, an empty tail and a code block are not the Bot's answer.
  assert.equal(quoteOf({ kind: 'user', preview: 'Do the thing.', lastAt: 9 }), null)
  assert.equal(quoteOf({ kind: 'bot', preview: '  ', lastAt: 9 }), null)
  assert.equal(quoteOf({ kind: 'bot', preview: '```sh\nnpm test\n```', lastAt: 9 }), null)
  assert.equal(quoteOf(undefined), null)
  assert.equal(quoteOf(null), null)
  // Without a seq the line's time names it; a long sentence is clipped.
  const long = { kind: 'bot', preview: `${'a'.repeat(200)}.`, lastAt: 7 }
  assert.equal(quoteOf(long).id, 'said::7')
  assert.ok(quoteOf(long).text.length <= 120)
  assert.match(quoteOf(long).text, /…$/)
})

test('a Chinese full stop ends the first sentence even with no space after it', () => {
  const tail = { kind: 'bot', preview: '已经修好了。下一步我会补上测试。', lastAt: 9, sessionId: 's1', seq: 42 }
  assert.deepEqual(quoteOf(tail), { id: 'said:s1:42', text: '已经修好了。' })
})

test('an English sentence end before a Chinese one still ends the sentence there', () => {
  const tail = { kind: 'bot', preview: 'The build is green. 下一步我会补上测试。', lastAt: 9, sessionId: 's1', seq: 42 }
  assert.deepEqual(quoteOf(tail), { id: 'said:s1:42', text: 'The build is green.' })
  assert.equal(quoteOf({ kind: 'bot', preview: 'Done. 好！', lastAt: 9 }).text, 'Done.')
})

test('a line after the newest answer still quotes that answer', () => {
  const tail = {
    kind: 'user', preview: 'Now draw the fourth.', lastAt: 9, sessionId: 's1', seq: 43,
    answer: { preview: 'The build is green. The docs follow.', text: 'The build is green. The docs follow.', seq: 42, lastAt: 8 },
  }
  assert.deepEqual(quoteOf(tail), { id: 'said:s1:42', text: 'The build is green.' })
})

test('a fenced code block as the first line gives no quote', () => {
  assert.equal(quoteOf({ kind: 'bot', preview: 'npm test', text: '```sh\nnpm test\n```', lastAt: 9 }), null)
})

test('a tilde fence as the first line gives no quote', () => {
  assert.equal(quoteOf({ kind: 'bot', preview: '/opt/example/run.sh', text: '~~~\n/opt/example/run.sh\n~~~', lastAt: 9 }), null)
})

test('an indented code block as the first line gives no quote', () => {
  // The row preview collapses the indentation; the answer's raw text still knows it.
  assert.equal(quoteOf({ kind: 'bot', preview: '/opt/example/run.sh npm test', text: '    /opt/example/run.sh\n    npm test', lastAt: 9 }), null)
})

test('a code block after the first line does not suppress the quote', () => {
  const tail = { kind: 'bot', preview: 'Here is the fix. ```sh npm test ```', text: 'Here is the fix.\n```sh\nnpm test\n```', lastAt: 9, sessionId: 's1', seq: 42 }
  assert.deepEqual(quoteOf(tail), { id: 'said:s1:42', text: 'Here is the fix.' })
  assert.equal(quoteOf({ kind: 'bot', preview: 'Here is the fix. ~~~sh npm test ~~~', text: 'Here is the fix.\n~~~sh\nnpm test\n~~~', lastAt: 9 }).text, 'Here is the fix.')
})

test('a quote is plain text: the Markdown around the sentence is gone', () => {
  const quote = text => quoteOf({ kind: 'bot', text, preview: text, lastAt: 9, sessionId: 's1', seq: 42 })?.text
  // Bold and italic markers.
  assert.equal(quote('**6 个 .md 文件**'), '6 个 .md 文件')
  assert.equal(quote('*已经修好了*。'), '已经修好了。')
  assert.equal(quote('_done_'), 'done')
  // Inline code keeps its text and loses the backticks.
  assert.equal(quote('跑一下 `npm test` 就好。'), '跑一下 npm test 就好。')
  // A link is its text; a reference link leaves nothing behind.
  assert.equal(quote('看 [文档](https://example.com/docs) 就好。'), '看 文档 就好。')
  assert.equal(quote('看 [文档][1] 就好。'), '看 文档 就好。')
  assert.equal(quote('看 [1] 就好。'), '看 1 就好。')
  // Headings, list markers and quote markers.
  assert.equal(quote('## 小结'), '小结')
  assert.equal(quote('- 第一步：改代码。'), '第一步：改代码。')
  assert.equal(quote('> 已经修好了。'), '已经修好了。')
  // A block of code is not a saying.
  assert.equal(quote('已经修好了。\n```sh\nnpm test\n```'), '已经修好了。')
})

test('a quote keeps the sentence and its punctuation', () => {
  const quote = text => quoteOf({ kind: 'bot', text, preview: text, lastAt: 9 })
  assert.equal(quote('已经修好了。下一步我会补上测试。').text, '已经修好了。')
  assert.equal(quote('The build is green. 下一步我会补上测试。').text, 'The build is green.')
  // A dot inside a word is not the end of the sentence.
  assert.equal(quote('改了 6 个 .md 文件。').text, '改了 6 个 .md 文件。')
  // An answer that is only markup says nothing.
  assert.equal(quote('**  **'), null)
})

test('a long quote is still clipped', () => {
  const quoted = quoteOf({ kind: 'bot', text: `**${'a'.repeat(200)}**.`, preview: 'x', lastAt: 9 })
  assert.ok(quoted.text.length <= 120)
  assert.match(quoted.text, /…$/)
})

test('an entry template names the role, the grade and the evidence the record holds', () => {
  const bot = { name: 'Painter', role: 'Paint' }
  assert.equal(entryOf({ name: 'Painter' }, { evidence: 0 }), '{name} has no evidence in the last {days} days yet.')
  assert.equal(entryOf({ name: 'Painter' }, { evidence: 3 }), '{name} holds grade {grade} on {count} evidence rows in the last {days} days.')
  assert.equal(entryOf(bot, { evidence: 0 }), '{name} works as {role}. No evidence in the last {days} days yet.')
  assert.equal(entryOf(bot, { evidence: 3 }), '{name} works as {role}. Grade {grade} on {count} evidence rows in the last {days} days.')
  assert.equal(entryOf({ name: 'Painter', role: '  ' }, { evidence: 3 }), '{name} holds grade {grade} on {count} evidence rows in the last {days} days.')
})

test('the client carries an avatar for every approved live persona', async () => {
  const { PERSONA_AVATARS } = await import('../src/client/persona-avatars.js')
  const manifest = JSON.parse(readFileSync(new URL('../assets/personas/manifest.json', import.meta.url), 'utf8'))
  const ids = manifest.personas.filter(persona => persona.kind === 'live' && persona.status === 'approved').map(persona => persona.id).sort()
  // The module is generated by dev/persona-assets.mjs; a manifest change without a
  // regeneration would leave a persona the client cannot draw.
  assert.deepEqual(Object.keys(PERSONA_AVATARS).sort(), ids)
  for (const id of ids) assert.match(PERSONA_AVATARS[id], /^data:image\/webp;base64,/)
})

test('every persona an engine declares is an approved live persona of the cast', () => {
  const manifest = JSON.parse(readFileSync(new URL('../assets/personas/manifest.json', import.meta.url), 'utf8'))
  const live = new Map(manifest.personas.filter(persona => persona.kind === 'live' && persona.status === 'approved').map(persona => [persona.id, persona]))
  const declared = Object.values(ENGINES).filter(engine => engine.persona !== undefined).map(engine => [engine.id, engine.persona])
  // The owner's decision names Claude Code and Codex (#79).
  assert.deepEqual(declared.filter(([id]) => ['claude-code', 'codex-cli'].includes(id)), [['claude-code', 'claude'], ['codex-cli', 'gpt']])
  for (const [id, persona] of declared) {
    assert.ok(live.has(persona), `${id} declares ${persona}, which is not an approved live persona`)
    assert.ok(!id.startsWith('acp-'), 'a custom agent declares no persona')
  }
  // An engine that declares none stays without one, and an override cannot add one.
  assert.equal(ENGINES['local-devin-cli'].persona, undefined)
  assert.equal(engineOf('local-claude-code', [], { 'local-claude-code': { persona: 'glm' } }).persona, 'claude')
  assert.equal(engineOf('local-devin-cli', [], { 'local-devin-cli': { persona: 'glm' } }).persona, undefined)
})
