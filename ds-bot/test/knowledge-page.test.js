import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))

const { outputFiles } = await build({
  stdin: {
    contents: "export { NotesView, KnowledgeView, layoutOf, dayOf, KIND_TEXT, SEARCH_DELAY, KNOWLEDGE_CSS } from './src/features/workbench/client/knowledge.js'\nexport { DICTIONARY } from './src/client/i18n.js'",
    resolveDir: PLUGIN,
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})

// The page's shape is read from the tree it returns, with hooks that only hold values.
const pageModule = { exports: {} }
const react = {
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value,
  useCallback: fn => fn,
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: Symbol('Fragment'),
  useEffect() {}, useLayoutEffect() {}, useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] }, useMemo: make => make(), useRef: value => ({ current: value }),
}
runInNewContext(outputFiles[0].text, {
  module: pageModule, exports: pageModule.exports,
  window: { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
  document: { body: {}, documentElement: { hasAttribute: () => false }, addEventListener() {}, removeEventListener() {}, querySelector: () => null },
  require: name => (name === 'react' ? react : name === 'react-dom' ? { createPortal: node => node } : {}),
})
const { NotesView, layoutOf, dayOf, KIND_TEXT, SEARCH_DELAY, KNOWLEDGE_CSS, DICTIONARY } = pageModule.exports

const walk = (node, match, out = []) => {
  if (Array.isArray(node)) { node.forEach(child => walk(child, match, out)); return out }
  if (!node || typeof node !== 'object') return out
  if (match(node)) out.push(node)
  walk(node.props?.children, match, out)
  return out
}
const classes = node => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)
const textOf = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.props?.children)
}

const AT = Date.parse('2026-12-07T08:00:00Z')
const notes = [
  { id: 'a1', title: 'DS Bot manual', summary: 'How DS Bot works.', sources: [{ kind: 'manual', ref: 'skills/ds-bot-manual/SKILL.md' }], updatedAt: AT },
  { id: 'b1', title: 'Dex and growth', summary: 'The dex is a DSH main panel.', sources: [{ kind: 'tech-doc', ref: 'knowledge/dex.md' }], updatedAt: AT },
  { id: 'a2', title: 'Memory and context', summary: 'Memory keeps useful facts.', sources: [{ kind: 'manual', ref: 'skills/ds-bot-manual/references/memory.md' }], updatedAt: AT },
]
const kinds = [{ kind: 'manual', count: 2 }, { kind: 'tech-doc', count: 1 }]
const props = (patch = {}) => ({ notes, kinds, total: 3, loaded: true, kind: 'all', onKind() {}, query: '', onQuery() {}, open: null, onOpen() {}, bodyOf: () => undefined, ...patch })

test('the rail is every note and then one button per kind, each with its count and its dot', () => {
  const picked = []
  const view = NotesView(props({ onKind: kind => picked.push(kind) }))
  const rail = walk(view, node => classes(node).includes('bt-notes-kinds'))[0]
  assert.equal(rail.props['aria-label'], 'Kinds of notes')
  const buttons = walk(rail, node => node.type === 'button')
  assert.deepEqual(buttons.map(textOf), ['All3', 'Bot manuals2', 'Technical docs1'])
  assert.deepEqual(buttons.map(button => button.props['aria-pressed']), [true, false, false])
  // The dots take the prototype rail's colours in turn; the first one stands for all and is not seen.
  const dots = buttons.map(button => walk(button, node => classes(node).includes('bt-notes-dot'))[0])
  assert.deepEqual(dots.map(dot => dot.props['data-kind']), ['all', 'manual', 'tech-doc'])
  assert.equal(dots[0].props.style, undefined)
  assert.equal(dots[1].props.style.background, 'var(--bt-accent)')
  assert.equal(dots[2].props.style.background, 'var(--bt-green)')
  buttons[2].props.onClick()
  assert.deepEqual(picked, ['tech-doc'])
})

