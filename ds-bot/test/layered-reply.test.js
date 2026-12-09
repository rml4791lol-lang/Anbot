import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { LAYERED_CARDS } from '../dev/layered-cards.mjs'
import { dshUiMarkdown, dshUiRead, dshUiReadable } from '../src/shared/dsh-ui-text.js'
import { clientPath } from './source-path.mjs'

// #162: a dsh-ui fence in a Bot's reply. The chat's flow hands it to DS Bot's layer, which
// keeps the code block the renderer takes over and reads the card as text beside it,
// until the renderer has drawn it and wherever none is mounted.

const PLUGIN = fileURLToPath(new URL('..', import.meta.url))
const { outputFiles } = await build({
  stdin: { contents: "export { DshUiFence, PanelMarkdown, LAYERED_REPLY_CSS } from './src/features/reply-view/client/layered-reply.js'", resolveDir: PLUGIN },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
// Components run as plain functions with a minimal React; the host's Markdown is a stand-in
// that reports the text it was given.
const h = (type, props, ...children) => ({ type, props: { ...props, children: children.length === 1 ? children[0] : children } })
const react = {
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value,
  useCallback: fn => fn,
  createElement: h,
  useEffect: () => {}, useLayoutEffect: () => {},
  useMemo: make => make(), useRef: current => ({ current }), useId: () => 'fence-id',
  useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
}
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports,
  require: (name) => {
    if (name === 'react') return react
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return { MarkdownText: ({ text, variant }) => h('host-markdown', { text, variant }) }
    throw new Error(`no platform module ${name}`)
  },
})
const { DshUiFence, PanelMarkdown, LAYERED_REPLY_CSS } = module.exports

const json = JSON.stringify(LAYERED_CARDS.decision.spec, null, 2)
const STOCK = { type: 'host-code-block', props: { lang: 'dsh-ui' } }
const render = (code, streaming = false) => DshUiFence({ code, streaming, children: STOCK })

test('a dsh-ui fence keeps the code block the renderer takes over, and reads as text beside it', () => {
  const tree = render(json)
  assert.equal(tree.type, 'div')
  assert.equal(tree.props.className, 'bt-fence')
  const [kept, read] = tree.props.children
  assert.equal(kept.type, 'div')
  assert.equal(kept.props.className, 'bt-fence-stock')
  assert.equal(kept.props.children, STOCK)
  assert.equal(read.type, 'div')
  assert.equal(read.props.className, 'bt-fence-text')
  assert.equal(read.props.children.props.text, dshUiMarkdown(dshUiRead(json)))
  assert.equal(read.props.children.props.variant, 'compact')
})

