import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The dex page is drawn with the real React and a real DOM. The host's four endpoints
// are answered here with fixed records; those records live in this test only.
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.Node = dom.window.Node
globalThis.Event = dom.window.Event
globalThis.FocusEvent = dom.window.FocusEvent
globalThis.MutationObserver = dom.window.MutationObserver
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame
globalThis.IS_REACT_ACT_ENVIRONMENT = true
dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })

const dims = (samples, passed, lower) => [
  { key: 'completion', lower, upper: Math.min(1, lower + 0.3), samples, passed },
  { key: 'fit', lower: Math.max(0, lower - 0.05), upper: Math.min(1, lower + 0.25), samples, passed },
]
const card = (overrides) => ({
  no: 1, title: '', tier: 'pro', origin: 'builtin', role: 'Engineering', status: 'idle',
  tags: [{ kind: 'fixed', text: 'Engineering' }], avatar: { shape: 'engineer' },
  grade: { letter: 'E', start: 'F', cappedBy: null }, dims: dims(5, 4, 0.61),
  evidence: 5, windowDays: 180, form: null, shiny: false, offers: [], quote: '',
  ...overrides,
})
const ENTRIES = [
  card({
    no: 1, id: 'anbot', name: 'Anbot', tier: 'anbot', role: 'Coordination', status: 'working',
    tags: [{ kind: 'fixed', text: 'Flagship' }], avatar: { shape: 'anbot' },
    grade: { letter: 'A', start: 'A', cappedBy: null }, dims: dims(30, 30, 0.92), evidence: 30,
  }),
  card({
    no: 2, id: 'engineer', name: 'Engineer', role: 'Engineering', status: 'idle', evidence: 5,
  }),
  card({
    no: 3, id: 'chef', name: 'Chef', role: 'Content', tags: [{ kind: 'fixed', text: 'Content' }],
    grade: { letter: 'C', start: 'B', cappedBy: 'fit' }, dims: dims(12, 8, 0.62), evidence: 12,
  }),
  card({
    no: 4, id: 'painter', name: 'Painter', role: 'Content', tags: [{ kind: 'fixed', text: 'Content' }],
    avatar: { shape: 'painter' }, grade: { letter: 'F', start: 'F', cappedBy: null },
    dims: dims(0, 0, 0), evidence: 0,
  }),
]
const REMARKS = { anbot: '', engineer: 'Owns the build', chef: '', painter: '' }
const NEXT = {
  F: {
    letter: 'E',
    need: [
      { kind: 'samples', dim: 'completion', left: 3 },
      { kind: 'samples', dim: 'fit', left: 3 },
      { kind: 'days', left: 1 },
    ],
  },
  C: { letter: 'B', need: [{ kind: 'bound', dim: 'fit', lower: 0.62, line: 0.8 }] },
}
const EVIDENCE = {
  engineer: [
    {
      id: 'handoff:1', at: '2026-12-04T10:00:00.000Z', source: 'handoff', ref: { type: 'work', id: 'w1' },
      outcome: 'done', completion: true,
      fit: { rework: 0, corrections: 0, violations: 0, overBudget: null, overTime: false, ok: true },
      fitItems: [{ key: 'firstPass', ok: true }, { key: 'noCorrection', ok: true }],
      blind: false, difficulty: 2,
    },
    {
      id: 'goal:1', at: '2026-12-03T09:00:00.000Z', source: 'goal', ref: { type: 'stage', id: 's1' },
      outcome: 'failed', completion: false,
      fit: { rework: 2, corrections: 1, violations: 0, overBudget: true, overTime: false, ok: false },
      fitItems: [{ key: 'firstPass', ok: false, ref: 'task-1' }, { key: 'inScope', ok: true }],
      blind: false, difficulty: 1,
    },
    {
      id: 'run:1', at: '2026-12-02T08:00:00.000Z', source: 'run', ref: { type: 'run', id: 'r1' },
      outcome: 'done', completion: true,
      fit: { rework: 0, corrections: 0, violations: 0, overBudget: false, overTime: true, ok: true },
      fitItems: [{ key: 'inBudget', ok: true }], blind: true, difficulty: 3,
      predict: { info: 0.2, success: 0.9, by: 'assessor', at: '2026-12-01T00:00:00.000Z' },
    },
    ...Array.from({ length: 20 }, (_, index) => ({
      id: `goal:page:${index}`, at: '2026-11-30T08:00:00.000Z', source: 'goal', ref: { type: 'stage', id: `p${index}` },
      outcome: 'done', completion: true,
      fit: { rework: 0, corrections: 0, violations: 0, overBudget: null, overTime: null, ok: true },
      fitItems: [{ key: 'firstPass', ok: true }], blind: false, difficulty: 1,
    })),
  ],
  anbot: [],
  chef: [],
  painter: [],
}
// A test can replace the list the fake host serves.
let ACTIVE = null
// What dex-detail answers beyond the card, per Bot: lineage, loadout, quotes, offers.
let DETAILS = {}
const asked = []
let failRemark = ''