test('a kind the page has no words for is named by its id, and a kind with no notes is still a button', () => {
  const view = NotesView(props({ kinds: [{ kind: 'manual', count: 2 }, { kind: 'reader-note', count: 0 }] }))
  const rail = walk(view, node => classes(node).includes('bt-notes-kinds'))[0]
  const buttons = walk(rail, node => node.type === 'button')
  assert.deepEqual(buttons.map(textOf), ['All3', 'Bot manuals2', 'reader-note0'])
  const dot = walk(buttons[2], node => classes(node).includes('bt-notes-dot'))[0]
  assert.equal(dot.props.style.background, 'var(--bt-green)')
  // A dot past the third kind falls back to the quiet ink.
  const more = NotesView(props({ kinds: [{ kind: 'manual', count: 2 }, { kind: 'tech-doc', count: 1 }, { kind: 'term', count: 1 }, { kind: 'doc', count: 1 }] }))
  const dots = walk(walk(more, node => classes(node).includes('bt-notes-kinds'))[0], node => node.type === 'button').map(button => walk(button, node => classes(node).includes('bt-notes-dot'))[0])
  assert.deepEqual(dots.map(dot => dot.props.style?.background), [undefined, 'var(--bt-accent)', 'var(--bt-green)', 'var(--bt-warn)', undefined])
})

test('the list is the search field and one row per note: a dot, the title, who and when', () => {
  const typed = []
  const opened = []
  const view = NotesView(props({ onQuery: value => typed.push(value), onOpen: id => opened.push(id) }))
  const search = walk(view, node => classes(node).includes('bt-notes-search'))[0]
  assert.equal(search.props.type, 'search')
  assert.equal(search.props.placeholder, 'Search the notes')
  assert.equal(search.props['aria-label'], 'Search the notes')
  search.props.onChange({ target: { value: 'dex' } })
  assert.deepEqual(typed, ['dex'])
  const rows = walk(view, node => classes(node).includes('bt-notes-row'))
  assert.deepEqual(rows.map(row => row.props['aria-expanded']), [false, false, false])
  assert.deepEqual(rows.map(textOf), ['DS Bot manualAnbot · 12/07', 'Dex and growthAnbot · 12/07', 'Memory and contextAnbot · 12/07'])
  assert.deepEqual(rows.map(row => walk(row, node => classes(node).includes('bt-notes-dot'))[0].props.style.background), ['var(--bt-accent)', 'var(--bt-green)', 'var(--bt-accent)'])
  assert.equal(walk(view, node => classes(node).includes('bt-notes-text')).length, 0)
  rows[1].props.onClick()
  assert.deepEqual(opened, ['b1'])
  // The notes are in the order the host gives them, most recently changed first.
  const reversed = NotesView(props({ notes: [...notes].reverse() }))
  assert.deepEqual(walk(reversed, node => node.type === 'b').map(textOf), ['Memory and context', 'Dex and growth', 'DS Bot manual'])
})

test('an open note shows its text under its row, read as Markdown', () => {
  const view = NotesView(props({ open: 'b1', bodyOf: id => (id === 'b1' ? 'The dex is a **panel**.' : undefined) }))
  const rows = walk(view, node => classes(node).includes('bt-notes-row'))
  assert.deepEqual(rows.map(row => row.props['aria-expanded']), [false, true, false])
  const text = walk(view, node => classes(node).includes('bt-notes-text'))
  assert.equal(text.length, 1)
  assert.equal(walk(text[0], node => node.props?.text === 'The dex is a **panel**.' && node.props.variant === 'compact').length, 1)
  // A note that could not be read says so instead of its text.
  const failed = NotesView(props({ open: 'b1', bodyOf: id => (id === 'b1' ? null : undefined) }))
  assert.equal(textOf(walk(failed, node => classes(node).includes('bt-notes-text'))[0]), 'This note could not be read.')
  // While the text is still being read nothing is shown under the row.
  const waiting = NotesView(props({ open: 'a1', bodyOf: () => undefined }))
  assert.equal(walk(waiting, node => classes(node).includes('bt-notes-text')).length, 0)
})