test('while the card arrives only what closed so far is read', () => {
  const whole = JSON.stringify(LAYERED_CARDS.work.spec, null, 2)
  const [kept, read] = render(whole.slice(0, whole.indexOf('"value": "17 秒"')), true).props.children
  assert.equal(kept.props.children, STOCK)
  assert.equal(read.props.children.props.text, '看了 **4 处** · 改了 **2 个文件** · 测试 **71 全过**')
  // Nothing has closed yet: only the code block is there.
  const [only] = render('{"items": [{"type": "g', true).props.children
  assert.equal(only.props.children, STOCK)
  // A fence that settled broken reads as far as it does and keeps the rest as written.
  const [, broken] = render(whole.slice(0, whole.indexOf('"oldText": "const hit'))).props.children
  const settled = broken.props.children.props.text
  assert.ok(settled.startsWith('看了 **4 处** · 改了 **2 个文件** · 测试 **71 全过** · 用了 **17 秒**'), settled.slice(0, 80))
  assert.match(settled, /```\n"details": \[/)
})

// The stylesheet is what makes the two states: the code block is never shown as raw JSON,
// and the text steps aside once the renderer has drawn the card in its place.
test('the code block stays out of sight, and the text steps aside once the renderer has drawn the card', () => {
  const harness = process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness')
  const { JSDOM } = createRequire(join(harness, 'package.json'))('jsdom')
  const { window } = new JSDOM('<!doctype html><html><head></head><body></body></html>')
  const { document } = window
  const style = document.createElement('style')
  style.textContent = LAYERED_REPLY_CSS
  document.head.appendChild(style)
  const rules = [...style.sheet.cssRules]
  const selectors = rules.filter(rule => rule.style.display === 'none').map(rule => rule.selectorText)
  assert.deepEqual(selectors, [
    '.bt-fence-stock .md-code-block',
    '.bt-fence:has(.bt-fence-stock [data-genui-rendered]+.genui-dom-fence:not(:empty))>.bt-fence-text',
  ])
  const shown = node => window.getComputedStyle(node).display !== 'none'
  document.body.innerHTML = '<div class="bt-fence"><div class="bt-fence-stock"><div class="md-code-block" id="block"><pre>{}</pre></div></div><div class="bt-fence-text" id="text"></div></div>'
  const block = document.getElementById('block')
  const text = document.getElementById('text')
  assert.equal(shown(block), false, 'the raw JSON is never shown')
  assert.equal(shown(text), true)
  // The renderer takes the block over and mounts its card next to it.
  block.setAttribute('data-genui-rendered', '')
  block.style.display = 'none'
  assert.equal(shown(text), true, 'no card yet: the text stays')
  const card = document.createElement('div')
  card.className = 'genui-dom-fence'
  block.after(card)
  assert.equal(shown(text), true, 'an empty mount is no card')
  card.appendChild(document.createElement('section'))
  assert.equal(shown(text), false, 'the card is drawn: the text steps aside')
})

// A Bot bubble is as wide as what it says in it. With a card it takes the bubble's whole
// share of the column, as the prototype draws its cards.
test('a reply with a card takes the whole width of its bubble', () => {
  const harness = process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness')
  const { JSDOM } = createRequire(join(harness, 'package.json'))('jsdom')
  const { window } = new JSDOM('<!doctype html><html><head></head><body></body></html>')
  const { document } = window
  const style = document.createElement('style')
  style.textContent = LAYERED_REPLY_CSS
  document.head.appendChild(style)
  const rules = [...style.sheet.cssRules]
  assert.deepEqual(rules.filter(rule => rule.style.width === '100%').map(rule => rule.selectorText), [
    '.bt-msg:has(.bt-fence)',
    '.bt-msg:has(.bt-fence)>.bt-msg-line',
  ])
  const bubble = rules.find(rule => rule.selectorText === '.bt-msg:has(.bt-fence)>.bt-msg-line>.bt-bubble')
  assert.equal(`${bubble.style.flexGrow} ${bubble.style.flexShrink} ${bubble.style.flexBasis} ${bubble.style.minWidth}`, '1 1 auto 0px')
})

test('the chat flow hands its dsh-ui fences to the layer', () => {
  const source = readFileSync(new URL('../src/client/index.js', import.meta.url), 'utf8')
  assert.match(source, /ctx\.slots\.inject\('conversation\.chat\.markdown\.fence', \(\) => ctx\.slots\.register\(\{ name: 'conversation\.chat\.markdown\.fence', id: 'bot-fence-dsh-ui', key: 'dsh-ui' \}, DshUiFence\)\)/)
  assert.match(source, /installCompiledStyles\(LAYERED_REPLY_CSS, 'layered-reply'\)/)
})

// A surface outside the chat's flow has no renderer at all: it gives the host's Markdown the
// document with the card already read as text.
test('a document with a dsh-ui fence reads as the same document with the card as text', () => {
  const card = '```dsh-ui\n' + json + '\n```'
  assert.equal(dshUiReadable(`要你拍板一件事。\n\n${card}\n\n还有别的。`), `要你拍板一件事。\n\n${dshUiMarkdown(dshUiRead(json))}\n\n还有别的。`)
  // A fence that never closed is still arriving: what closed so far is read, the rest waits.
  assert.equal(dshUiReadable('```dsh-ui\n{"items": [{"type": "text", "content": "So far."}, {"type": "te', { streaming: true }), 'So far.')
  // Only a fence on a line of its own is a card: other languages and an indented fence stay.
  const indented = '- item\n  ```dsh-ui\n  {"type":"text","content":"x"}\n  ```'
  assert.equal(dshUiReadable(indented, { streaming: true }), indented)
  assert.equal(dshUiReadable('```js\nlet x\n```', { streaming: true }), '```js\nlet x\n```')
  // A card with nothing to read leaves nothing behind.
  assert.equal(dshUiReadable('a\n```dsh-ui\n\n```\nb', { streaming: true }), 'a\nb')
})

test('a settled panel keeps an unfinished fence as written; a streaming one leaves its tail out', () => {
  const text = `好了。\n\n\`\`\`dsh-ui\n{"type": "text", "content": "已读到。"}, {"type": "te`
  const settled = PanelMarkdown({ text, labels: 'labels', variant: 'compact' })
  assert.equal(settled.props.text, `好了。\n\n已读到。\n\n\`\`\`\n{"type": "te\n\`\`\``)
  const streaming = PanelMarkdown({ text, streaming: true, labels: 'labels', variant: 'compact' })
  assert.equal(streaming.props.text, '好了。\n\n已读到。')
})

test('a side answer and a task record read the card as text before the Markdown draws it', () => {
  const tree = PanelMarkdown({ text: `好了。\n\n\`\`\`dsh-ui\n${json}\n\`\`\``, labels: 'labels', variant: 'compact' })
  // What the host's Markdown is given.
  assert.equal(tree.type.name, 'MarkdownText')
  assert.equal(tree.props.text, `好了。\n\n${dshUiMarkdown(dshUiRead(json))}`)
  assert.equal(tree.props.labels, 'labels')
  assert.equal(tree.props.variant, 'compact')
  // The surfaces outside the chat's flow draw a Bot's text through it: the side question's
  // answer (btw.js, side-chat.js) and a background task's record (bot-tasks.js).
  for (const file of ['btw.js', 'side-chat.js', 'bot-tasks.js']) {
    const source = readFileSync(clientPath(file), 'utf8')
    assert.match(source, /h\(PanelMarkdown, \{ text: /, file)
    assert.equal(source.includes('h(MarkdownText, { text: '), false, file)
  }
})

// The earlier parts of a chat and a group's transcript draw user rows of their own: a
// card's action message reads as what the reader picked there too.
test('the user rows outside the live flow read a card action as what the reader picked', () => {
  const source = readFileSync(new URL('../src/client/cells.js', import.meta.url), 'utf8')
  assert.match(source, /useFold\(actionReading\(row\.text\) \?\? row\.text \?\? ''\)/)
  assert.match(source, /h\(MarkdownText, \{ text: actionReading\(reply\.text\) \?\? reply\.text, labels: mdLabels\(\), variant: 'compact' \}\)/)
})