const detailOf = (id) => {
  const entry = ACTIVE.find(item => item.id === id)
  return { ...entry, remark: REMARKS[id] ?? '', lineage: [], loadout: [], quotes: [], next: NEXT[entry.grade.letter], ...DETAILS[id] }
}

globalThis.fetch = async (route, init) => {
  const { endpoint, payload } = JSON.parse(init.body)
  asked.push({ endpoint, payload })
  let value
  if (endpoint === 'dex-list') {
    const search = String(payload?.search ?? '').toLowerCase()
    value = ACTIVE.filter(entry => (payload?.grade === undefined || entry.grade.letter === payload?.grade)
      && (!payload?.evolvable || entry.offers.length > 0)
      && (!search || entry.name.toLowerCase().includes(search) || (REMARKS[entry.id] ?? '').toLowerCase().includes(search)))
  } else if (endpoint === 'dex-detail') {
    value = detailOf(payload?.id)
  } else if (endpoint === 'dex-evidence') {
    const all = EVIDENCE[payload?.id] ?? []
    const page = Number(payload?.page ?? 0)
    const size = Number(payload?.pageSize ?? 20)
    value = all.slice(page * size, (page + 1) * size)
  } else if (endpoint === 'dex-remark') {
    if (payload?.text === failRemark) return { ok: true, json: async () => ({ ok: false, error: { code: 'bot/error', message: 'no' } }) }
    REMARKS[payload.id] = payload.text
    value = null
  } else {
    value = null
  }
  return { ok: true, json: async () => ({ ok: true, value }) }
}

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { DexView, DEX_CSS } = await import('../src/features/growth/client/dex-view.js')

beforeEach(() => {
  asked.length = 0
  ACTIVE = ENTRIES
  DETAILS = {}
  REMARKS.engineer = 'Owns the build'
  failRemark = ''
})

async function settle(times = 6) {
  for (let index = 0; index < times; index += 1) {
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  }
}
async function mount(props = {}) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await React.act(async () => { root.render(React.createElement(DexView, props)) })
  await settle()
  return {
    container,
    $: selector => container.querySelector(selector),
    $$: selector => [...container.querySelectorAll(selector)],
    click: node => React.act(async () => { node.click() }),
    unmount: () => React.act(async () => { root.unmount(); container.remove() }),
  }
}
const textOf = node => node.textContent.replace(/\s+/g, ' ').trim()
const cardOf = (view, name) => view.$$('.bt-dex-card').find(node => node.querySelector('.bt-dex-name')?.textContent === name)
const chip = (view, text) => view.$$('.bt-dex-chip').find(node => textOf(node) === text)
const button = (view, text) => view.$$('button').find(node => textOf(node) === text)

test('the page pads its top for the frame chrome, and the leading edge only when needed', async () => {
  const base = DEX_CSS.match(/\.bt-dex\{[^}]*\}/)[0]
  assert.match(base, /var\(--dsh-frame-top-clearance,0px\)/)

  assert.doesNotMatch(base, /var\(--dsh-frame-leading-clearance,0px\)/)
  const leading = DEX_CSS.match(/\.bt-dex\[data-leading-clearance\]\{[^}]*\}/)
  assert.ok(leading, 'the leading clearance has its own rule')
  assert.match(leading[0], /var\(--dsh-frame-leading-clearance,0px\)/)
  const use = (pref) => select => select(pref)
  const frame = () => ({ viewport: 1280, sidebarWidth: 280 })
  const open = await mount({ useSidebarPref: use('open'), useFrame: frame })
  assert.equal(open.$('.bt-dex').hasAttribute('data-leading-clearance'), false)
  await open.unmount()
  for (const pref of ['rail', 'hidden']) {
    const view = await mount({ useSidebarPref: use(pref), useFrame: frame })
    assert.equal(view.$('.bt-dex').hasAttribute('data-leading-clearance'), true, pref)
    await view.unmount()
  }
})