test('a note that opens with its own title draws the title once', () => {
  const note = { ...notes[1], title: 'Dex and growth' }
  const open = body => NotesView(props({ notes: [note], open: note.id, bodyOf: () => body }))
  const markdown = (text) => {
    const node = walk(open(text), node => node.props?.variant === 'compact' && typeof node.props.text === 'string')[0]
    return node.props.text
  }
  assert.equal(markdown('# Dex and growth\n\nThe dex is a **panel**.'), 'The dex is a **panel**.')
  // Another heading at the start stays, and the title further down is not the first line.
  assert.equal(markdown('## Another heading\n\n# Dex and growth\n\nText.'), '## Another heading\n\n# Dex and growth\n\nText.')
  // The heading is only dropped when it is this note's title.
  assert.equal(markdown('# Memory and context\n\nText.'), '# Memory and context\n\nText.')
})

test('the code in a note takes its colours from the page variables', () => {
  const { JSDOM } = createRequire(join(PLUGIN, 'dev/harness/package.json'))('jsdom')
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>')
  const style = dom.window.document.createElement('style')
  style.textContent = KNOWLEDGE_CSS
  dom.window.document.head.append(style)
  const rule = [...style.sheet.cssRules].find(rule => rule.selectorText === '.bt-notes-text')
  assert.ok(rule, 'the read panel has its own style rule')
  for (const name of ['--dsw-alias-markdown-code-block', '--dsw-alias-markdown-code-block-banner', '--dsw-alias-markdown-inline-code', '--dsw-alias-border-l1']) {
    assert.match(rule.style.getPropertyValue(name), /^var\(--bt-[a-z0-9-]+\)$/, `${name} comes from a --bt-* variable`)
  }
})

test('the empty states: nothing in the knowledge base yet, and no note that matches', () => {
  assert.equal(textOf(walk(NotesView(props({ notes: [], total: 0 })), node => classes(node).includes('bt-mod-note'))[0]), 'No notes yet.')
  assert.equal(textOf(walk(NotesView(props({ notes: [] })), node => classes(node).includes('bt-mod-note'))[0]), 'No note matches.')
  // Before the list has answered, and when it could not be read, nothing pretends to be empty.
  assert.equal(walk(NotesView(props({ notes: [], total: 0, loaded: false })), node => classes(node).includes('bt-mod-note')).length, 0)
  assert.equal(textOf(walk(NotesView(props({ notes: [], total: 0, failed: true })), node => classes(node).includes('bt-mod-note'))[0]), 'The knowledge base could not be read.')
  // With nothing in it, the rail is the one button.
  const bare = walk(NotesView(props({ notes: [], total: 0, kinds: [] })), node => classes(node).includes('bt-notes-kinds'))[0]
  assert.deepEqual(walk(bare, node => node.type === 'button').map(textOf), ['All0'])
})

test('the day of a note is the month and the day, with the year when it is not this one', () => {
  const format = (date, options) => date.toLocaleDateString('en-US', options)
  const now = new Date()
  assert.equal(dayOf(AT), format(new Date(AT), { month: '2-digit', day: '2-digit' }))
  assert.equal(dayOf(now.getTime()), format(now, { month: '2-digit', day: '2-digit' }))
  const old = new Date(now.getFullYear() - 2, 4, 3).getTime()
  assert.equal(dayOf(old), format(new Date(old), { year: 'numeric', month: '2-digit', day: '2-digit' }))
  assert.equal(dayOf(undefined), '')
  assert.equal(dayOf('not a time'), '')
})

