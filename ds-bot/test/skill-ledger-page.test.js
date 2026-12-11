// The skill ledger page (skill-ledger.js): the two views, each skill's proficiency, a
// turn's detail and the empty states, read as the host's `skill-ledger-view` hands them
// to React; the page is registered for every Bot and opened by name (#84).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
const { SkillLedger, judgeOf, rowsShown, skillLedgerActions, turnStamp, installSkillLedgerPanels } = await import('../src/features/skills/client/skill-ledger.js')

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
    escape: node => act(async () => { node.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) }),
    flush: () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) }),
    rerender: element => act(async () => { root.render(element) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
  view.waitFor = async (predicate) => {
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

const NOW = Date.parse('2026-12-06T15:13:56Z')
const at = minutes => new Date(NOW - minutes * 60000).toISOString()
const row = (minutes, data) => ({
  at: at(minutes), botId: 'coder', sessionId: 's-coder', turn: 0, offered: ['g4a-writer', 'g4a-editor'], loaded: [],
  outcome: 'unjudged', needed: 'unknown', basis: null, ticketId: null, workRef: null, expectSkills: [], missed: [], notOffered: [], ...data,
})
const skill = (name, data) => ({ name, offered: 0, used: 0, expected: 0, missed: 0, notOffered: 0, samples: 0, successes: 0, lower: null, ...data })
const rows = [
  row(0, { turn: 17, outcome: 'pass', needed: 'yes', basis: 'rule', ticketId: 'w6', workRef: '#W6', expectSkills: ['g4a-writer'], loaded: ['g4a-writer'] }),
  row(4, { turn: 16, outcome: 'fail', needed: 'yes', basis: 'rule', ticketId: 'w5', workRef: '#W5', expectSkills: ['g4a-editor'], missed: ['g4a-editor'] }),
  row(5, { turn: 15, outcome: 'pass', needed: 'yes', basis: 'rule', ticketId: 'w4', workRef: '#W4', expectSkills: ['g4a-editor', 'g4a-writer'], loaded: ['g4a-editor', 'hyperframes'] }),
  row(9, { turn: 14, outcome: 'fail', needed: 'yes', basis: 'rule', ticketId: 'w3', workRef: '#W3', expectSkills: ['g4a-writer'], loaded: ['g4a-writer'] }),
  row(12, { turn: 13, loaded: ['hyperframes'] }),
  row(14, { turn: 12, offered: null }),
  row(16, { turn: 11, needed: 'yes', basis: 'rule', ticketId: 'w2', workRef: '#W2', expectSkills: ['g4a-missing'], missed: ['g4a-missing'], notOffered: ['g4a-missing'] }),
  row(20, { turn: 10, needed: 'yes', basis: 'rule', ticketId: 'w1', workRef: '#W1', expectSkills: ['g4a-writer'], missed: ['g4a-writer'] }),
  row(190, { turn: 1 }),
]
const missedRows = [
  rows[1], rows[6], rows[7],
  row(6000, { sessionId: 's-5', turn: 22, outcome: 'fail', needed: 'yes', basis: 'rule', expectSkills: ['g4a-writer'], missed: ['g4a-writer'] }),
]
const page = {
  botId: 'coder', turns: 214, missed: missedRows.length, needed: 6, since: '2026-11-18T09:12:04Z', min: 5,
  skills: [
    skill('g4a-writer', { offered: 97, used: 41, expected: 18, missed: 5, notOffered: 0, samples: 9, successes: 8, lower: 0.6842 }),
    skill('g4a-editor', { offered: 97, used: 22, expected: 14, missed: 2, notOffered: 0, samples: 3, successes: 3 }),
    skill('hyperframes', { offered: 34, used: 7 }),
    skill('g4a-missing', { expected: 2, missed: 2, notOffered: 2 }),
    ...['anbot-assets', 'anbot-code-review', 'anbot-coordination'].map(name => skill(name, { offered: 12 })),
  ],
  rows, missedRows,
}

const coder = { id: 'coder', name: 'Coder', role: 'Editor', sessionId: 'coder', instructions: '', createdAt: 1 }
const chief = { id: 'chief', name: 'Chief', role: '', sessionId: 'chief', instructions: '', createdAt: 2 }
const bots = [coder, chief]
const roster = { mainBotId: 'chief', mainBotIds: ['chief'], bots, byId: Object.fromEntries(bots.map(bot => [bot.id, bot])), prefs: {}, ready: true }
const hooks = {
  useRoster: selector => selector(roster),
  useSidebarPref: selector => selector('open'),
  useFrame: selector => selector({ viewport: 1280, sidebarWidth: 280 }),
  useUi: selector => selector({ leftDrawer: false }),
}
function actionsFor(overrides = {}) {
  const calls = []
  const actions = {
    skillLedgerView: () => Promise.resolve(page),
    openSkillLedger: (...args) => { calls.push(['open', ...args]) },
    skillLedgerBack: (...args) => { calls.push(['back', ...args]) },
    ...overrides,
  }
  return { actions, calls }
}
const ledger = (actions, botId = 'coder') => h(SkillLedger, { botId, actions, ...hooks })
const rowsOf = view => view.$$('.bt-sl-item')
const openOf = view => view.$('.bt-sl-item[data-open]')
const detailsOf = view => [...(openOf(view)?.querySelectorAll('.bt-sl-detail dd') ?? [])].map(textOf)
const labelsOf = view => [...(openOf(view)?.querySelectorAll('.bt-sl-detail dt') ?? [])].map(textOf)

test('the header names the Bot and counts its turns', async () => {
  const { actions } = actionsFor()
  const view = await mount(ledger(actions))
  assert.equal(textOf(view.$('.bt-sl-who h1')), 'Coder')
  assert.equal(textOf(view.$('.bt-sl-who p')), 'Skill ledger · 214 turns · 4 with a missed skill · since Nov 18')
  assert.equal(textOf(view.$('.bt-sl-seg')), 'All 214Missed 4')
  assert.equal(view.$('.bt-sl-seg button[data-view=all]').getAttribute('aria-pressed'), 'true')
  await view.unmount()
})

test('each skill shows its proficiency, or says why there is no number', async () => {
  const { actions } = actionsFor()
  const view = await mount(ledger(actions))
  const names = view.$$('.bt-sl-skill-name').map(textOf)
  assert.deepEqual(names, ['g4a-writer', 'g4a-editor', 'hyperframes', 'g4a-missing'])
  assert.deepEqual(view.$$('.bt-sl-skill-judge').map(textOf), ['68%', 'Not enough samples', 'Not judged yet', 'Not judged yet'])
  // A number is read as such; the other two are a lack, and look lighter.
  assert.deepEqual(view.$$('.bt-sl-skill-judge[data-few]').map(textOf), ['Not enough samples', 'Not judged yet', 'Not judged yet'])
  assert.equal(view.$$('.bt-sl-skill')[0].getAttribute('title'), 'At least 68% of 9 judged uses passed')
  assert.equal(view.$$('.bt-sl-skill')[1].getAttribute('title'), '3 of 5 judged uses so far')
  assert.equal(view.$$('.bt-sl-skill')[2].getAttribute('title'), 'No use of this skill has been judged')
  assert.deepEqual(view.$$('.bt-sl-skill-meta').map(textOf), [
    'Used 41 times · missed 5',
    'Used 22 times · missed 2 · 3 of 5 judged',
    'Used 7 times',
    'Used 0 times · missed 2 · never offered 2',
  ])
  assert.equal(textOf(view.$('.bt-sl-note')), 'Proficiency is the share of judged uses that passed, read at its lower bound. It takes 5 judged uses before a number shows.')
  await view.unmount()
})

test('under the minimum a skill has no number, whatever it passed', () => {
  assert.deepEqual(judgeOf({ samples: 4, successes: 4, lower: 0.99 }, 5), { percent: null, text: 'Not enough samples', title: '4 of 5 judged uses so far' })
  assert.deepEqual(judgeOf({ samples: 5, successes: 5, lower: 0.6487 }, 5), { percent: 65, text: '65%', title: 'At least 65% of 5 judged uses passed' })
  assert.deepEqual(judgeOf({ samples: 0, successes: 0, lower: null }, 5), { percent: null, text: 'Not judged yet', title: 'No use of this skill has been judged' })
})

test('skills that were offered but never loaded are counted and listed on request', async () => {
  const { actions } = actionsFor()
  const view = await mount(ledger(actions))
  assert.equal(view.$('.bt-sl-rest-tags'), null)
  assert.equal(textOf(view.$('.bt-sl-rest')), '3 more offered, never loaded')
  assert.equal(view.$('.bt-sl-rest').getAttribute('aria-expanded'), 'false')
  await view.click(view.$('.bt-sl-rest'))
  assert.equal(view.$('.bt-sl-rest').getAttribute('aria-expanded'), 'true')
  assert.deepEqual(view.$$('.bt-sl-rest-tags li').map(textOf), ['anbot-assets ×12', 'anbot-code-review ×12', 'anbot-coordination ×12'])
  await view.click(view.$('.bt-sl-rest'))
  assert.equal(view.$('.bt-sl-rest-tags'), null)
  await view.unmount()
})

test('the newest turns are listed with their skills, their outcome and their work', async () => {
  const { actions } = actionsFor()
  const view = await mount(ledger(actions))
  assert.equal(rowsOf(view).length, 9)
  const first = rowsOf(view)[0]
  assert.equal(first.querySelector('time').getAttribute('datetime'), at(0))
  assert.equal(first.querySelector('.bt-sl-dot').getAttribute('data-out'), 'pass')
  assert.equal(textOf(first.querySelector('.bt-sl-tags')), 'g4a-writer')
  assert.equal(textOf(first.querySelector('.bt-sl-out')), 'Passed #W6')
  // A turn of an earlier day shows the day, one of today the clock, as a message stamp does.
  assert.equal(rowsOf(view)[8].querySelector('time').getAttribute('datetime'), at(190))
  assert.equal(textOf(view.$('.bt-sl-foot')), 'Showing the latest 9 of 214 turns.')
  // Closed, the detail is present but inert: not read or tabbed into while hidden.
  assert.equal(view.$$('.bt-sl-item[data-open]').length, 0)
  assert.equal(view.$('.bt-sl-detail').hasAttribute('inert'), true)
  await view.unmount()
})

test('a stamp is the clock for today and the date for an earlier day', () => {
  const today = Date.parse('2026-12-06T15:13:56Z')
  assert.equal(turnStamp(today, NOW), new Date(today).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }))
  assert.equal(turnStamp(Date.parse('2026-11-18T09:12:04Z'), NOW), 'Nov 18')
})

test('a tag says what happened to its skill: expected and loaded, expected and missed, never offered, or loaded on its own', async () => {
  const { actions } = actionsFor()
  const view = await mount(ledger(actions))
  const tags = item => [...item.querySelectorAll('.bt-sl-row .bt-sl-tag')].map(tag => [textOf(tag), tag.getAttribute('data-state') ?? '', tag.getAttribute('title')])
  assert.deepEqual(tags(rowsOf(view)[0]), [['g4a-writer', '', 'Expected, and loaded']])
  assert.deepEqual(tags(rowsOf(view)[1]), [['g4a-editor', 'missed', 'Expected for the work, not loaded']])
  assert.deepEqual(tags(rowsOf(view)[2]), [['g4a-editor', '', 'Expected, and loaded'], ['g4a-writer', 'missed', 'Expected for the work, not loaded'], ['hyperframes', 'extra', 'Loaded']])
  assert.deepEqual(tags(rowsOf(view)[4]), [['hyperframes', 'extra', 'Loaded']])
  assert.deepEqual(tags(rowsOf(view)[5]), [])
  assert.equal(textOf(rowsOf(view)[5].querySelector('.bt-sl-tags')), 'No skill loaded')
  assert.deepEqual(tags(rowsOf(view)[6]), [['g4a-missing', 'absent', 'Expected, and not even offered to this Bot']])
  await view.unmount()
})

test('a row opens the detail of its turn, and closes again; Escape closes it too', async () => {
  const { actions } = actionsFor()
  const view = await mount(ledger(actions))
  const rowButton = view.$$('.bt-sl-row')[0]
  assert.equal(rowButton.getAttribute('aria-expanded'), 'false')
  assert.equal(rowsOf(view)[0].hasAttribute('data-open'), false)
  await view.click(rowButton)
  assert.equal(rowButton.getAttribute('aria-expanded'), 'true')
  assert.equal(rowsOf(view)[0].hasAttribute('data-open'), true)
  assert.equal(rowsOf(view)[0].querySelector('.bt-sl-detail time').getAttribute('datetime'), at(0))
  assert.deepEqual(labelsOf(view), ['Turn ended', 'Outcome', 'Needed', 'Loaded', 'Given'])
  assert.deepEqual(detailsOf(view).slice(1), [
    'Passed · The work was accepted on executed evidence.',
    'g4a-writer — named by the Bot that handed out this work',
    'g4a-writer',
    'g4a-writer g4a-editor',
  ])
  // Only one turn is open at a time.
  await view.click(view.$$('.bt-sl-row')[5])
  assert.equal(rowsOf(view).filter(item => item.hasAttribute('data-open')).length, 1)
  assert.deepEqual(detailsOf(view).slice(1), [
    'Not judged · Nothing has judged this turn.',
    'No skill was named for this turn.',
    'Nothing',
    'Catalog not read for this turn',
  ])
  await view.click(view.$$('.bt-sl-row')[5])
  assert.equal(view.$('.bt-sl-item[data-open]'), null)
  await view.click(view.$$('.bt-sl-row')[1])
  assert.notEqual(view.$('.bt-sl-item[data-open]'), null)
  // Escape arrives from the row that holds the focus, as it does after a click.
  await view.escape(view.$('.bt-sl-row[aria-expanded=true]'))
  assert.equal(view.$('.bt-sl-item[data-open]'), null)
  await view.unmount()
})

test('the missed view lists the missed turns on their own and splits them by what was not given', async () => {
  const { actions } = actionsFor()
  const view = await mount(ledger(actions))
  await view.click(view.$('.bt-sl-seg button[data-view=missed]'))
  assert.equal(view.$('.bt-sl-seg button[data-view=missed]').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(rowsOf(view).map(item => item.querySelector('.bt-sl-row').getAttribute('data-turn')), ['16', '11', '10', '22'])
  // A miss from an earlier Session is still here, though it is not among the newest turns.
  assert.equal(textOf(rowsOf(view)[3].querySelector('.bt-sl-out')), 'Failed')
  assert.deepEqual(view.$$('.bt-sl-kind').map(textOf), ['Never offered 1', 'Offered, not loaded 3'])
  // Every missed turn is listed, so nothing says the list is cut.
  assert.equal(view.$('.bt-sl-foot'), null)
  await view.click(view.$('.bt-sl-kind[data-kind=never]'))
  assert.equal(view.$('.bt-sl-kind[data-kind=never]').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(rowsOf(view).map(item => textOf(item.querySelector('.bt-sl-tags'))), ['g4a-missing'])
  await view.click(view.$('.bt-sl-kind[data-kind=never]'))
  assert.equal(rowsOf(view).length, 4)
  // Back to all: the kind is forgotten.
  await view.click(view.$('.bt-sl-seg button[data-view=all]'))
  assert.equal(view.$('.bt-sl-kind'), null)
  assert.equal(rowsOf(view).length, 9)
  await view.unmount()
})

test('a skill narrows the turns to the ones that expected or loaded it, until the filter is cleared', async () => {
  const { actions } = actionsFor()
  const view = await mount(ledger(actions))
  await view.click(view.$('.bt-sl-skill[data-skill="g4a-writer"]'))
  assert.equal(view.$('.bt-sl-skill[data-skill="g4a-writer"]').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(rowsOf(view).map(item => item.querySelector('.bt-sl-row').getAttribute('data-turn')), ['17', '15', '14', '10'])
  assert.deepEqual(view.$$('.bt-sl-kind'), [])
  assert.equal(textOf(view.$('.bt-sl-filter span')), 'g4a-writer')
  assert.equal(view.$('.bt-sl-foot'), null)
  // The same skill in the missed view leaves only the turns that missed it.
  await view.click(view.$('.bt-sl-seg button[data-view=missed]'))
  assert.deepEqual(rowsOf(view).map(item => item.querySelector('.bt-sl-row').getAttribute('data-turn')), ['10', '22'])
  assert.deepEqual(view.$$('.bt-sl-kind').map(textOf), ['Never offered 0', 'Offered, not loaded 2'])
  assert.equal(view.$('.bt-sl-kind[data-kind=never]').disabled, true)
  await view.click(view.$('.bt-sl-filter button'))
  assert.equal(view.$('.bt-sl-filter'), null)
  assert.equal(rowsOf(view).length, 4)
  await view.unmount()
})

test('rowsShown lists the missed turns apart, and a miss is only “never offered” when the catalog says so', () => {
  const missed = { view: 'missed', kind: null, skill: null }
  const unread = row(1, { turn: 1, expectSkills: ['a'], missed: ['a'], notOffered: [], offered: null })
  const absent = row(2, { turn: 2, expectSkills: ['a'], missed: ['a'], notOffered: ['a'], offered: [] })
  const loaded = row(3, { turn: 3, expectSkills: ['a'], loaded: ['a'] })
  const data = { rows: [loaded, absent, unread], missedRows: [absent, unread] }

  assert.deepEqual(rowsShown(data, { view: 'all', kind: null, skill: null }).shown, [loaded, absent, unread])
  const misses = rowsShown(data, missed)
  assert.deepEqual(misses.shown, [absent, unread])
  assert.deepEqual([misses.never.length, misses.offered.length, misses.unknown.length], [1, 0, 1])
  // A miss whose catalog was not read is not claimed as never offered.
  assert.deepEqual(rowsShown(data, { ...missed, kind: 'never' }).shown, [absent])
  assert.deepEqual(rowsShown(data, { ...missed, kind: 'unknown' }).shown, [unread])
  // In either view a skill finds the turns that expected it and those that loaded it.
  assert.deepEqual(rowsShown(data, { ...missed, skill: 'a' }).shown, [absent, unread])
  const other = row(4, { turn: 4, loaded: ['b'] })
  assert.deepEqual(rowsShown({ rows: [loaded, other], missedRows: [] }, { view: 'all', kind: null, skill: 'b' }).shown, [other])
})

test('nothing to show says why: a Bot with no turn, no missed turn, or a filter that matches nothing', async () => {
  const empty = { ...page, turns: 0, missed: 0, since: null, skills: [], rows: [], missedRows: [] }
  const none = await mount(ledger(actionsFor({ skillLedgerView: () => Promise.resolve(empty) }).actions))
  assert.equal(textOf(none.$('.bt-sl-state')), 'No turn recorded yet.A line is written each time this Bot finishes a turn.')
  assert.equal(none.$('.bt-sl-skill'), null)
  assert.equal(textOf(none.$('.bt-sl-who p')), 'Skill ledger')
  assert.equal(textOf(none.$('.bt-sl-seg')), 'All 0Missed 0')
  await none.unmount()

  const quiet = await mount(ledger(actionsFor({ skillLedgerView: () => Promise.resolve({ ...page, missed: 0, missedRows: [] }) }).actions))
  await quiet.click(quiet.$('.bt-sl-seg button[data-view=missed]'))
  assert.equal(textOf(quiet.$('.bt-sl-state')), 'No missed skill in these turns.Every skill a work named was loaded.')
  await quiet.unmount()

  const narrow = await mount(ledger(actionsFor().actions))
  await narrow.click(narrow.$('.bt-sl-seg button[data-view=missed]'))
  await narrow.click(narrow.$('.bt-sl-skill[data-skill="hyperframes"]'))
  assert.equal(textOf(narrow.$('.bt-sl-state')), 'No turn here matches.Clear the filter, or pick another skill.')
  await narrow.unmount()
})

// #009: a ledger whose turns were never judged for a skill must not show a missed
// count of zero as if nothing had been missed.
test('a ledger with no judged turn says so, instead of a missed count of zero', async () => {
  const unjudged = {
    ...page,
    turns: 57,
    missed: 0,
    needed: 0,
    rows: rows.map(item => ({ ...item, needed: 'unknown', expectSkills: [], missed: [] })),
    missedRows: [],
  }
  const view = await mount(ledger(actionsFor({ skillLedgerView: () => Promise.resolve(unjudged) }).actions))
  assert.equal(textOf(view.$('.bt-sl-seg')), 'All 57Not judged yet')
  await view.click(view.$('.bt-sl-seg button[data-view=missed]'))
  assert.equal(textOf(view.$('.bt-sl-state')), 'Not judged yetNo skill was named for this turn.')
  await view.unmount()
})

test('a miss whose catalog was not read is listed as not known, apart from the two kinds that are known', async () => {
  const unread = row(30, { turn: 9, needed: 'yes', basis: 'rule', expectSkills: ['g4a-writer'], missed: ['g4a-writer'], offered: null })
  const view = await mount(ledger(actionsFor({ skillLedgerView: () => Promise.resolve({ ...page, missed: 5, missedRows: [...missedRows, unread] }) }).actions))
  await view.click(view.$('.bt-sl-seg button[data-view=missed]'))
  assert.deepEqual(view.$$('.bt-sl-kind').map(textOf), ['Never offered 1', 'Offered, not loaded 3', 'Not known 1'])
  await view.click(view.$('.bt-sl-kind[data-kind=unknown]'))
  assert.deepEqual(rowsOf(view).map(item => item.querySelector('.bt-sl-row').getAttribute('data-turn')), ['9'])
  await view.click(view.$$('.bt-sl-row')[0])
  assert.equal(detailsOf(view).at(-1), 'Catalog not read for this turn')
  await view.unmount()
})

test('the header offers the other Bots, the back button returns, and another Bot starts from all its turns', async () => {
  const { actions, calls } = actionsFor()
  const view = await mount(ledger(actions))
  assert.deepEqual(view.$$('.bt-sl-pick option').map(option => [option.value, option.selected]), [['coder', true], ['chief', false]])
  await view.click(view.$('.bt-sl-seg button[data-view=missed]'))
  assert.equal(view.$('.bt-sl-back').getAttribute('aria-label'), 'Back to conversation')
  await view.click(view.$('.bt-sl-back'))
  assert.deepEqual(calls, [['back']])

  const pick = view.$('.bt-sl-pick select')
  pick.value = 'chief'
  await act(async () => { pick.dispatchEvent(new window.Event('change', { bubbles: true })) })
  assert.deepEqual(calls.at(-1), ['open', 'chief'])

  // The next Bot's page does not open in the view the last one was left in.
  roster.byId.chief = { ...chief }
  await view.rerender(ledger(actions, 'chief'))
  assert.equal(textOf(view.$('.bt-sl-who h1')), 'Chief')
  assert.equal(view.$('.bt-sl-seg button[data-view=all]').getAttribute('aria-pressed'), 'true')
  assert.equal(view.$('.bt-sl-kind'), null)
  await view.unmount()
})

test('a Bot that is not in the roster renders nothing, and a failed read says so', async () => {
  const failed = await mount(ledger(actionsFor({ skillLedgerView: () => Promise.reject(new Error('Ledger folder is not readable')) }).actions))
  assert.equal(textOf(failed.$('[role=alert]')), 'Ledger folder is not readable')
  assert.equal(rowsOf(failed).length, 0)
  await failed.unmount()

  const gone = await mount(ledger(actionsFor().actions, 'nobody'))
  assert.equal(gone.$('main'), null)
  await gone.unmount()
})

test('the page is read again when the roster moves on and keeps its rows meanwhile', async () => {
  let reads = 0
  let release
  const { actions } = actionsFor({
    skillLedgerView: () => {
      reads += 1
      return reads === 1 ? Promise.resolve(page) : new Promise((done) => { release = done })
    },
  })
  const view = await mount(ledger(actions))
  assert.equal(reads, 1)
  roster.revision = 2
  await view.rerender(ledger(actions))
  assert.equal(reads, 2)
  // Nothing blinked out while the second read was on its way.
  assert.equal(rowsOf(view).length, 9)
  release({ ...page, turns: 215, rows: [row(1, { turn: 18 }), ...rows] })
  await view.waitFor(() => rowsOf(view).length === 10)
  assert.equal(textOf(view.$('.bt-sl-who p')), 'Skill ledger · 215 turns · 4 with a missed skill · since Nov 18')
  roster.revision = 1
  await view.unmount()
})

test('leaving the page cancels the read it started', async () => {
  let signal
  const { actions } = actionsFor({ skillLedgerView: (_id, nextSignal) => { signal = nextSignal; return new Promise(() => {}) } })
  const view = await mount(ledger(actions))
  await view.unmount()
  assert.equal(signal.aborted, true)
})

test('every Bot gets a page of its own, Main Bots too, and a Bot that leaves takes its page with it', () => {
  const held = new Map()
  const withdrawn = []
  let next = 0
  const ctx = { slots: {
    inject: (_slot, register) => {
      const id = ++next
      held.set(id, register())
      return () => { withdrawn.push(held.get(id).options.key); held.delete(id) }
    },
    register: (options, Component) => ({ options, Component }),
  } }
  let listen = null
  const source = { getSnapshot: () => roster, subscribe: (fn) => { listen = fn; return () => {} } }
  const off = installSkillLedgerPanels({ ctx, roster: source, face: () => ({ actions: {} }) })
  const keys = () => [...held.values()].map(entry => entry.options.key)
  assert.deepEqual(keys(), ['skill-ledger:coder', 'skill-ledger:chief'])
  assert.equal([...held.values()][1].Component, SkillLedger)
  assert.deepEqual([...held.values()][0].options.inject(), { actions: {}, botId: 'coder' })
  assert.ok(off instanceof Function)

  // The roster moves on: a new Bot gets a page, one that left loses it.
  const nova = { id: 'nova', name: 'Nova', sessionId: 'nova', instructions: '', createdAt: 3 }
  source.getSnapshot = () => ({ ...roster, bots: [chief, nova], byId: { chief, nova } })
  listen()
  assert.deepEqual(keys(), ['skill-ledger:chief', 'skill-ledger:nova'])
  assert.deepEqual(withdrawn, ['skill-ledger:coder'])

  // The shell that owns the pages goes away: every page goes with it.
  const dispose = installSkillLedgerPanels({ ctx, roster: source, face: () => ({ actions: {} }) })
  dispose()
  assert.deepEqual(withdrawn.slice(1).sort(), ['skill-ledger:chief', 'skill-ledger:nova'])
  off()
})

test('the ledger opens by Bot once its page is registered, closes the settings over it, and goes back to the conversation', () => {
  const selected = []
  const closed = []
  const ctx = {
    layout: { selectPanel: id => selected.push(id) },
    slots: { entries: () => [{ options: { key: 'skill-ledger:coder' } }] },
  }
  const actions = { closeSettings: () => closed.push(true) }
  const ledgers = skillLedgerActions({ ctx, actions })
  ledgers.openSkillLedger('coder')
  assert.deepEqual(selected, ['skill-ledger:coder'])
  assert.deepEqual(closed, [true])
  // A Bot whose page is not registered yet is not selected: DSH would throw.
  ledgers.openSkillLedger('chief')
  assert.equal(selected.length, 1)
  ledgers.openSkillLedger('')
  ledgers.skillLedgerBack()
  assert.deepEqual(selected, ['skill-ledger:coder', null])
})

test('the client shell loads the ledger CSS and installs a page for every Bot', () => {
  const source = readFileSync(new URL('../src/client/index.js', import.meta.url), 'utf8')
  assert.match(source, /const SHELL_SHEETS = \[[\s\S]*?\bSKILL_LEDGER_CSS\b[\s\S]*?\n  \]/, 'the ledger sheet is not in the sheets both surfaces load')
  assert.match(source, /installSkillLedgerPanels\(\{ ctx, roster, face \}\)/, 'the ledger pages are not installed with the shell')
  assert.match(source, /skillLedgerActions\(\{ ctx, actions \}\)/, 'the page actions are not on the shared actions')
})