test('at the desktop minimum width the head wraps instead of clipping its right edge', async () => {
  const start = DEX_CSS.indexOf('@container bt-dex (max-width:620px)')
  assert.ok(start >= 0, 'the narrow-width rule exists')
  const narrow = DEX_CSS.slice(start, DEX_CSS.indexOf('@media', start))
  assert.match(narrow, /\.bt-dex-head\{[^}]*flex-wrap:wrap/)
  assert.match(narrow, /\.bt-dex-search\{[^}]*order:5[^}]*flex:1 1 100%[^}]*min-width:0/)
  assert.match(narrow, /\.bt-dex-layouts\{[^}]*margin-left:auto/)
})

test('the page draws every Bot the list endpoint returns, without inventing missing fields', async () => {
  const view = await mount()
  assert.equal(view.$$('.bt-dex-card').length, 4)
  assert.deepEqual(view.$$('.bt-dex-name').map(node => node.textContent), ['Anbot', 'Engineer', 'Chef', 'Painter'])
  for (const name of ['Anbot', 'Engineer', 'Chef', 'Painter']) {
    const node = cardOf(view, name)
    assert.ok(node.querySelector('.bt-dex-stamp'), `${name} has its grade stamp`)
    assert.equal(node.querySelector('.bt-dex-sub'), null, 'a title with no source is not drawn')
    assert.equal(node.querySelector('.bt-dex-spark'), null, 'a shiny mark with no source is not drawn')
  }
  assert.equal(cardOf(view, 'Anbot').querySelector('.bt-dex-stamp').textContent, 'A')
  assert.equal(cardOf(view, 'Painter').querySelector('.bt-dex-stamp').textContent, 'F')
  assert.equal(view.$('.bt-dex-count').textContent, '4 Bots')
  await view.unmount()
})

test('a grade chip and the search box ask the list endpoint with that filter', async () => {
  const view = await mount()
  await view.click(chip(view, 'E'))
  await settle()
  assert.equal(asked.filter(item => item.endpoint === 'dex-list').at(-1).payload.grade, 'E')
  assert.equal(view.$$('.bt-dex-card').length, 1)
  assert.equal(view.$('.bt-dex-name').textContent, 'Engineer')
  await view.click(chip(view, 'E'))
  await settle()
  assert.equal('grade' in asked.filter(item => item.endpoint === 'dex-list').at(-1).payload, false)
  assert.equal(view.$$('.bt-dex-card').length, 4)
  const input = view.$('.bt-dex-search input')
  await React.act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set
    setValue.call(input, 'own')
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await settle()
  assert.equal(asked.filter(item => item.endpoint === 'dex-list').at(-1).payload.search, 'own')
  assert.equal(view.$('.bt-dex-name').textContent, 'Engineer', 'the search also reads remarks')
  await view.unmount()
})

