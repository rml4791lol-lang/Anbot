import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actionReading, dshUiIm, dshUiMarkdown, dshUiRead, isDshUi } from '../src/shared/dsh-ui-text.js'
import { LAYERED_CARDS } from '../dev/layered-cards.mjs'

// #162: the text twin of a dsh-ui card. Where no renderer draws the card (a build without
// it, IM) and while the card is still arriving, the fence reads as these lines.
const json = spec => JSON.stringify(spec, null, 2)
const text = (spec, options) => dshUiMarkdown(dshUiRead(typeof spec === 'string' ? spec : json(spec), options) ?? [])
const STATS = '看了 **4 处** · 改了 **2 个文件** · 测试 **71 全过** · 用了 **17 秒**'

test('a finished job reads as its stats, its table, then what happened along the way', () => {
  assert.equal(text(LAYERED_CARDS.work.spec), [
    STATS,
    '| 改了什么 | 增 | 删 |\n| --- | --- | --- |\n| probe-shortlists.mjs | +12 | -3 |\n| probe-shortlists.test.js | +4 | -9 |',
    "- **probe-shortlists.mjs**: `const hit = names.find((name) => name === want)` → `const hit = resolveThroughAgent(names, want)`\n- **probe-shortlists.test.js**: + `test('plugin-scoped skill names resolve', () => { … })`",
    '**第一次为什么挂了**',
    '带作用域的名字（`plugin:skill`）按字面匹配不上；走代理层解析就对了。',
    '**测试输出**',
    '```\n› node --test probe-shortlists.test.js\nℹ tests 71\nℹ pass 71\nℹ fail 0\n```',
  ].join('\n\n'))
})

test('numbers read as a chart table and a table whose rows carry their details', () => {
  assert.equal(text(LAYERED_CARDS.numbers.spec), [
    '| | 负责人 | 工程师 | 运营 |\n| --- | --- | --- | --- |\n| 周一 | 8 | 6 | 5 |\n| 周二 | 12 | 9 | 7 |\n| 周三 | 10 | 11 | 6 |\n| 周四 | 19 | 15 | 4 |\n| 周五 | 14 | 12 | 2 |\n| 周六 | 6 | 5 | 1 |\n| 周日 | 4 | 3 | 1 |',
    '| Bot | 完成轮数 | 比上周 |\n| --- | --- | --- |\n| 负责人 | 74 | +6% |\n| 工程师 | 61 | +2% |\n| 运营 | 26 | -9% |',
    '- **负责人**\n  - **最多的一天**: 周四 19 轮\n  - **主要在做**: 评审合并、修测试\n- **工程师**\n  - **最多的一天**: 周四 15 轮\n  - **主要在做**: 两个功能切片\n- **运营**\n  - **最多的一天**: 周二 7 轮\n  - **主要在做**: 素材整理，周四起停了',
  ].join('\n\n'))
})

test('a decision reads as its options, the recommended one marked, then what each costs', () => {
  assert.equal(text(LAYERED_CARDS.decision.spec), [
    '**Bot 技能怎么补**: 选一个，我照着做',
    '- ★ **A 先补缺的 3 个** — 半天，今晚就能用上\n- B 13 个都绑触发点 — 两天，更完整，但要重测一轮\n- C 先不补 — 缺技能的任务会继续失败',
    '**各自的代价**',
    '- **A**: 只补发布、对账、排期三个，其余靠通用技能顶着。\n- **B**: 每个技能都配触发条件，验收要重跑一遍。',
  ].join('\n\n'))
})