test('every word of the page is in every string table', () => {
  const keys = ['Kinds of notes', 'All', 'Bot manuals', 'Technical docs', 'Search the notes', 'No note matches.', 'No notes yet.', '{n} notes', '1 note', 'Anbot', 'The knowledge base could not be read.', 'This note could not be read.', ...Object.values(KIND_TEXT)]
  const missing = []
  for (const locale of ['zh', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de']) {
    for (const key of keys) if (!Object.hasOwn(DICTIONARY[locale] ?? {}, key)) missing.push(`${locale}: ${key}`)
  }
  assert.deepEqual(missing, [])
})

test('the page reads the knowledge base, searches it, opens a note in place, and reports its own layout', async () => {
  const { JSDOM } = createRequire(join(PLUGIN, 'dev/harness/package.json'))('jsdom')
  const dom = new JSDOM('<!doctype html><body></body>')
  const globals = {
    window: dom.window, document: dom.window.document,
    Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
    requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: id => clearTimeout(id),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  }
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]))
  Object.assign(globalThis, globals)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  // React looks for the window when it loads, so it loads after the DOM is there: an
  // input's change event is not delivered otherwise.
  const React = createRequire(import.meta.url)('react')
  const ReactDOM = createRequire(import.meta.url)('react-dom')
  const { createRoot } = createRequire(import.meta.url)('react-dom/client')
  // The Markdown of DSH's interface is not in the test; a div with the words stands in.
  const primitives = { MarkdownText: ({ text }) => React.createElement('div', { className: 'md' }, text) }
  const liveModule = { exports: {} }
  const settle = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
  // What the person does is one step, in which React runs the effects; what follows
  // from it (a timer, an answer) is the next.
  const step = async (doIt, ms = 0) => {
    await React.act(async () => { doIt() })
    await React.act(async () => { await settle(ms) })
  }
  const input = (node, value) => {
    const set = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
    return step(() => {
      set.call(node, value)
      node.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    }, SEARCH_DELAY * 2)
  }
  const mount = (root, actions) => step(() => { root.render(React.createElement(liveModule.exports.KnowledgeView, { actions })) })
  try {
    // The page's timers and its error reports are this process's.
    runInNewContext(outputFiles[0].text, {
      module: liveModule, exports: liveModule.exports, ...globals, setTimeout, clearTimeout, console,
      require: name => (name === 'react' ? React : name === 'react-dom/client' ? { createRoot } : name === 'react-dom' ? ReactDOM : name === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : {}),
    })
    const searched = []
    const read = []
    const actions = {
      knowledgeList: async () => ({ notes, kinds }),
      knowledgeSearch: async body => { searched.push(body); return { notes: body.query === 'zzz' ? [] : [notes[1]] } },
      knowledgeRead: async (id) => {
        read.push(id)
        if (id === 'a2') throw new Error('gone')
        return { note: { ...notes.find(note => note.id === id), body: '# Heading\n\nRead **this** first.' } }
      },
      reportError() {},
    }
    const container = dom.window.document.createElement('div')
    dom.window.document.body.append(container)
    const root = createRoot(container)
    await mount(root, actions)

    // The list: the rail with its counts, one row per note, nothing open.
    const rows = () => [...container.querySelectorAll('.bt-notes-row')]
    assert.deepEqual([...container.querySelectorAll('.bt-notes-kinds button')].map(node => node.textContent), ['All3', 'Bot manuals2', 'Technical docs1'])
    assert.deepEqual(rows().map(node => node.textContent), ['DS Bot manualAnbot · 12/07', 'Dex and growthAnbot · 12/07', 'Memory and contextAnbot · 12/07'])
    assert.equal(container.querySelectorAll('.bt-notes-text').length, 0)
    assert.equal(container.querySelectorAll('.bt-mod-note').length, 0)

    // A kind narrows the list on the page itself.
    const railButton = at => container.querySelectorAll('.bt-notes-kinds button')[at]
    await step(() => { railButton(2).click() })
    assert.deepEqual(rows().map(node => node.querySelector('b').textContent), ['Dex and growth'])
    assert.equal(searched.length, 0)
    await step(() => { railButton(0).click() })
    assert.equal(rows().length, 3)

    // A search asks the host, in the kind that is chosen, and shows what it ranks first.
    const search = container.querySelector('.bt-notes-search')
    const lastSearch = () => JSON.parse(JSON.stringify(searched.at(-1)))
    await input(search, 'dex')
    assert.deepEqual(lastSearch(), { query: 'dex' })
    assert.deepEqual(rows().map(node => node.querySelector('b').textContent), ['Dex and growth'])
    await step(() => { railButton(1).click() }, SEARCH_DELAY * 2)
    assert.deepEqual(lastSearch(), { query: 'dex', kind: 'manual' })
    // Clearing the search brings the whole kind back.
    await input(search, '')
    assert.deepEqual(rows().map(node => node.querySelector('b').textContent), ['DS Bot manual', 'Memory and context'])
    await step(() => { railButton(0).click() })

    // A row opens in place: the host is asked for the note, and its text follows the row.
    await step(() => { rows()[0].click() })
    assert.equal(rows()[0].getAttribute('aria-expanded'), 'true')
    assert.deepEqual(read, ['a1'])
    assert.equal(container.querySelectorAll('.bt-notes-text').length, 1)
    assert.equal(container.querySelector('.bt-notes-text .md').textContent, '# Heading\n\nRead **this** first.')
    assert.equal(rows()[0].parentElement.querySelector('.bt-notes-text') !== null, true, 'the text is inside the note\'s own item')
    assert.equal(rows()[1].getAttribute('aria-expanded'), 'false')
    // Opening another note closes the first.
    await step(() => { rows()[1].click() })
    assert.equal(rows()[0].getAttribute('aria-expanded'), 'false')
    assert.equal(rows()[1].getAttribute('aria-expanded'), 'true')
    // Clicking it again closes it; a note read before is not asked for again.
    await step(() => { rows()[1].click() })
    assert.equal(container.querySelectorAll('.bt-notes-text').length, 0)
    await step(() => { rows()[1].click() })
    assert.equal(container.querySelectorAll('.bt-notes-text').length, 1)
    assert.deepEqual(read, ['a1', 'b1'])
    // A note the host cannot read says so.
    await step(() => { rows()[2].click() })
    assert.equal(container.querySelector('.bt-notes-text').textContent, 'This note could not be read.')
    // Closing and opening it again asks once more.
    await step(() => { rows()[2].click() })
    await step(() => { rows()[2].click() })
    assert.deepEqual(read, ['a1', 'b1', 'a2', 'a2'])

    // The page reports where its parts are and how big they are, after every change.
    const layout = JSON.parse(container.querySelector('.bt-notes').dataset.layout)
    assert.deepEqual(Object.keys(layout).sort(), ['firstRow', 'list', 'rail', 'rows', 'search', 'text'])
    assert.equal(layout.rows, 3)
    assert.equal(layout.text !== undefined, true)
    assert.deepEqual(JSON.parse(JSON.stringify(layoutOf(container.querySelector('.bt-notes')))), layout)
    await step(() => { rows()[2].click() })
    assert.equal(JSON.parse(container.querySelector('.bt-notes').dataset.layout).text, undefined)

    // No note matches a search, and an empty knowledge base says so.
    await input(search, 'zzz')
    assert.deepEqual([...container.querySelectorAll('.bt-mod-note')].map(node => node.textContent), ['No note matches.'])
    await React.act(async () => root.unmount())
    assert.equal(container.children.length, 0)

    const emptyActions = { knowledgeList: async () => ({ notes: [], kinds: [] }), knowledgeSearch: async () => ({ notes: [] }), reportError() {} }
    const emptyContainer = dom.window.document.createElement('div')
    dom.window.document.body.append(emptyContainer)
    const emptyRoot = createRoot(emptyContainer)
    await mount(emptyRoot, emptyActions)
    assert.equal(emptyContainer.querySelector('.bt-mod-note').textContent, 'No notes yet.')
    assert.deepEqual([...emptyContainer.querySelectorAll('.bt-notes-kinds button')].map(node => node.textContent), ['All0'])
    await React.act(async () => emptyRoot.unmount())

    // A list the host cannot answer says so; one that answers after the page is gone changes nothing.
    const failedActions = { knowledgeList: async () => { throw new Error('offline') }, reportError() {} }
    const failedContainer = dom.window.document.createElement('div')
    dom.window.document.body.append(failedContainer)
    const failedRoot = createRoot(failedContainer)
    await mount(failedRoot, failedActions)
    assert.equal(failedContainer.querySelector('.bt-mod-note').textContent, 'The knowledge base could not be read.')
    await React.act(async () => failedRoot.unmount())

    let answer
    const lateActions = { knowledgeList: () => new Promise(resolve => { answer = resolve }), reportError() {} }
    const lateContainer = dom.window.document.createElement('div')
    dom.window.document.body.append(lateContainer)
    const lateRoot = createRoot(lateContainer)
    await mount(lateRoot, lateActions)
    assert.equal(lateContainer.querySelectorAll('.bt-notes-row').length, 0)
    assert.equal(lateContainer.querySelectorAll('.bt-mod-note').length, 0)
    await React.act(async () => lateRoot.unmount())
    await step(() => { answer({ notes, kinds }) })
    assert.equal(lateContainer.children.length, 0)
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  }
})