test('choosing a card opens its detail and leaves no ring or frame on the card', async () => {
  const view = await mount()
  const engineer = cardOf(view, 'Engineer')
  await view.click(engineer)
  await settle()
  assert.equal(view.$('.bt-dex-id h3').textContent, 'Engineer')
  assert.equal(engineer.getAttribute('aria-pressed'), 'true')
  assert.equal(engineer.className, 'bt-dex-card', 'selection adds no class')
  assert.doesNotMatch(DEX_CSS, /\.bt-dex-card\[aria-pressed/, 'the chosen card has no outline or border rule')
  assert.doesNotMatch(DEX_CSS, /\.bt-dex-row\[aria-current/, 'the chosen roster row has no outline or border rule')
  assert.equal(view.$('.bt-dex-grade.lg b').textContent, 'E')
  assert.equal(view.$$('.bt-dex-dimbutton').length, 2)
  assert.equal(view.$$('.bt-dex-kv .bt-dex-tag').map(textOf).includes('Owns the build'), true)
  assert.equal(textOf(view.$('.bt-dex-sec[data-sec=form] .bt-dex-none')), 'Not yet', 'a form with no source says so')
  await view.unmount()
})

test('a zero-sample F says it has no samples and names the first stretch', async () => {
  const view = await mount()
  await view.click(cardOf(view, 'Painter'))
  await settle()
  assert.equal(textOf(view.$('.bt-dex-gradeblock > div > b')), 'No samples')
  assert.match(textOf(view.$('.bt-dex-gradeblock p')), /Zero samples is F/)
  assert.match(textOf(view.$('.bt-dex-next')), /To E:/)
  assert.match(textOf(view.$('.bt-dex-next')), /Completion: 3 more samples/)
  // The bar that samples alone cannot move: the page says how many days are still missing.
  assert.match(textOf(view.$('.bt-dex-next')), /1 more days/)
  await view.unmount()
})

test('a B with zero evidence is not told it is an F', async () => {
  ACTIVE = [card({
    no: 5, id: 'newcomer', name: 'Newcomer', role: 'Test', tags: [],
    grade: { letter: 'B', start: 'B', cappedBy: null }, dims: dims(0, 0, 0), evidence: 0,
  })]
  const view = await mount()
  await view.click(cardOf(view, 'Newcomer'))
  await settle()
  assert.equal(view.$('.bt-dex-grade.lg b').textContent, 'B')
  assert.doesNotMatch(textOf(view.$('.bt-dex-gradeblock p')), /Zero samples is F/)
  assert.match(textOf(view.$('.bt-dex-gradeblock p')), /Last 180 days/)
  await view.unmount()
})

test('a dimension with no applicable samples says nothing applied', async () => {
  ACTIVE = [card({
    no: 6, id: 'runner', name: 'Runner', role: 'Test', tags: [],
    grade: { letter: 'B', start: 'F', cappedBy: null }, evidence: 5,
    dims: [
      { key: 'completion', lower: 0.82, upper: 0.96, samples: 5, passed: 5 },
      { key: 'fit', lower: 0, upper: 1, samples: 0, passed: 0 },
    ],
  })]
  const view = await mount()
  await view.click(cardOf(view, 'Runner'))
  await settle()
  assert.equal(view.$('.bt-dex-grade.lg b').textContent, 'B')
  assert.equal(view.$$('.bt-dex-dimrow .bt-dex-none').map(textOf).includes('Nothing applied'), true)
  assert.equal(view.$('.bt-dex-dimrow:nth-child(2) .bt-dex-none').textContent, 'Nothing applied')
  await view.unmount()
})

test('a number opens evidence from the evidence endpoint, each record opens its facts, and pages add up', async () => {
  const view = await mount()
  await view.click(cardOf(view, 'Engineer'))
  await settle()
  await view.click(view.$$('.bt-dex-dimbutton')[0])
  await settle()
  assert.deepEqual(asked.filter(item => item.endpoint === 'dex-evidence').map(item => item.payload), [{ id: 'engineer', page: 0, pageSize: 20 }])
  assert.equal(view.$$('.bt-dex-evidence li').length, 20)
  await view.click(view.$('.bt-dex-evrow'))
  await settle()
  assert.match(textOf(view.$('.bt-dex-facts')), /Outcome/)
  assert.match(textOf(view.$('.bt-dex-facts')), /Done/)
  assert.match(textOf(view.$('.bt-dex-facts')), /Completion/)
  assert.match(textOf(view.$('.bt-dex-facts')), /Passed/)
  assert.match(textOf(view.$('.bt-dex-facts')), /First pass/)
  await view.click(button(view, 'Show more evidence'))
  await settle()
  assert.deepEqual(asked.filter(item => item.endpoint === 'dex-evidence').map(item => item.payload), [{ id: 'engineer', page: 0, pageSize: 20 }, { id: 'engineer', page: 1, pageSize: 20 }])
  assert.equal(view.$$('.bt-dex-evidence li').length, 23)
  assert.equal(textOf(view.$$('.bt-dex-evidence li')[2].querySelector('.bt-dex-evtext')), 'Workflow run')
  assert.equal(button(view, 'Show more evidence'), undefined, 'a short page ends the paging')
  await view.unmount()
})

test('the remark is the one field the page writes, through dex-remark', async () => {
  const view = await mount()
  await view.click(cardOf(view, 'Engineer'))
  await settle()
  const remark = view.$('.bt-dex-tag.remark.as-button')
  assert.equal(textOf(remark), 'Owns the build')
  await view.click(remark)
  const input = view.$('.bt-dex-input')
  assert.equal(input.value, 'Owns the build')
  await React.act(async () => {
    input.value = 'Keeps the build green'
    input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }))
  })
  await settle()
  assert.deepEqual(asked.filter(item => item.endpoint === 'dex-remark').at(-1).payload, { id: 'engineer', text: 'Keeps the build green' })
  assert.equal(textOf(view.$('.bt-dex-tag.remark.as-button')), 'Keeps the build green')
  await view.unmount()
})

test('a failed remark save rolls the old text back and says so', async () => {
  failRemark = 'Not saved'
  const view = await mount()
  await view.click(cardOf(view, 'Engineer'))
  await settle()
  await view.click(view.$('.bt-dex-tag.remark.as-button'))
  const input = view.$('.bt-dex-input')
  await React.act(async () => {
    input.value = 'Not saved'
    input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }))
  })
  await settle()
  assert.equal(textOf(view.$('.bt-dex-tag.remark.as-button')), 'Owns the build')
  assert.equal(textOf(view.$('.bt-dex-err')), 'Could not save the remark.')
  await view.unmount()
})