test('no card shows its fence marker or its JSON', () => {
  for (const card of Object.values(LAYERED_CARDS)) {
    assert.doesNotMatch(text(card.spec), /dsh-ui|"type"\s*:|\{"|"\s*,\s*"|\\u[\da-f]{4}/)
  }
})

// The mock's fence is the card as a Bot writes it, so the twin reads a real reply whole.
test('a reply\'s fence reads whole, marker and all', () => {
  const fence = '```dsh-ui\n' + json(LAYERED_CARDS.decision.spec) + '\n```'
  assert.equal(text(fence.replace(/^```dsh-ui\n/, '').replace(/\n```$/, '')), text(LAYERED_CARDS.decision.spec))
})

test('while the card arrives, only the components that closed so far are read', () => {
  const whole = json(LAYERED_CARDS.work.spec)
  const table = '| 改了什么 | 增 | 删 |\n| --- | --- | --- |\n| probe-shortlists.mjs | +12 | -3 |\n| probe-shortlists.test.js | +4 | -9 |'
  const changes = "- **probe-shortlists.mjs**: `const hit = names.find((name) => name === want)` → `const hit = resolveThroughAgent(names, want)`\n- **probe-shortlists.test.js**: + `test('plugin-scoped skill names resolve', () => { … })`"
  assert.equal(dshUiRead(whole.slice(0, whole.indexOf('"type": "grid"')), { streaming: true }), null)
  // Inside the grid: three of its four stats have closed.
  assert.equal(text(whole.slice(0, whole.indexOf('"value": "17 秒"')), { streaming: true }), '看了 **4 处** · 改了 **2 个文件** · 测试 **71 全过**')
  // Inside the table, before its details: what meets the eye is there, what a row opens on a click is not.
  assert.equal(text(whole.slice(0, whole.indexOf('"details": [')), { streaming: true }), [STATS, table].join('\n\n'))
  // Inside the accordion: its first item closed, its second has not.
  assert.equal(text(whole.slice(0, whole.indexOf('"title": "测试输出"')), { streaming: true }), [STATS, table, changes, '**第一次为什么挂了**', '带作用域的名字（`plugin:skill`）按字面匹配不上；走代理层解析就对了。'].join('\n\n'))
})

// A fence that does not parse reads as far as it does; what is left stays as it was
// written, once the reply settles, so nothing the Bot wrote is lost.
test('a fence that does not parse reads as far as it does, and keeps the rest as written', () => {
  const whole = json(LAYERED_CARDS.work.spec)
  // Cut inside the table's details: the table is there, what a row opens on a click is not.
  const cut = whole.slice(0, whole.indexOf('"oldText": "const hit'))
  const blocks = dshUiRead(cut)
  assert.equal(blocks.length, 3)
  assert.deepEqual(blocks[0], { lines: [STATS] })
  assert.deepEqual(blocks[1], { lines: ['| 改了什么 | 增 | 删 |', '| --- | --- | --- |', '| probe-shortlists.mjs | +12 | -3 |', '| probe-shortlists.test.js | +4 | -9 |'] })
  assert.match(blocks[2].code.join('\n'), /^"details": \[[\s\S]*"path": "probe-shortlists.mjs",$/)
  // Nothing of an unfinished tail is shown while it is still arriving.
  assert.equal(text(cut, { streaming: true }), [STATS, '| 改了什么 | 增 | 删 |\n| --- | --- | --- |\n| probe-shortlists.mjs | +12 | -3 |\n| probe-shortlists.test.js | +4 | -9 |'].join('\n\n'))
  // What is left of a cut that only orphaned a comma is nothing.
  assert.deepEqual(dshUiRead(whole.slice(0, whole.indexOf('"rows": ['))), [{ lines: [STATS] }])
  // Not JSON at all: the words as they are, and nothing for an empty fence.
  assert.deepEqual(dshUiRead('just some words'), [{ code: ['just some words'] }])
  assert.equal(dshUiRead(''), null)
  assert.equal(dshUiRead('   {\n "items": [\n  {\n   "type": "te', { streaming: true }), null)
})

test('a fence may hold one node or a list, and a title comes first', () => {
  assert.equal(text({ type: 'text', content: 'All set.' }), 'All set.')
  assert.equal(text([{ type: 'badge', label: 'beta' }, { type: 'text', content: 'Second.' }]), '- beta\n\nSecond.')
  assert.equal(text({ title: 'This week', items: [{ type: 'stat', label: 'Done', value: '12', delta: '+3' }] }), '**This week**\n\nDone **12** +3')
})

test('table cells keep their pipes and line breaks to one line', () => {
  assert.equal(text({ type: 'table', columns: ['a|b', 'c'], rows: [['x\ny', 'z | w']] }), '| a\\|b | c |\n| --- | --- |\n| x y | z \\| w |')
})

test('a chart of one series reads as label and value', () => {
  assert.equal(text({ type: 'chart', kind: 'bars', data: [{ label: 'Mon', value: 3 }, { label: 'Tue', value: null }] }), '| | |\n| --- | --- |\n| Mon | 3 |\n| Tue | |')
  // Series that do not share their labels get a row for each label any of them names.
  assert.equal(text({ type: 'chart', kind: 'line', series: [{ label: 'A', data: [{ label: 'Mon', value: 1 }] }, { label: 'B', data: [{ label: 'Tue', value: 2 }] }] }), '| | A | B |\n| --- | --- | --- |\n| Mon | 1 | |\n| Tue | | 2 |')
})

// A node outside the shapes above still reads as the text it carries.
test('a node of a kind the twin does not know reads as the text it carries', () => {
  assert.equal(text({ items: [{ type: 'martian', title: 'Orbit', note: '3 moons', action: 'ignore-me', icon: 'star' }] }), '- Orbit\n- 3 moons')
  assert.equal(text({ items: [{ type: 'martian', cols: 4 }] }), '')
})

test('the same lines for IM: markdown lines as text, verbatim lines as a code block', () => {
  assert.deepEqual(dshUiIm(dshUiRead(json(LAYERED_CARDS.decision.spec))), [
    { kind: 'text', lines: ['**Bot 技能怎么补**: 选一个，我照着做'] },
    { kind: 'text', lines: ['- ★ **A 先补缺的 3 个** — 半天，今晚就能用上', '- B 13 个都绑触发点 — 两天，更完整，但要重测一轮', '- C 先不补 — 缺技能的任务会继续失败'] },
    { kind: 'text', lines: ['**各自的代价**'] },
    { kind: 'text', lines: ['- **A**: 只补发布、对账、排期三个，其余靠通用技能顶着。', '- **B**: 每个技能都配触发条件，验收要重跑一遍。'] },
  ])
  const work = dshUiIm(dshUiRead(json(LAYERED_CARDS.work.spec)))
  assert.deepEqual(work.at(-1), { kind: 'code', lang: '', lines: ['› node --test probe-shortlists.test.js', 'ℹ tests 71', 'ℹ pass 71', 'ℹ fail 0'], open: true })
})

test('the fence language is recognized the way the renderer writes it', () => {
  for (const lang of ['dsh-ui', 'DSH-UI', 'dsh-ui>', ' dsh-ui` ']) assert.equal(isDshUi(lang), true, lang)
  for (const lang of ['js', 'dsh-ui-lite', '', 'json']) assert.equal(isDshUi(lang), false, lang)
})

// A card's button sends its action back to the Bot as a message the model reads. The
// renderer calls that protocol, not chrome: the user's row shows what the reader picked.
test("a card's action message reads as what the reader picked, else as the action's name", () => {
  const en = '[genui-action] decide. The user just triggered this action "decide" in the interface. Carry it out using the component data, then reply with an updated dsh-ui fence. Component data: '
  const zh = '[genui-action] decide。用户刚刚在界面中触发了动作 "decide"，请根据组件数据执行相应操作，并用 dsh-ui 输出更新后的界面。 组件数据: '
  const picked = '{"question":"选一个，我照着做","selected":["A 先补缺的 3 个"],"mode":"single"}'
  assert.equal(actionReading(en + picked), 'A 先补缺的 3 个')
  assert.equal(actionReading(zh + picked), 'A 先补缺的 3 个')
  assert.equal(actionReading(zh + '{"selected":["A","B"]}'), 'A · B')
  assert.equal(actionReading(en + '{"type":"button","label":"归档"}'), '归档')
  assert.equal(actionReading('[genui-action] search { "type": "input", "value": "分层卡" }'), '分层卡')
  // No data, data that says nothing the reader chose, or data that broke off.
  assert.equal(actionReading('[genui-action] refresh'), 'refresh')
  assert.equal(actionReading(en + '{"type":"checkbox","checked":true}'), 'decide')
  assert.equal(actionReading(zh + '{"selected":["A 先补'), 'decide')
  // Any other message is a message as written.
  assert.equal(actionReading('看 [genui-action] decide'), null)
  assert.equal(actionReading('你好'), null)
  assert.equal(actionReading(''), null)
})
