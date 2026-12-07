import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = () => 0
globalThis.cancelAnimationFrame = () => {}

const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { BotCard } = await import('../src/client/bot-card.js')

async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  const view = {
    container,
    $: selector => container.querySelector(selector),
    $$: selector => [...container.querySelectorAll(selector)],
    click: node => act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }),
    type: async text => {
      const node = [...container.querySelectorAll('button')].find(button => textOf(button) === text)
      await view.click(node)
    },
    flush: () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) }),
    rerender: element => act(async () => { root.render(element) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
  view.waitFor = async predicate => {
    for (let pass = 0; pass < 40; pass += 1) {
      if (predicate()) return true
      await view.flush()
    }
    return predicate()
  }
  await view.flush()
  return view
}
const textOf = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()

const anbot = { id: 'anbot', name: 'Anbot', sessionId: 'anbot', instructions: '', createdAt: 1 }
const chef = { id: 'chef', name: 'Chef', role: 'Lead', sessionId: 'chef', instructions: '', createdAt: 2 }
const astro = { id: 'astro', name: 'Astro', role: 'Lead', sessionId: 'astro', instructions: '', createdAt: 3 }
const painter = { id: 'painter', name: 'Painter', role: 'Storyboard', sessionId: 'painter', instructions: '', createdAt: 4, managers: ['chef'] }
const steno = { id: 'steno', name: 'Steno', role: 'Record', sessionId: 'steno', instructions: '', createdAt: 5, managers: ['chef', 'astro'] }
const bots = [anbot, chef, astro, painter, steno]
const roster = {
  mainBotId: 'anbot', mainBotIds: ['anbot', 'chef', 'astro'], bots,
  byId: Object.fromEntries(bots.map(bot => [bot.id, bot])), prefs: {}, ready: true,
}
const hooks = {
  useRoster: selector => selector(roster),
  useSidebarPref: selector => selector('open'),
  useFrame: selector => selector({ viewport: 1280, sidebarWidth: 280 }),
  useUi: selector => selector({ leftDrawer: false }),
}
const cards = {
  painter: {
    tasks: [
      { key: 'g1:s1:t1', route: 'Book video', stage: 'Storyboard', task: 'Draw 12 frames', state: 'working' },
      { key: 'g1:s2:t2', route: 'Book video', stage: 'Script', task: 'Write three scripts', state: 'reported' },
    ],
    evidence: [
      { id: 'e1', at: Date.parse('2026-12-04T11:20:00'), summary: 'Third version drawn to twelve', role: 'passed' },
      { id: 'e2', at: Date.parse('2026-12-03T16:40:00'), summary: 'Check failed', role: 'failed' },
      { id: 'e3', at: Date.parse('2026-12-03T12:00:00'), summary: 'Done, took 3 s', role: 'said' },
      { id: 'e4', at: Date.parse('2026-12-03T09:00:00'), summary: 'Second version drawn', role: 'none' },
    ],
    skills: ['storyboard', 'imagen'],
    said: 'Third version drawn to twelve.',
    grade: { letter: 'B', start: 'F', cappedBy: null },
  },
  steno: {
    tasks: [],
    evidence: [],
    skills: [],
    said: null,
    grade: null,
  },
}
const cardsFor = botId => cards[botId] ?? { tasks: [], evidence: [], skills: [], said: null, grade: null }

function actionsFor(overrides = {}) {
  const flags = []
  const told = []
  const actions = {
    botCard: botId => Promise.resolve(cardsFor(botId)),
    setFlags: (id, patch) => { flags.push([id, patch]); return Promise.resolve({ id }) },
    tellAbout: (...args) => told.push(args),
    updateBot: () => Promise.resolve({}),
    duplicateBot: () => Promise.resolve({ id: 'copy' }),
    deleteBot: () => Promise.resolve({}),
    openSession: () => {},
    openMemory: () => {},
    openSettings: () => {},
    refreshModels: () => {},
    memoryView: () => Promise.resolve({ entries: [] }),
    schedules: () => Promise.resolve({ available: false }),
    ...overrides,
  }
  return { actions, flags, told }
}

test('the header names the role and its manager, and draws a real grade', async () => {
  const { actions } = actionsFor()
  const view = await mount(h(BotCard, { botId: 'painter', actions, ...hooks }))
  assert.equal(textOf(view.$('.bt-bc-who h1')), 'Painter')
  assert.equal(textOf(view.$('.bt-bc-who p')), 'Storyboard · managed by Chef')
  assert.equal(textOf(view.$('.bt-bc-grade')), 'B')
  assert.equal(view.$('.bt-bc-grade').getAttribute('data-g'), 'B')
  assert.equal(textOf(view.$('.bt-bc-tabs')), 'RecentSettings')
  assert.equal(view.$('.bt-bc-tabs button[aria-pressed=true]').textContent, 'Recent')
  await view.unmount()
})

test('more than one manager is written out in full, in the header and in the banner', async () => {
  const { actions } = actionsFor()
  const view = await mount(h(BotCard, { botId: 'steno', actions, ...hooks }))
  assert.equal(textOf(view.$('.bt-bc-who p')), 'Record · managed by Chef, Astro')
  assert.equal(textOf(view.$('.bt-bc-managed')), 'Managed by several leads: Chef, Astro')
  await view.unmount()
})

test('the recent tab shows the tasks, their statuses, the evidence and its verdicts', async () => {
  const { actions } = actionsFor()
  const view = await mount(h(BotCard, { botId: 'painter', actions, ...hooks }))
  assert.equal(textOf(view.$('.bt-bc-recent section:nth-of-type(1) h2')), 'What it is doing2')
  const tasks = view.$$('.bt-bc-tasks li')
  assert.equal(tasks.length, 2)
  assert.equal(textOf(tasks[0]), 'Book video › StoryboardDraw 12 framesWorking')
  assert.equal(textOf(tasks[1]), 'Book video › ScriptWrite three scriptsWaiting for review')
  assert.deepEqual(view.$$('.bt-bc-tasks .bt-dot').map(dot => dot.className.split(' ').at(-1)), ['now', 'wait'])
  assert.equal(textOf(view.$('.bt-bc-recent section:nth-of-type(2) h2')), 'Evidence log3')
  const rows = view.$$('.bt-bc-log li')
  // A check for a record the verification named, a cross for one sent back, the Bot's own
  // words are said and are not counted, and the rest carries no icon at all.
  assert.deepEqual(rows.map(row => row.getAttribute('data-role')), ['passed', 'failed', 'said', 'none'])
  assert.equal(rows[0].querySelectorAll('svg').length, 1)
  assert.equal(rows[1].querySelectorAll('svg').length, 1)
  assert.equal(rows[2].querySelectorAll('svg').length, 0)
  assert.equal(textOf(rows[2].querySelector('.bt-bc-said')), 'Said')
  assert.equal(rows[3].querySelectorAll('svg').length, 0)
  assert.deepEqual(view.$$('.bt-bc-skills span').map(textOf), ['storyboard', 'imagen'])
  assert.equal(textOf(view.$('.bt-bc-say p')), 'Third version drawn to twelve.')
  await view.unmount()
})

test('the evidence log shows eight records and lets the rest open and close', async () => {
  const many = Array.from({ length: 10 }, (_, index) => ({ id: `e${index}`, at: index, summary: `Line ${index}`, role: 'none' }))
  const { actions } = actionsFor({ botCard: () => Promise.resolve({ tasks: [], evidence: many, skills: [], said: null, grade: null }) })
  const view = await mount(h(BotCard, { botId: 'painter', actions, ...hooks }))
  assert.equal(view.$$('.bt-bc-log li').length, 8)
  assert.equal(textOf(view.$('.bt-bc-more')), 'See all 10')
  await view.click(view.$('.bt-bc-more'))
  assert.equal(view.$$('.bt-bc-log li').length, 10)
  assert.equal(textOf(view.$('.bt-bc-more')), 'Collapse')
  await view.click(view.$('.bt-bc-more'))
  assert.equal(view.$$('.bt-bc-log li').length, 8)
  await view.unmount()
})

test('only what the Bot itself said is no evidence: the count leaves it out', async () => {
  const words = [
    { id: 'w1', at: 2, summary: 'Done, took 3 s', role: 'said' },
    { id: 'w2', at: 1, summary: 'All good', role: 'said' },
  ]
  const { actions } = actionsFor({ botCard: () => Promise.resolve({ tasks: [], evidence: words, skills: [], said: null, grade: null }) })
  const view = await mount(h(BotCard, { botId: 'painter', actions, ...hooks }))
  assert.equal(textOf(view.$('.bt-bc-recent section:nth-of-type(2) h2')), 'Evidence log')
  assert.deepEqual(view.$$('.bt-bc-log .bt-bc-said').map(textOf), ['Said', 'Said'])
  assert.equal(view.$$('.bt-bc-log svg').length, 0)
  await view.unmount()
})

test('the card is read again when the roster moves on, and keeps what it had until the new read lands', async () => {
  let reads = 0
  let release
  const empty = { tasks: [], evidence: [], skills: [], said: null, grade: null }
  const { actions } = actionsFor({
    botCard: () => {
      reads += 1
      return reads === 1 ? Promise.resolve({ ...cards.painter, said: 'The first read.' }) : new Promise((done) => { release = done })
    },
  })
  const view = await mount(h(BotCard, { botId: 'painter', actions, ...hooks }))
  assert.equal(reads, 1)
  assert.equal(textOf(view.$('.bt-bc-say p')), 'The first read.')
  roster.revision = 2
  await view.rerender(h(BotCard, { botId: 'painter', actions, ...hooks }))
  assert.equal(reads, 2)
  // Nothing blinked out while the second read was on its way.
  assert.equal(textOf(view.$('.bt-bc-say p')), 'The first read.')
  release({ ...empty, said: 'A Goal moved on.' })
  await view.waitFor(() => textOf(view.$('.bt-bc-say p')) === 'A Goal moved on.')
  assert.equal(textOf(view.$('.bt-bc-say p')), 'A Goal moved on.')
  roster.revision = 1
  await view.unmount()
})

test('an archived card says so, restores, and offers no archive action', async () => {
  const old = { ...painter, archived: true }
  const team = { ...roster, byId: { ...roster.byId, painter: old }, bots: bots.map(bot => (bot.id === 'painter' ? old : bot)) }
  const { actions, flags } = actionsFor()
  const view = await mount(h(BotCard, { botId: 'painter', actions, ...hooks, useRoster: selector => selector(team) }))
  assert.equal(textOf(view.$('.bt-bc-archived')), 'Archived: it takes no new work, and everything it did stays. Restore')
  assert.equal([...view.$$('.bt-bc-act button')].some(button => textOf(button) === 'Archive'), false)
  await view.click(view.$('.bt-bc-archived button'))
  assert.deepEqual(flags, [['painter', { archived: false }]])
  await view.unmount()
})

test('archive asks once: the first click only asks, the second archives', async () => {
  const { actions, flags } = actionsFor()
  const view = await mount(h(BotCard, { botId: 'painter', actions, ...hooks }))
  await view.type('Archive')
  assert.equal(flags.length, 0)
  assert.equal(textOf(view.$('.bt-bc-ask')), 'Archive it?ArchiveNot this time')
  await view.type('Not this time')
  assert.equal(view.$('.bt-bc-ask') === null, true)
  await view.type('Archive')
  await view.type('Archive')
  assert.deepEqual(flags, [['painter', { archived: true }]])
  await view.unmount()
})

test('Tell opens the first manager with a line about the Bot, and no dex entry exists', async () => {
  const { actions, told } = actionsFor()
  const view = await mount(h(BotCard, { botId: 'painter', actions, ...hooks }))
  await view.type('Tell Chef')
  assert.deepEqual(told, [['chef', 'painter']])
  assert.equal([...view.$$('.bt-bc-act button')].some(button => textOf(button) === 'See it in the dex'), false)
  await view.unmount()
})

test('the settings tab is the existing Bot settings form', async () => {
  const { actions } = actionsFor()
  const view = await mount(h(BotCard, { botId: 'painter', actions, ...hooks }))
  await view.type('Settings')
  assert.equal(view.$('.bt-bc-tabs button[aria-pressed=true]').textContent, 'Settings')
  assert.ok(view.$('.bt-settings-form .bt-bs') !== null)
  assert.equal(textOf(view.$('.bt-bs-name')), 'Painter')
  await view.type('Recent')
  assert.ok(view.$('.bt-bs') === null)
  await view.unmount()
})

test('a task bound to a ticket shows the ticket’s six-state word and dot', async () => {
  const { actions } = actionsFor({
    botCard: () => Promise.resolve({
      ...cards.painter,
      tasks: [{ key: 'g1:s1:t1', route: 'Book video', stage: 'Storyboard', task: 'Draw 12 frames', state: 'working', report: { state: 'ready', at: 5, summary: 'Twelve frames are drawn.', evidenceIds: ['e1'] } }],
    }),
  })
  const view = await mount(h(BotCard, { botId: 'painter', actions, ...hooks }))
  const task = view.$('.bt-bc-tasks li')
  assert.equal(textOf(task.querySelector('.bt-bc-state')), 'Ready')
  assert.equal(task.querySelector('.bt-dot').className.split(' ').at(-1), 'done')
  assert.equal(task.querySelector('b').getAttribute('title'), 'Twelve frames are drawn.')
  await view.unmount()
})

test('a Bot with no tasks has the empty line the prototype gives it, and no invented grade', async () => {
  const { actions } = actionsFor()
  const view = await mount(h(BotCard, { botId: 'steno', actions, ...hooks }))
  assert.equal(textOf(view.$('.bt-bc-none')), 'No task yet. Its lead gives it a first small one.')
  assert.equal(view.$('.bt-bc-grade') === null, true)
  assert.equal(textOf(view.$('.bt-bc-recent section:nth-of-type(2) .bt-bc-none')), 'No evidence yet.')
  await view.unmount()
})

test('leaving the page cancels the card read it started', async () => {
  let signal
  let resolve
  const { actions } = actionsFor({
    botCard: (_id, nextSignal) => { signal = nextSignal; return new Promise(done => { resolve = done }) },
  })
  const view = await mount(h(BotCard, { botId: 'painter', actions, ...hooks }))
  await view.unmount()
  assert.equal(signal.aborted, true)
  resolve(cards.painter)
})