test('the roster layout lists the same Bots and sorts by the header', async () => {
  const view = await mount()
  await view.click(button(view, 'Roster'))
  await settle()
  assert.equal(view.$$('.bt-dex-row').length, 4)
  assert.deepEqual(view.$$('.bt-dex-row .bt-dex-who b').map(node => node.textContent), ['Anbot', 'Chef', 'Engineer', 'Painter'])
  const gradeSort = view.$$('.bt-dex-sort')[0]
  await view.click(gradeSort)
  await settle()
  assert.equal(gradeSort.getAttribute('aria-sort'), 'ascending')
  assert.deepEqual(view.$$('.bt-dex-row .bt-dex-who b').map(node => node.textContent), ['Painter', 'Engineer', 'Chef', 'Anbot'])
  await view.unmount()
})

// ---- The Bot detail column (dex-specimen.js) ----

// One professional Bot with every sourced field filled; `overrides` change its card,
// `details` what dex-detail adds.
const pro = (overrides = {}, details = {}) => {
  ACTIVE = [card({
    id: 'pro', no: 3, name: 'Builder', role: 'Building', tier: 'pro', origin: 'custom', status: 'idle',
    tags: [{ kind: 'fixed', text: 'industry' }, { kind: 'earned', text: 'First pass ×{count}', count: 4 }],
    form: { id: 'base:pro', kind: 'base', name: 'Builder' },
    grade: { letter: 'C', start: 'F', cappedBy: null }, dims: dims(8, 7, 0.72), evidence: 8,
    ...overrides,
  })]
  DETAILS = { pro: { lineage: [{ id: 'base:pro', kind: 'base', name: 'Builder', at: '2026-12-06T08:30:00.000Z' }], ...details } }
}
const sec = (view, name) => view.$(`.bt-dex-sec[data-sec=${name}]`)
const all = (view, name, selector) => [...(sec(view, name)?.querySelectorAll(selector) ?? [])]
const one = (view, name, selector) => sec(view, name)?.querySelector(selector) ?? null
const open = async (props) => {
  const view = await mount(props)
  await view.click(view.$('.bt-dex-card'))
  await settle()
  return view
}
const rosterHook = roster => select => select(roster)
const CREATED = Date.UTC(2026, 11, 6, 8, 30)

test('the identity carries the dex number, the role, where the Bot came from and its status', async () => {
  pro({ origin: 'native', status: 'working' })
  let view = await open()
  assert.equal(view.$('.bt-dex-id h3').textContent, 'Builder')
  assert.deepEqual(view.$$('.bt-dex-id .bt-dex-line').map(textOf), ['№003', 'Building · Pro Bot', 'Native agent · Working'])
  await view.unmount()
  // A title, when one has a source, leads the number; without an origin the status stands alone.
  pro({ origin: null, title: 'Night owl' })
  view = await open()
  assert.deepEqual(view.$$('.bt-dex-id .bt-dex-line').map(textOf), ['Night owl · №003', 'Building · Pro Bot', 'Idle'])
  await view.unmount()
})

test('a capped grade says which dimension caps it; an uncapped one says nothing', async () => {
  pro({ grade: { letter: 'D', start: 'F', cappedBy: 'fit' } })
  let view = await open()
  assert.equal(textOf(view.$('.bt-dex-cap')), 'Fit caps it at D')
  await view.unmount()
  pro({ grade: { letter: 'D', start: 'F', cappedBy: 'completion' } })
  view = await open()
  assert.equal(textOf(view.$('.bt-dex-cap')), 'Completion caps it at D')
  await view.unmount()
  pro()
  view = await open()
  assert.equal(view.$('.bt-dex-cap'), null)
  await view.unmount()
})

test('tags come in three rows: fixed, earned with its count filled in, and the remark', async () => {
  pro()
  let view = await open()
  let rows = view.$$('.bt-dex-sec[data-sec=tags] .bt-dex-kv')
  assert.deepEqual(rows.map(row => textOf(row.children[0])), ['Fixed', 'Earned', 'Remark'])
  // The host names a fixed tag by its category; the page shows the word for it.
  assert.deepEqual(rows.map(row => [...row.querySelectorAll('.bt-dex-tag')].map(textOf)), [['Industry type'], ['First pass ×4'], ['Add a remark']])
  assert.equal(rows[1].querySelector('.bt-dex-tag.earned') !== null, true, 'an earned tag is marked as earned')
  await view.unmount()
  for (const [text, shown] of [['research', 'Research'], ['thinking', 'Thinking type'], ['Engineering', 'Engineering']]) {
    pro({ tags: [{ kind: 'fixed', text }] })
    view = await open()
    assert.deepEqual([...sec(view, 'tags').querySelectorAll('.bt-dex-tag')].map(textOf), [shown, 'None yet', 'Add a remark'])
    await view.unmount()
  }
  pro({ tags: [] })
  view = await open()
  rows = view.$$('.bt-dex-sec[data-sec=tags] .bt-dex-kv')
  assert.deepEqual(rows.map(row => [...row.querySelectorAll('.bt-dex-tag')].map(textOf)), [['None yet'], ['None yet'], ['Add a remark']])
  await view.unmount()
})

