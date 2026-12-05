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
  F: { letter: 'E', need: [{ kind: 'samples', dim: 'completion', left: 3 }, { kind: 'samples', dim: 'fit', left: 3 }] },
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
const asked = []
let failRemark = ''

const detailOf = id => {
  const entry = ACTIVE.find(item => item.id === id)
  return { ...entry, remark: REMARKS[id] ?? '', lineage: [], loadout: [], quotes: [], entry: '', next: NEXT[entry.grade.letter] }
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
const { DexView, DEX_CSS } = await import('../src/client/dex-view.js')

beforeEach(() => {
  asked.length = 0
  ACTIVE = ENTRIES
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
  assert.equal(textOf(view.$('.bt-dex-sec:last-child .bt-dex-none')), 'Not yet', 'a form with no source says so')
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
