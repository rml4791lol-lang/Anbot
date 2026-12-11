import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// The component is drawn with the real React and a real DOM. jsdom comes from the
// harness the test runner loads; it has no canvas, so the canvas part stays blank
// while the head, the list, the bar and the cards are checked as a person would use them.
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)

const events = JSON.parse(readFileSync(new URL('./fixtures/star-map/session-events.json', import.meta.url), 'utf8'))
const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { StarMap, HUE_VAR } = await import('../src/features/star-map/client/star-map.js')
const { KINDS, mapOf } = await import('../src/shared/star-model.js')
const { traceOf } = await import('../src/shared/star-trace.js')

async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  return {
    container,
    $: selector => container.querySelector(selector),
    $$: selector => [...container.querySelectorAll(selector)],
    click: node => act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }),
    render: next => act(async () => { root.render(next) }),
    key: (key, target = document) => act(async () => { target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true })) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
}
const textOf = node => node.textContent.replace(/\s+/g, ' ').trim()

test('the star map renders from a session events, grows as they arrive, and keeps the person looking', async () => {
  const handlers = []
  const subscribe = handler => { handlers.push(handler); return () => {} }
  const view = await mount(h(StarMap, { events, title: '修复文本工具测试并补文档', live: false, subscribe }))

  assert.match(textOf(view.$('.bt-sm-title')), /What it did/)
  assert.match(textOf(view.$('.bt-sm-sum')), /4 turns/)
  assert.equal(view.$('.bt-sm-side').hidden, true)
  assert.equal(view.$('.bt-sm-list').hidden, true)
  assert.equal(Number(view.$('.bt-sm').dataset.places), 29)

  // 「经过」 lists every step, grouped by turn.
  await view.click(view.$('.bt-sm-rows-toggle'))
  assert.equal(view.$('.bt-sm-list').hidden, false)
  assert.equal(view.$$('.bt-sm-row').length, 62)
  assert.equal(view.$$('.bt-sm-row-turn').length, 4)

  // 「只看重点」 keeps the stars worth coming back to; 「全部」 brings all back.
  await view.click(view.$('[data-filter="focus"]'))
  assert.equal(Number(view.$('.bt-sm').dataset.places), 10)
  await view.click(view.$('[data-filter="all"]'))
  assert.equal(Number(view.$('.bt-sm').dataset.places), 29)

  // Choosing a row opens its card but does not move the playhead: the bar still
  // reads the latest step, and the card reads the chosen one.
  const before = textOf(view.$('.bt-sm-where'))
  await view.click(view.$('.bt-sm-row[data-gi="5"]'))
  assert.equal(view.$('.bt-sm-side').hidden, false)
  assert.match(textOf(view.$('.bt-sm-side-head')), /Turn 1 · Step 6/)
  assert.equal(textOf(view.$('.bt-sm-where')), before)
  assert.match(textOf(view.$('.bt-sm-where')), /Turn 4 · Step 8/)
  await view.click(view.$('.bt-sm-side [data-close]'))
  assert.equal(view.$('.bt-sm-side').hidden, true)

  // A new step pushed in from the session's own feed lands in the list.
  await act(async () => { handlers.at(-1)({ type: 'step/start', seq: 900, time: 1796393739304, data: { turn: 4, step: 9 } }) })
  assert.equal(view.$$('.bt-sm-row').length, 63)

  // The live dot follows the session; this one has ended.
  await view.render(h(StarMap, { events, title: '修复文本工具测试并补文档', live: true, subscribe }))
  assert.match(textOf(view.$('.bt-sm-where')), /Live · ended/)

  await view.unmount()
})

test('a session longer than the read bound opens in order and stays live', async () => {
  const long = []
  let seq = 0
  for (let n = 1; n <= 1050; n += 1) {
    long.push({ type: 'turn/start', seq: seq++, time: n, data: { turn: n } })
    long.push({ type: 'step/start', seq: seq++, time: n, data: { turn: n, step: 1 } })
  }
  const handlers = []
  const subscribe = handler => { handlers.push(handler); return () => {} }
  const view = await mount(h(StarMap, { events: long, title: 'Long session', live: false, subscribe }))
  assert.match(textOf(view.$('.bt-sm-sum')), /1050 turns/)
  assert.match(textOf(view.$('.bt-sm-where')), /Turn 1050 · Step 1/)
  await act(async () => {
    handlers.at(-1)([
      { type: 'turn/start', seq: seq++, time: 10_000, data: { turn: 1051 } },
      { type: 'step/start', seq: seq++, time: 10_000, data: { turn: 1051, step: 1 } },
    ])
  })
  assert.match(textOf(view.$('.bt-sm-sum')), /1051 turns/)
  assert.match(textOf(view.$('.bt-sm-where')), /Turn 1051 · Step 1/)
  await view.unmount()
})

test('there is no replay control, and escape closes the card', async () => {
  const view = await mount(h(StarMap, { events, title: '修复文本工具测试并补文档', live: false }))
  // D-107: live, no replay: no play button, no speed, no "to now".
  assert.equal(view.$('.bt-sm-play'), null)
  assert.equal(view.$('[data-speed]'), null)
  assert.equal(view.$('[data-skip]'), null)
  assert.match(textOf(view.$('.bt-sm-where')), /Replay|Live|Now/)
  await view.click(view.$('.bt-sm-rows-toggle'))
  await view.click(view.$('.bt-sm-row[data-gi="0"]'))
  assert.equal(view.$('.bt-sm-side').hidden, false)
  await view.key('Escape')
  assert.equal(view.$('.bt-sm-side').hidden, true)
  await view.unmount()
})

// The colour each kind wears, as the page promises it: a search wears the find colour, a
// question the agent colour, anything else the plan colour.
const CHIP_COLOUR = { web: 'web', search: 'find', find: 'find', file: 'file', command: 'command', agent: 'agent', user: 'agent', plan: 'plan', tool: 'plan' }

test('a place chip wears a colour the page has, for every kind of place', async () => {
  // Every kind the model can produce wears a colour of its own, the colour the page promises,
  // and every colour is a token the theme declares: a chip never asks for a colour that is
  // not there.
  const themes = readFileSync(join(PLUGIN, 'src', 'client', 'themes.js'), 'utf8')
  for (const kind of Object.keys(KINDS)) {
    const token = CHIP_COLOUR[kind]
    assert.ok(token !== undefined, kind + ' wears no colour')
    assert.equal(HUE_VAR[kind], token, kind + ' wears the wrong colour')
    assert.ok(themes.includes(`'--bt-k-${token}':`), token + ' is no colour the theme declares')
  }
  // And the chip in the page wears the colour of the kind it names.
  const model = mapOf(traceOf(events))
  const kindOf = new Map(model.stars.map(star => [star.id, star.kind]))
  const view = await mount(h(StarMap, { events, title: '修复文本工具测试并补文档', live: false }))
  await view.click(view.$('.bt-sm-rows-toggle'))
  for (const kind of [...new Set(model.stars.map(star => star.kind))]) {
    const star = model.stars.find(item => item.kind === kind)
    await view.click(view.$(`.bt-sm-row[data-gi="${star.firstGi}"]`))
    const chips = view.$$('.bt-sm-chip')
    assert.ok(chips.length > 0, 'the step card names the places it went')
    for (const chip of chips) {
      const own = kindOf.get(chip.getAttribute('data-star'))
      assert.equal(chip.querySelector('.bt-sm-chip-dot').style.getPropertyValue('--hue'), `var(--bt-k-${CHIP_COLOUR[own]})`)
    }
  }
  await view.unmount()
})