test('the loadout lists what the Bot carries, or says none yet', async () => {
  pro({}, { loadout: ['painting', 'pack-a', 'cap-x'] })
  let view = await open()
  assert.deepEqual([...sec(view, 'loadout').querySelectorAll('.bt-dex-tag')].map(textOf), ['painting', 'pack-a', 'cap-x'])
  await view.unmount()
  pro({}, { loadout: [] })
  view = await open()
  assert.deepEqual([...sec(view, 'loadout').querySelectorAll('.bt-dex-tag')].map(textOf), ['None yet'])
  await view.unmount()
})

test('the form block names the current form and says no figure exists yet', async () => {
  pro()
  let view = await open()
  assert.equal(textOf(one(view, 'form', '.bt-dex-formname')), 'Builder')
  assert.equal(textOf(one(view, 'form', '.bt-dex-formkind')), 'Base')
  assert.deepEqual(all(view, 'form', '.bt-dex-kv').map(row => [textOf(row.children[0]), textOf(row.children[1])]), [['Figure', 'Not yet']])
  await view.unmount()
  // A figure manifest, once the host has one, replaces the "not yet" row.
  pro({ figure: { frames: 'personas/claude', sizes: [48, 160] } })
  view = await open()
  assert.equal(one(view, 'form', '.bt-dex-kv'), null)
  await view.unmount()
  // A host that cannot say the form yet gets the old line.
  pro({ form: null })
  view = await open()
  assert.equal(textOf(one(view, 'form', '.bt-dex-none')), 'Not yet')
  assert.equal(one(view, 'form', '.bt-dex-formname'), null)
  await view.unmount()
})

test('the lineage block says who built the Bot, that it has not evolved, and what it built', async () => {
  const roster = {
    bots: [
      { id: 'anbot', name: 'Anbot' },
      { id: 'pro', name: 'Builder', createdBy: 'anbot', createdAt: CREATED },
      { id: 'kid', name: 'Kid', createdBy: 'pro' },
    ],
  }
  roster.byId = Object.fromEntries(roster.bots.map(bot => [bot.id, bot]))
  pro()
  let view = await open({ useRoster: rosterHook(roster) })
  assert.equal(textOf(one(view, 'lineage', '.bt-dex-builtby')), 'Built by Anbot')
  assert.ok(one(view, 'lineage', 'time'), 'the creation date sits beside the builder')
  assert.equal(textOf(one(view, 'lineage', '.bt-dex-none')), 'First form, not evolved yet')
  assert.equal(textOf(one(view, 'lineage', '.bt-dex-built')), 'Built Kid')
  await view.unmount()
  // Without the roster nothing is claimed about who built it or what it built.
  view = await open()
  assert.equal(one(view, 'lineage', '.bt-dex-builtby'), null)
  assert.equal(one(view, 'lineage', '.bt-dex-built'), null)
  assert.equal(textOf(one(view, 'lineage', '.bt-dex-none')), 'First form, not evolved yet')
  await view.unmount()
})

test('the builder line names the user, the external API, or a Bot that is gone', async () => {
  const withCreator = async (createdBy) => {
    const roster = { bots: [{ id: 'pro', name: 'Builder', createdBy, createdAt: CREATED }], byId: {} }
    roster.byId.pro = roster.bots[0]
    pro()
    const view = await open({ useRoster: rosterHook(roster) })
    const line = textOf(one(view, 'lineage', '.bt-dex-builtby'))
    await view.unmount()
    return line
  }
  assert.equal(await withCreator(null), 'Built by you')
  assert.equal(await withCreator(undefined), 'Built by you')
  assert.equal(await withCreator('api:external'), 'By the external API')
  assert.equal(await withCreator('vanished'), 'Built by a Bot that is gone')
})

