// The runtime page on the client: the day by default, one target's turns when asked, and
// the raw files only after one more click. These tests hold what the page promises: the raw
// layer is never resident, a switched-off answer is read no further than its flag, a layer
// that carries no failure breakdown still shows its rows, and a diagnostics file without a
// day is drawn like any other.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { insightsStorageProvider } from '../src/features/insights/host/storage-provider.js'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))

const { outputFiles } = await build({
  stdin: {
    contents: "export { InsightsPanel, durationOf, sizeOf } from './src/features/insights/client/insights-page.js'\nexport { setFeatures } from './src/client/features.js'\nexport { DICTIONARY } from './src/client/i18n.js'",
    resolveDir: PLUGIN,
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})

// The helpers are read from the tree the page returns, with hooks that only hold values.
const helpers = { exports: {} }
const react = {
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value,
  useCallback: fn => fn,
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  useEffect() {}, useLayoutEffect() {}, useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] }, useMemo: make => make(), useRef: value => ({ current: value }),
}
runInNewContext(outputFiles[0].text, {
  module: helpers, exports: helpers.exports,
  window: { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
  document: { body: {}, documentElement: { hasAttribute: () => false }, addEventListener() {}, removeEventListener() {}, querySelector: () => null },
  require: name => (name === 'react' ? react : name === 'react-dom' ? { createPortal: node => node } : {}),
})
const { durationOf, sizeOf, DICTIONARY } = helpers.exports

const LOCALES = ['zh', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de']

// What the page passes is built inside the bundle's own realm; read it back as plain data.
const plain = value => JSON.parse(JSON.stringify(value))

test('a duration and a size are written in the shortest unit that says them', () => {
  assert.equal(durationOf(undefined), '—')
  assert.equal(durationOf(-1), '—')
  assert.equal(durationOf(400), '<1s')
  assert.equal(durationOf(12_000), '12s')
  assert.equal(durationOf(90_000), '1m 30s')
  assert.equal(durationOf(3 * 3600_000 + 5 * 60_000), '3h 5m')
  assert.equal(sizeOf(undefined), '—')
  assert.equal(sizeOf(512), '512 B')
  assert.equal(sizeOf(1500), '1 KB')
  assert.equal(sizeOf(5 * 2 ** 20), '5 MB')
  assert.equal(sizeOf(1.5 * 2 ** 30), '1.5 GB')
  assert.equal(sizeOf(12 * 2 ** 30), '12 GB')
})

test('every literal the page translates, and every label it builds, is in every locale and not empty', () => {
  const dir = join(PLUGIN, 'src/features/insights/client')
  const missing = []
  const check = (key, where) => {
    for (const locale of LOCALES) {
      const value = DICTIONARY[locale]?.[key]
      if (typeof value !== 'string' || value === '') missing.push(`${locale}:${where}: ${key}`)
    }
  }
  for (const name of readdirSync(dir).filter(file => file.endsWith('.js'))) {
    const text = readFileSync(join(dir, name), 'utf8')
    for (const match of text.matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) {
      check(match[2].replace(/\\'/g, "'").replace(/\\"/g, '"'), name)
    }
  }
  // The labels the page builds from its own tables, and the words its storage row shows.
  const provider = insightsStorageProvider({ home: '/tmp/anbot-insights-home' })
  for (const key of [
    'Time', 'Outcome', 'Code', 'Took', 'Model', 'Tokens in / out', 'Context', 'Tools',
    'Turn records', 'Daily digests', 'Diagnostics',
    provider.name, provider.what, provider.noCleanBecause,
  ]) check(key, 'tables')
  assert.deepEqual(missing, [])
})

const ROSTER = { ready: true, mainBotId: 'a', bots: [{ id: 'a', name: 'Chief' }, { id: 'b', name: 'Helper' }] }
const DIGEST = {
  day: '2026-12-11',
  at: Date.parse('2026-12-11T10:00:00Z'),
  turns: 4,
  ok: 2,
  failed: 1,
  cancelled: 1,
  stuck: 1,
  corrections: { explicit: 1, resend: 0, abandon: 0 },
  slowest: { bot: 'b', sid: 'dm-b', ms: 90_000, out: 'failed' },
  contextTop: { bot: 'b', sid: 'dm-b', ctx: 50_000, out: 'failed' },
  failedByCode: [{ code: 'MAX_TOKENS', n: 1 }],
  diagnostics: { warn: 2, error: 1, total: 3 },
  quota: { known: false },
}
const ROWS = [
  { at: Date.parse('2026-12-11T09:59:30Z'), bot: 'b', sid: 'dm-b', ms: 90_000, out: 'failed', code: 'MAX_TOKENS', model: 'relay/m', tin: 1200, tout: 300, ctx: 50_000, tools: 5 },
  { at: Date.parse('2026-12-11T09:10:00Z'), bot: 'b', sid: 'dm-b', out: 'ok' },
]

function fakeActions(answers = {}) {
  const calls = []
  return {
    calls,
    insightSummary: async () => {
      calls.push(['summary'])
      if (typeof answers.summary === 'function') return answers.summary()
      return answers.summary ?? { enabled: true, digest: DIGEST }
    },
    insightExpand: async (body) => {
      calls.push(['expand', body])
      return answers.expand?.(body) ?? { enabled: true, ...body, level: 2, rows: ROWS, truncated: true, failedByCode: [{ code: 'MAX_TOKENS', n: 1 }] }
    },
    insightRaw: async (body) => {
      calls.push(['raw', body])
      if (answers.raw !== undefined) return answers.raw(body)
      if (body.kind === 'diagnostics') return { enabled: true, kind: 'diagnostics', files: [{ name: 'diagnostics.jsonl', path: '/home/user/logs/diagnostics.jsonl', bytes: 2048 }] }
      return {
        enabled: true,
        kind: body.kind,
        from: '2026-12-05',
        files: [{ day: '2026-12-11', name: `${body.kind}-2026-12-11.jsonl`, path: `/home/user/insights/${body.kind}-2026-12-11.jsonl`, bytes: 1500 }],
        truncated: true,
      }
    },
    selectPanel: id => calls.push(['panel', id]),
    openPlugins: () => calls.push(['plugins']),
  }
}

// One page in a document of its own, with the real React and answers the test chooses.
async function withPage(run, { answers, features, roster = ROSTER } = {}) {
  const React = createRequire(import.meta.url)('react')
  const ReactDOM = createRequire(import.meta.url)('react-dom')
  const { createRoot } = createRequire(import.meta.url)('react-dom/client')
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
  const page = { exports: {} }
  try {
    runInNewContext(outputFiles[0].text, {
      module: page, exports: page.exports, ...globals,
      require: name => (name === 'react' ? React : name === 'react-dom/client' ? { createRoot } : ReactDOM),
    })
    const { InsightsPanel: Panel, setFeatures } = page.exports
    if (features !== undefined) setFeatures(features)
    const actions = fakeActions(answers)
    const container = dom.window.document.createElement('div')
    dom.window.document.body.append(container)
    const root = createRoot(container)
    const flush = async () => { await Promise.resolve(); await Promise.resolve() }
    const click = async (node) => { await React.act(async () => { node.click(); await flush() }) }
    const button = (label, scope = container) => [...scope.querySelectorAll('button')].find(node => node.textContent === label)
    await React.act(async () => { root.render(React.createElement(Panel, { useRoster: pick => pick(roster), actions })); await flush() })
    await run({ React, container, root, actions, click, button })
    await React.act(async () => root.unmount())
    assert.equal(container.children.length, 0)
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  }
}

test('the day is the first layer, one target’s turns the second, and the raw files the third', async () => {
  await withPage(async ({ container, actions, click, button }) => {
    // The first layer: the day, with neither of the other two on the page.
    assert.equal(container.querySelector('h1').textContent, 'Runtime')
    assert.match(container.textContent, /Turns today/)
    assert.match(container.textContent, /Slowest turn/)
    assert.match(container.textContent, /Fullest context/)
    assert.match(container.textContent, /Failures by code/)
    assert.match(container.textContent, /Not collected on this computer/)
    assert.equal(container.querySelector('.bt-ins-expand'), null)
    assert.equal(container.querySelector('.bt-ins-raw'), null)
    assert.deepEqual(actions.calls, [['summary']])

    // The second layer: the slowest turn's Bot, asked for at the level that carries the breakdown.
    await click(button("Show this Bot's turns"))
    assert.deepEqual(plain(actions.calls.at(-1)), ['expand', { target: 'bot', id: 'b', level: 2 }])
    const panel = container.querySelector('.bt-ins-expand')
    assert.ok(panel)
    assert.match(panel.textContent, /Helper's turns today/)
    assert.deepEqual([...panel.querySelectorAll('th')].map(node => node.textContent), ['Time', 'Outcome', 'Code', 'Took', 'Model', 'Tokens in / out', 'Context', 'Tools'])
    assert.equal(panel.querySelectorAll('tbody tr').length, 2)
    assert.match(panel.textContent, /1m 30s/)
    assert.match(panel.textContent, /MAX_TOKENS/)
    assert.match(panel.textContent, /The newest 2 turns are shown/)
    assert.match(panel.textContent, /Counts and ids only; no message text is recorded./)
    // Still no raw layer: it takes one more click.
    assert.equal(container.querySelector('.bt-ins-raw'), null)

    // The third layer: where the records are, never what is in them.
    await click(button('Show where the raw records are', panel))
    assert.deepEqual(plain(actions.calls.at(-1)), ['raw', { kind: 'turns' }])
    const raw = container.querySelector('.bt-ins-raw')
    assert.ok(raw)
    assert.match(raw.textContent, /turns-2026-12-11.jsonl/)
    assert.match(raw.textContent, /1 KB/)
    // The answer echoes a day it was asked from; the page shows it and reads nothing else.
    assert.match(raw.textContent, /From 2026-12-05/)
    assert.match(raw.textContent, /Older files are left out./)

    // A diagnostics file carries no day, and is drawn without one.
    await click(button('Diagnostics', raw))
    assert.deepEqual(plain(actions.calls.at(-1)), ['raw', { kind: 'diagnostics' }])
    const diagnostics = container.querySelector('.bt-ins-raw')
    assert.match(diagnostics.textContent, /diagnostics.jsonl/)
    assert.match(diagnostics.textContent, /2 KB/)
    assert.doesNotMatch(diagnostics.textContent, /undefined/)

    // Closing the second layer takes the third with it.
    await click(button('Hide turns'))
    assert.equal(container.querySelector('.bt-ins-expand'), null)
    assert.equal(container.querySelector('.bt-ins-raw'), null)

    // The crumb leads back to the workbench, where the card is.
    await click(button('Workbench'))
    assert.deepEqual(actions.calls.at(-1), ['panel', 'workbench'])
  })
})

test('a conversation can be expanded as well as a Bot, and each card opens its own', async () => {
  await withPage(async ({ container, actions, click, button }) => {
    await click(button("Show this conversation's turns"))
    assert.deepEqual(plain(actions.calls.at(-1)), ['expand', { target: 'session', id: 'dm-b', level: 2 }])
    assert.match(container.querySelector('.bt-ins-expand').textContent, /Conversation dm-b: turns today/)
    // The Bots list opens the same second layer for a Bot of its own.
    const bots = [...container.querySelectorAll('.bt-ins-bot')].map(node => node.querySelector('.bt-ins-bot-name').textContent)
    assert.deepEqual(bots, ['Chief', 'Helper'])
    await click(button('Show turns'))
    assert.deepEqual(plain(actions.calls.at(-1)), ['expand', { target: 'bot', id: 'a', level: 2 }])
    assert.equal(container.querySelectorAll('.bt-ins-expand').length, 1)
    assert.match(container.querySelector('.bt-ins-expand').textContent, /Chief's turns today/)
  })
})

test('a Bot named by two cards opens one second layer, in the card that asked for it', async () => {
  await withPage(async ({ container, actions, click, button }) => {
    // The slowest turn and the fullest context are the same Bot in this day.
    const card = title => [...container.querySelectorAll('.bt-ins-card')].find(node => node.querySelector('h2')?.textContent === title)
    await click(button("Show this Bot's turns", card('Slowest turn')))
    assert.deepEqual(plain(actions.calls.at(-1)), ['expand', { target: 'bot', id: 'b', level: 2 }])
    assert.equal(container.querySelectorAll('.bt-ins-expand').length, 1)
    assert.ok(card('Slowest turn').querySelector('.bt-ins-expand'))
    assert.equal(card('Fullest context').querySelector('.bt-ins-expand'), null)
    // Asked for from the other card, the layer moves there instead of doubling.
    await click(button("Show this Bot's turns", card('Fullest context')))
    assert.equal(container.querySelectorAll('.bt-ins-expand').length, 1)
    assert.ok(card('Fullest context').querySelector('.bt-ins-expand'))
    assert.equal(card('Slowest turn').querySelector('.bt-ins-expand'), null)
  })
})

test('a second layer without the failure breakdown still shows its rows', async () => {
  await withPage(async ({ container, click, button }) => {
    await click(button('Show turns'))
    const panel = container.querySelector('.bt-ins-expand')
    assert.equal(panel.querySelectorAll('tbody tr').length, 2)
    assert.equal(panel.querySelector('.bt-ins-expand-codes'), null)
  }, { answers: { expand: body => ({ enabled: true, ...body, level: 2, rows: ROWS, truncated: false }) } })
})

test('switched off, the page says so and reads nothing past the flag', async () => {
  await withPage(async ({ container, actions, click, button }) => {
    assert.match(container.textContent, /Runtime insights is switched off/)
    assert.equal(button('Show turns'), undefined)
    assert.equal(container.querySelector('.bt-ins-grid'), null)
    assert.deepEqual(actions.calls, [['summary']])
    await click(button('Open plugin settings'))
    assert.deepEqual(actions.calls.at(-1), ['plugins'])
  }, { answers: { summary: { enabled: false } } })

  // The switch goes off while the page is open: the second layer's answer still carries a
  // target and an empty row list, and the page reads none of it.
  await withPage(async ({ container, click, button }) => {
    await click(button('Show turns'))
    assert.match(container.textContent, /Runtime insights is switched off/)
    assert.equal(container.querySelector('.bt-ins-expand'), null)
    assert.equal(container.querySelector('.bt-ins-table'), null)
  }, { answers: { expand: body => ({ enabled: false, target: body.target, rows: [] }) } })

  // The same for the raw layer, whose off answer carries an empty file list.
  await withPage(async ({ container, click, button }) => {
    await click(button('Show turns'))
    await click(button('Show where the raw records are'))
    assert.match(container.textContent, /Runtime insights is switched off/)
    assert.equal(container.querySelector('.bt-ins-raw'), null)
  }, { answers: { raw: () => ({ enabled: false, files: [] }) } })
})

test('a switch the client already knows is off never asks the host', async () => {
  await withPage(async ({ container, actions }) => {
    assert.match(container.textContent, /Runtime insights is switched off/)
    assert.deepEqual(actions.calls, [])
  }, { features: { 'anbot:insights': false } })
})

test('a read that fails says why, and the page stays', async () => {
  await withPage(async ({ container, click, button }) => {
    assert.match(container.textContent, /Could not read the summary: the host is away/)
    await click(button('Refresh'))
    assert.match(container.textContent, /Turns today/)
  }, { answers: { summary: (() => { let first = true; return () => { if (first) { first = false; throw new Error('the host is away') } return { enabled: true, digest: DIGEST } } })() } })
})