test('the family line follows the prototype: a flagship, an industry lead and a native agent have no evolution line', async () => {
  const lineOf = async (overrides) => {
    pro(overrides)
    const view = await open()
    const line = one(view, 'lineage', '.bt-dex-none')
    const text = line === null ? null : textOf(line)
    await view.unmount()
    return text
  }
  assert.equal(await lineOf({ tier: 'anbot' }), 'The top of the family. It evolves from no one.')
  assert.equal(await lineOf({ tier: 'main' }), 'An industry lead has no evolution line.')
  assert.equal(await lineOf({ origin: 'native' }), 'A native agent has no evolution line.')
  assert.equal(await lineOf({}), 'First form, not evolved yet')
})

test('an evolved Bot shows its form line as steps instead of the first-form note', async () => {
  pro({ form: { id: 'form:2', kind: 'enhanced', name: 'Builder' } }, {
    lineage: [
      { id: 'base:pro', kind: 'base', name: 'Builder', at: '2026-12-01T08:00:00.000Z' },
      { id: 'form:2', kind: 'enhanced', name: 'Builder', parent: 'base:pro', at: '2026-12-04T08:00:00.000Z' },
    ],
  })
  const view = await open()
  const steps = all(view, 'lineage', '.bt-dex-step')
  assert.deepEqual(steps.map(step => [textOf(step.querySelector('b')), textOf(step.querySelector('span'))]), [['Builder', 'Base'], ['Builder', 'Reinforced']])
  assert.equal(all(view, 'lineage', '.bt-dex-steparrow').length, 1, 'one arrow joins two forms')
  assert.equal(one(view, 'lineage', '.bt-dex-none'), null)
  await view.unmount()
})

test('the quotes block lists quotes by occasion and marks the ones awaiting approval, or says there are none', async () => {
  pro({}, { quotes: [
    { id: 'q1', event: 'greet', text: 'Ready when you are.', by: 'library', state: 'approved' },
    { id: 'q2', event: 'complete', text: 'Shipped.', by: 'bot', state: 'pending', formId: 'base:pro' },
    { id: 'q3', event: 'greet', text: 'Hello.', by: 'owner', state: 'approved' },
  ] })
  let view = await open()
  assert.deepEqual(all(view, 'quotes', '.bt-dex-quotegroup').map(group => textOf(group.querySelector('.bt-dex-quoteevent'))), ['Greet', 'Complete'])
  assert.deepEqual(all(view, 'quotes', '.bt-dex-quote').map(quote => [textOf(quote.querySelector('p')), textOf(quote.querySelector('.bt-dex-quoteby')), quote.hasAttribute('data-pending')]), [
    ['Ready when you are.', 'Built-in library', false],
    ['Hello.', 'Added by you', false],
    ['Shipped.', 'Written by the Bot · Awaiting your approval', true],
  ])
  await view.unmount()
  pro()
  view = await open()
  assert.equal(textOf(one(view, 'quotes', '.bt-dex-none')), 'No quotes yet')
  await view.unmount()
})

test('the entry block fills the host template with the record, or says there is none', async () => {
  pro({}, { entry: '{name} works as {role}. Grade {grade} on {count} evidence rows in the last {days} days.' })
  let view = await open()
  assert.equal(textOf(one(view, 'entry', '.bt-dex-entry')), 'Builder works as Building. Grade C on 8 evidence rows in the last 180 days.')
  await view.unmount()
  pro()
  view = await open()
  assert.equal(textOf(one(view, 'entry', '.bt-dex-none')), 'No entry yet')
  await view.unmount()
})

test('the evolution block lists offers with their branches and gates, or says there is none; it accepts nothing', async () => {
  pro({ offers: [{ id: 'offer:1', kind: 'enhanced', at: '2026-12-05T09:00:00.000Z', branches: [
    { id: 'b1', title: 'Builder, reinforced', changes: ['Adds the regression pack', 'Twelve more evaluation cases'] },
    { id: 'b2', title: 'Night builder', changes: ['Signature skill: rebuild'], gatedBy: { dim: 'fit', minGrade: 'B' } },
    { id: 'b3', title: 'Overclocked', changes: [], gatedBy: { pack: 'turbo' } },
  ] }] })
  let view = await open()
  assert.equal(textOf(one(view, 'evolution', '.bt-dex-offerkind')), 'Reinforced')
  assert.ok(one(view, 'evolution', '.bt-dex-offer time'), 'the offer carries its date')
  assert.deepEqual(all(view, 'evolution', '.bt-dex-branch b').map(textOf), ['Builder, reinforced', 'Night builder', 'Overclocked'])
  assert.deepEqual(all(view, 'evolution', '.bt-dex-change').map(textOf), ['Adds the regression pack', 'Twelve more evaluation cases', 'Signature skill: rebuild'])
  assert.deepEqual(all(view, 'evolution', '.bt-dex-gate').map(textOf), ['Needs Fit at B', 'Needs the turbo pack'])
  assert.deepEqual(all(view, 'evolution', '.bt-dex-branch').map(branch => branch.hasAttribute('data-gated')), [false, true, true])
  assert.equal(one(view, 'evolution', 'button'), null, 'an offer cannot be accepted or declined from this page yet')
  await view.unmount()
  pro()
  view = await open()
  assert.equal(textOf(one(view, 'evolution', '.bt-dex-none')), 'No evolution offer right now')
  await view.unmount()
})

test('the detail column reads top-down as in the prototype: portrait, name, its lines, then the grade, in a 320px column', async () => {
  pro()
  const view = await open()
  const kind = node => (node.tagName === 'H3' ? 'name' : node.classList.contains('bt-dex-pedestal') ? 'portrait' : node.classList.contains('bt-dex-line') ? 'line' : node.className)
  assert.deepEqual([...view.$('.bt-dex-hero .bt-dex-id').children].map(kind), ['portrait', 'name', 'line', 'line', 'line'], 'the identity is one centred list')
  assert.equal(view.$('.bt-dex-hero > .bt-dex-gradeblock .bt-dex-grade.lg') !== null, true, 'the grade is its own row under the identity')
  assert.match(DEX_CSS, /\.bt-dex-hero\{[^}]*flex-direction:column[^}]*align-items:center/, 'the hero stacks instead of splitting in two columns')
  assert.match(DEX_CSS, /\.bt-dex-id\{[^}]*text-align:center/)
  assert.match(DEX_CSS, /\.bt-dex-stage\{[^}]*grid-template-columns:minmax\(0,1fr\) 320px/, 'the detail column is 320px wide')
  assert.doesNotMatch(DEX_CSS, /\.bt-dex-hero\{[^}]*grid-template-columns/, 'no width puts the portrait beside the name')
  // Every block has a visible title of its own, as the prototype's sections do.
  assert.match(DEX_CSS, /\.bt-dex-sec h4\{[^}]*color:var\(--bt-ink\);[^}]*font-size:13px;line-height:20px;font-weight:600/)
  assert.doesNotMatch(DEX_CSS, /\.bt-dex-sec h4\{[^}]*text-transform:uppercase/)
  await view.unmount()
})

test("the detail portrait draws a native Bot's persona, and a chosen look still wins", async () => {
  // A native Bot keeps the engine badge as its stored image; the host leaves the badge
  // and the mark it covers out of the dex avatar, so the persona is the face.
  pro({ avatar: { persona: 'claude' } })
  let view = await open()
  const face = view.$('.bt-dex-pedestal .bt-dex-face')
  const persona = face.querySelector('img.bt-dex-persona')
  assert.ok(persona, 'the pedestal draws the persona avatar')
  assert.equal(persona.getAttribute('data-persona'), 'claude')
  assert.match(persona.getAttribute('src'), /^data:image\/webp;base64,/)
  assert.equal(face.querySelector('.bt-mark'), null, 'the persona replaces the mark')
  await view.unmount()

  // A shape the owner chose is a look of its own, so it keeps the mark.
  pro({ avatar: { shape: 'painter', persona: 'claude' } })
  view = await open()
  const chosen = view.$('.bt-dex-pedestal .bt-dex-face')
  assert.equal(chosen.querySelector('.bt-dex-persona'), null, 'a chosen shape is not replaced by the persona')
  assert.ok(chosen.querySelector('.bt-mark'), 'the chosen shape keeps the mark')
  await view.unmount()

  // An uploaded photo always comes first.
  pro({ avatar: { shape: 'painter', image: 'data:image/webp;base64,AAAA', persona: 'claude' } })
  view = await open()
  const photo = view.$('.bt-dex-pedestal .bt-dex-face')
  assert.equal(photo.querySelector('.bt-dex-persona'), null, 'a photo is not replaced by the persona')
  assert.equal(photo.querySelector('img.bt-mark-img').getAttribute('src'), 'data:image/webp;base64,AAAA')
  await view.unmount()
})

test('the detail column names its blocks in the prototype order', async () => {
  pro()
  const view = await open()
  assert.deepEqual(view.$$('.bt-dex-specimen .bt-dex-sec').map(node => node.dataset.sec), ['tags', 'loadout', 'form', 'lineage', 'quotes', 'entry', 'evolution'])
  await view.unmount()
})
