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

const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { featureOn, setFeatures } = await import('../src/client/features.js')
const {
  BOT_PANELS_CSS, BotIdentityChip, BotPanelIcon, BotRowMark, installBotPanelRows, installBotSessionMarks, installPluginsUnderMore, nativeMainMarkOf,
} = await import('../src/features/team/client/bot-panels.js')

const language = { 'Main Bot': 'Main Bot', 'Pro Bot': 'Pro Bot' }
const t = key => language[key] ?? key

function sourceOf(initial) {
  let snapshot = initial
  const listeners = new Set()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    set(next) { snapshot = next; for (const listener of listeners) listener() },
  }
}

function fakeSlots() {
  const entries = []
  return {
    entries,
    register(options, component) {
      const token = { options, component }
      entries.push(token)
      return token
    },
    inject(name, callback) {
      const token = callback()
      return () => {
        const at = entries.indexOf(token)
        if (at >= 0) entries.splice(at, 1)
      }
    },
  }
}

const team = () => ({
  bots: [
    { id: 'anbot', name: 'Anbot', role: 'Chief', color: 'indigo' },
    { id: 'scout', name: 'Scout', role: 'Research', color: 'teal' },
    { id: 'painter', name: 'Painter', role: 'Design', color: 'rose' },
  ],
  mainBotIds: ['anbot'],
})

async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  return {
    container,
    text: () => container.textContent,
    $: selector => container.querySelector(selector),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
}

test('one panel row per Bot, the first Main Bot first and the Bots no lead manages right after it, each labelled with the Bot name', async () => {
  const slots = fakeSlots()
  const roster = sourceOf(team())
  const stop = installBotPanelRows(slots, roster)
  assert.deepEqual(slots.entries.map(entry => entry.options.id), ['bot:anbot', 'bot:scout', 'bot:painter'])
  const [, scout] = slots.entries
  assert.deepEqual({ ...scout.options, label: scout.options.label() }, {
    name: 'sidebar.panellist',
    id: 'bot:scout',
    order: -999999,
    locale: 'anbot',
    label: 'Scout',
    inject: scout.options.inject,
  })
  // The first Main Bot comes before a Bot that no lead manages, whatever its roster place.
  assert.ok(slots.entries[0].options.order < slots.entries[1].options.order)
  assert.equal(scout.options.inject().hooks.roster, roster)
  // The sidebar hands a row's entry only { size, active }, so each row closes
  // over its own id and draws its own Bot.
  const useRoster = select => select({ byId: { scout: { id: 'scout', name: 'Scout', color: 'teal' } }, mainBotIds: [] })
  const glyph = await mount(h(scout.component, { size: 18, active: false, useRoster }))
  assert.ok(glyph.$('.bt-bot-face-panel .bt-mark'))
  assert.equal(glyph.$('.bt-bot-face-panel').getAttribute('data-bot-id'), 'scout')
  await glyph.unmount()
  stop()
  assert.deepEqual(slots.entries, [])
})

test('the second Main Bot sorts after the first, a Bot no lead manages follows the first Main Bot, and the shell\'s rows come last', () => {
  const slots = fakeSlots()
  const roster = sourceOf({
    bots: [{ id: 'painter', name: 'Painter' }, { id: 'anbot', name: 'Anbot' }, { id: 'chief', name: 'Chief' }],
    mainBotIds: ['anbot', 'chief'],
  })
  const stop = installBotPanelRows(slots, roster)
  // The sidebar sorts rows by order; registration order is not the display order.
  const sorted = [...slots.entries].sort((left, right) => left.options.order - right.options.order)
  assert.deepEqual(sorted.map(entry => [entry.options.id, entry.options.order]), [
    ['bot:anbot', -1000000], ['bot:painter', -999999], ['bot:chief', -999000],
  ])
  // DSH's own rows (its 「插件」 launcher is 0, its schedule rows 10 and 20) come
  // from the shell and register before the team does; the whole team sits above them.
  const shell = [{ id: 'plugins', order: 0 }, { id: 'schedules', order: 10 }]
    .map(options => ({ options }))
  const withShell = [...shell, ...slots.entries].sort((left, right) => left.options.order - right.options.order)
  assert.deepEqual(withShell.map(entry => entry.options.id), ['bot:anbot', 'bot:painter', 'bot:chief', 'plugins', 'schedules'])
  stop()
})

// #334 (D-080): the left column's pyramid in the shell's flat list. A professional
// Bot follows the first of its managers that is a lead, and one that no lead manages
// follows the first Main Bot, ahead of the leads. A Bot whose first manager is the
// first Main Bot and whose second is a lead follows the lead.
test('a professional Bot follows the first lead among its managers, in the pyramid\'s order', () => {
  const slots = fakeSlots()
  const bots = [
    { id: 'p4', name: 'P4' },
    { id: 'anbot', name: 'Anbot' },
    { id: 'p1', name: 'P1', managers: ['lead2'] },
    { id: 'lead2', name: 'Lead 2' },
    { id: 'p3', name: 'P3', managers: ['lead2', 'lead1'] },
    { id: 'lead1', name: 'Lead 1' },
    { id: 'p2', name: 'P2', managers: ['lead1'] },
    { id: 'p5', name: 'P5', managers: ['anbot'] },
    { id: 'p6', name: 'P6', managers: ['anbot', 'lead2'] },
  ]
  const stop = installBotPanelRows(slots, sourceOf({ bots, mainBotIds: ['anbot', 'lead1', 'lead2'] }))
  const sorted = [...slots.entries].sort((left, right) => left.options.order - right.options.order)
  // Within a Main Bot's block the Bots keep the roster's order.
  assert.deepEqual(sorted.map(entry => entry.options.id), ['bot:anbot', 'bot:p4', 'bot:p5', 'bot:lead1', 'bot:p2', 'bot:lead2', 'bot:p1', 'bot:p3', 'bot:p6'])
  // Every professional Bot sits after the row of the Main Bot it follows and before
  // the next Main Bot's row.
  const order = Object.fromEntries(sorted.map(entry => [entry.options.id, entry.options.order]))
  for (const [bot, lead, next] of [['p4', 'anbot', 'lead1'], ['p5', 'anbot', 'lead1'], ['p2', 'lead1', 'lead2'], ['p1', 'lead2', null], ['p3', 'lead2', null], ['p6', 'lead2', null]]) {
    assert.ok(order[`bot:${lead}`] < order[`bot:${bot}`], `${bot} follows ${lead}`)
    if (next !== null) assert.ok(order[`bot:${bot}`] < order[`bot:${next}`], `${bot} comes before ${next}`)
  }
  stop()
})

// An archived Bot leaves the pyramid, as it does in Anbot's own column, and keeps the
// place it had: after the shell's own rows.
test('an archived Bot stays out of the pyramid, after the shell\'s rows', () => {
  const slots = fakeSlots()
  const bots = [
    { id: 'anbot', name: 'Anbot' },
    { id: 'old1', name: 'Old 1', managers: ['lead'], archived: true },
    { id: 'lead', name: 'Lead' },
    { id: 'scout', name: 'Scout' },
    { id: 'old2', name: 'Old 2', archived: true },
  ]
  const stop = installBotPanelRows(slots, sourceOf({ bots, mainBotIds: ['anbot', 'lead'] }))
  const sorted = [...slots.entries].sort((left, right) => left.options.order - right.options.order)
  // DSH's own rows register at 0, 10 and 20; the archived rows follow them, in roster order.
  assert.deepEqual(sorted.map(entry => [entry.options.id, entry.options.order]), [
    ['bot:anbot', -1000000], ['bot:scout', -999999], ['bot:lead', -999000], ['bot:old1', 50], ['bot:old2', 51],
  ])
  stop()
})

test('a row\'s glyph says the Bot\'s tier, and a professional Bot\'s glyph is the smaller one', async (t) => {
  const slots = fakeSlots()
  const roster = sourceOf({ bots: [{ id: 'anbot', name: 'Anbot' }, { id: 'scout', name: 'Scout' }, { id: 'old', name: 'Old' }], mainBotIds: ['anbot'] })
  const stop = installBotPanelRows(slots, roster)
  t.after(stop)
  const state = { byId: { anbot: { id: 'anbot', name: 'Anbot' }, scout: { id: 'scout', name: 'Scout' }, old: { id: 'old', name: 'Old', archived: true } }, mainBotIds: ['anbot'] }
  const useRoster = select => select(state)
  const mounted = []
  // The rows are taken down after the test even when an assertion fails, so that
  // the next test does not read their nodes.
  t.after(async () => { for (const view of mounted) await view.unmount() })
  const row = async (index) => {
    const view = await mount(h(slots.entries[index].component, { size: 16, active: false, useRoster }))
    mounted.push(view)
    return view.$('.bt-bot-face-panel').getAttribute('data-tier')
  }
  assert.equal(await row(0), 'main')
  assert.equal(await row(1), 'professional')
  assert.equal(await row(2), 'archived')
})

// The row DSH's sidebar draws for a panel entry, with the glyph Anbot returns for it.
// The shell wraps the glyph in a div of its own; the collapsed rail draws no title.
function shellRow(t, tier, { title = true } = {}) {
  const nav = document.createElement('nav')
  nav.innerHTML = `<div class="panelEntry"><button class="panelRow" aria-label="Row">`
    + `<span class="panelGlyph"><div data-slot="sidebar.panellist" style="display: contents"><span class="bt-bot-face bt-bot-face-panel" data-tier="${tier}"></span></div></span>`
    + `${title ? '<span class="panelTitle">Row</span>' : ''}</button></div>`
  const sheet = document.createElement('style')
  sheet.textContent = BOT_PANELS_CSS
  document.head.append(sheet)
  document.body.append(nav)
  t.after(() => { nav.remove(); sheet.remove() })
  const button = nav.querySelector('button')
  const name = button.querySelector('.panelTitle')
  return {
    padLeft: () => window.getComputedStyle(button).paddingLeft,
    ink: () => (name === null ? null : window.getComputedStyle(name).color),
  }
}

test('the rules for a professional Bot reach the shell\'s own row while the column is wide, and not the rail row', (t) => {
  // This is whether the rules land on the row the shell draws, not what a browser
  // computes from them: the test DOM hands back the declaration as written, with
  // its calc() and var(). The 32px, on top of the shell's own row padding read from
  // the shell's variables, is measured on a bench.
  const setIn = 'calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px) + 32px)'
  const wide = shellRow(t, 'professional')
  assert.equal(wide.padLeft(), setIn)
  assert.equal(wide.ink(), 'var(--bt-ink-2)')
  const rail = shellRow(t, 'professional', { title: false })
  assert.notEqual(rail.padLeft(), setIn)
  assert.equal(rail.ink(), null)
  const main = shellRow(t, 'main')
  assert.notEqual(main.padLeft(), setIn)
  assert.notEqual(main.ink(), 'var(--bt-ink-2)')
  // An archived Bot is dimmed too and not set in. The shell does not mark a Bot's
  // row as the one the user is on (its Session row below carries that), so the row
  // has no look of its own for that.
  const archived = shellRow(t, 'archived')
  assert.notEqual(archived.padLeft(), setIn)
  assert.equal(archived.ink(), 'var(--bt-ink-2)')
})

test('a rename re-registers the row, and a Bot that leaves takes its row', () => {
  const slots = fakeSlots()
  const roster = sourceOf(team())
  const stop = installBotPanelRows(slots, roster)
  roster.set({ ...team(), bots: [{ id: 'anbot', name: 'Anbot 2', role: 'Chief' }, { id: 'scout', name: 'Scout' }] })
  assert.deepEqual(slots.entries.map(entry => entry.options.id).sort(), ['bot:anbot', 'bot:scout'])
  const renamed = slots.entries.find(entry => entry.options.id === 'bot:anbot')
  assert.equal(renamed.options.label(), 'Anbot 2')
  roster.set({ bots: [{ id: 'scout', name: 'Scout' }], mainBotIds: [] })
  assert.deepEqual(slots.entries.map(entry => entry.options.id), ['bot:scout'])
  stop()
  assert.deepEqual(slots.entries, [])
})

test('a Bot that changes tier, lead or archive has its row follow', async (t) => {
  const slots = fakeSlots()
  const bots = [{ id: 'anbot', name: 'Anbot' }, { id: 'lead', name: 'Lead' }, { id: 'scout', name: 'Scout' }]
  // The roster with Scout changed, in the list and in byId, which its glyph reads.
  const rosterOf = (mainBotIds, scout = {}) => {
    const list = bots.map(bot => (bot.id === 'scout' ? { ...bot, ...scout } : bot))
    return { bots: list, byId: Object.fromEntries(list.map(bot => [bot.id, bot])), mainBotIds }
  }
  const mains = ['anbot', 'lead']
  const roster = sourceOf(rosterOf(mains))
  const stop = installBotPanelRows(slots, roster)
  t.after(stop)
  const rowOf = id => slots.entries.find(entry => entry.options.id === `bot:${id}`)
  const orderOf = id => rowOf(id).options.order
  const tierOf = async (id) => {
    const view = await mount(h(rowOf(id).component, { size: 16, active: false, useRoster: select => select(roster.getSnapshot()) }))
    const tier = view.$('.bt-bot-face-panel').getAttribute('data-tier')
    await view.unmount()
    return tier
  }
  // No lead manages Scout: it follows the first Main Bot.
  assert.ok(orderOf('scout') < orderOf('lead'))
  assert.equal(await tierOf('scout'), 'professional')
  // The lead takes it on.
  const before = rowOf('scout')
  roster.set(rosterOf(mains, { managers: ['lead'] }))
  assert.equal(slots.entries.includes(before), false, 'the old row was let go')
  assert.ok(orderOf('lead') < orderOf('scout') && orderOf('scout') < -1000000 + 2000)
  // It becomes a Main Bot itself.
  roster.set(rosterOf([...mains, 'scout'], { managers: ['lead'] }))
  assert.equal(orderOf('scout'), -1000000 + 2000)
  assert.equal(await tierOf('scout'), 'main')
  // A professional Bot of the lead again, and then archived: out of the pyramid.
  roster.set(rosterOf(mains, { managers: ['lead'] }))
  assert.ok(orderOf('lead') < orderOf('scout'))
  roster.set(rosterOf(mains, { managers: ['lead'], archived: true }))
  assert.equal(orderOf('scout'), 50)
  assert.equal(await tierOf('scout'), 'archived')
  assert.equal(slots.entries.filter(entry => entry.options.id === 'bot:scout').length, 1)
})

test('the chip and the row mark sit in the slots DSH draws', () => {
  const slots = fakeSlots()
  const roster = sourceOf(team())
  const stop = installBotSessionMarks(slots, roster)
  const chip = slots.entries.find(entry => entry.options.name === 'conversation.session.header.actions')
  const mark = slots.entries.find(entry => entry.options.name === 'sidebar.session.row.leading')
  assert.equal(chip.options.id, 'bot-identity')
  assert.equal(chip.options.order, -10)
  assert.equal(chip.options.locale, 'anbot')
  assert.equal(chip.component, BotIdentityChip)
  assert.equal(chip.options.inject().hooks.roster, roster)
  assert.equal(mark.options.id, 'bot-mark')
  assert.equal(mark.component, BotRowMark)
  stop()
  assert.deepEqual(slots.entries, [])
})

test('the chip names the tier from the Session record and falls back to the roster', async () => {
  const sessions = { byId: { s1: { projectionValues: { anbotBot: { botId: 'scout', name: 'Scout', role: 'Research', main: false } } } } }
  const useSessions = select => select(sessions)
  const useRoster = select => select({ byId: { scout: { id: 'scout', name: 'Scout', role: 'Research' }, anbot: { id: 'anbot', name: 'Anbot', role: 'Chief' }, s2: { id: 'anbot', name: 'Anbot', role: 'Chief' } }, mainBotIds: ['anbot'] })
  const pro = await mount(h(BotIdentityChip, { sessionId: 's1', useSessions, useRoster, t }))
  assert.equal(pro.text(), 'Pro Bot')
  assert.equal(pro.$('.bt-bot-chip').getAttribute('title'), 'Scout · Research')
  assert.equal(pro.$('.bt-bot-chip').hasAttribute('data-main'), false)
  await pro.unmount()

  // A Session created before the event existed still says whose chat it is.
  const legacy = await mount(h(BotIdentityChip, { sessionId: 's2', useSessions, useRoster, t }))
  assert.equal(legacy.text(), 'Main Bot')
  assert.equal(legacy.$('.bt-bot-chip').getAttribute('data-main'), 'true')
  await legacy.unmount()

  // Someone else's chat, or a group Session: no chip at all.
  const other = await mount(h(BotIdentityChip, { sessionId: 's3', useSessions, useRoster, t }))
  assert.equal(other.$('.bt-bot-chip'), null)
  await other.unmount()
})

test('the row mark is the Bot character, decoration only', async () => {
  const useSessions = select => select({ byId: { s1: { projectionValues: { anbotBot: { botId: 'scout', name: 'Scout', role: 'Research', main: false, avatar: { shape: 'anbot', color: 'teal' } } } } } })
  const useRoster = select => select({ byId: {}, mainBotIds: [] })
  const view = await mount(h(BotRowMark, { sessionId: 's1', useSessions, useRoster }))
  const seat = view.$('.bt-bot-face')
  assert.equal(seat.getAttribute('aria-hidden'), 'true')
  assert.equal(seat.getAttribute('data-bot-id'), 'scout')
  assert.ok(view.$('.bt-mark'), 'the mark itself is drawn')
  // Decoration: nothing a reader or a click can seize on.
  assert.equal(seat.getAttribute('role'), null)
  assert.equal(seat.getAttribute('title'), null)
  await view.unmount()

  const empty = await mount(h(BotRowMark, { sessionId: 'elsewhere', useSessions, useRoster }))
  assert.equal(empty.$('.bt-bot-face'), null)
  await empty.unmount()
})

test("the mark getter finds the Main Bot's native panel glyph, then its Session row", async () => {
  const anbot = { id: 'anbot', name: 'Anbot', color: 'indigo' }
  const useRoster = select => select({ byId: { anbot, s1: anbot }, mainBotIds: ['anbot'] })
  const useSessions = select => select({ byId: {} })
  const roster = { getSnapshot: () => ({ ready: true, mainBotId: 'anbot' }) }
  assert.equal(nativeMainMarkOf(roster), null)

  const panel = await mount(h(BotPanelIcon, { id: 'bot:anbot', size: 18, useRoster }))
  assert.equal(nativeMainMarkOf(roster), panel.$('.bt-mark'), 'the panel row comes first')
  await panel.unmount()

  const row = await mount(h(BotRowMark, { sessionId: 's1', useSessions, useRoster }))
  assert.equal(nativeMainMarkOf(roster), row.$('.bt-mark'), 'a Session row is the fallback')
  await row.unmount()
  assert.equal(nativeMainMarkOf(roster), null)
})

test('a Session whose roster has not arrived yet still draws nothing and throws nothing', async () => {
  const useSessions = () => undefined
  const useRoster = () => undefined
  for (const [component, props] of [
    [BotIdentityChip, { t }],
    [BotRowMark, {}],
    [BotPanelIcon, { id: 'bot:scout', size: 18 }],
  ]) {
    const view = await mount(h(component, { ...props, sessionId: 's1', useSessions, useRoster }))
    assert.equal(view.container.textContent, '')
    await view.unmount()
  }
})

test('the panel glyph is the Bot, and only for a Bot key', async () => {
  const useRoster = select => select({ byId: { scout: { id: 'scout', name: 'Scout', color: 'teal' } }, mainBotIds: [] })
  const icon = await mount(h(BotPanelIcon, { id: 'bot:scout', size: 18, useRoster }))
  assert.ok(icon.$('.bt-bot-face-panel .bt-mark'))
  await icon.unmount()
  const foreign = await mount(h(BotPanelIcon, { id: 'plugins', size: 18, useRoster }))
  assert.equal(foreign.$('.bt-bot-face-panel'), null)
  await foreign.unmount()
})

test('the native sidebar switch is a registered feature and is on by default', () => {
  setFeatures({})
  assert.equal(featureOn('anbot:native-sidebar'), true, 'an unlisted feature is on')
  setFeatures({ 'anbot:native-sidebar': false })
  assert.equal(featureOn('anbot:native-sidebar'), false)
  setFeatures({ 'anbot:native-sidebar': true })
  assert.equal(featureOn('anbot:native-sidebar'), true)
  setFeatures({})
  const registry = readFileSync(new URL('../src/host/feature-registry.js', import.meta.url), 'utf8')
  assert.match(registry, /id: 'anbot:native-sidebar'/, 'the settings page lists the switch')
})

test('the shell mounts the Bot rows and hides the old column under the same switch', () => {
  const source = readFileSync(new URL('../src/client/index.js', import.meta.url), 'utf8')
  const installShell = source.slice(source.indexOf('const installShell = () => {'), source.indexOf('const installConversation'))
  assert.match(installShell, /const nativeSidebar = featureOn\('anbot:native-sidebar'\)/, 'one read of the switch')
  assert.match(installShell, /nativeSidebar \? \(\) => \{\} : shadow\('sidebar\.workspaces'/, 'the old column stays off while the switch is on')
  assert.match(installShell, /nativeSidebar \? installBotPanelRows\(ctx\.slots, roster\) : \(\) => \{\}/, 'the Bot rows follow the switch')
  assert.match(installShell, /nativeSidebar \? installBotSessionMarks\(ctx\.slots, roster\) : \(\) => \{\}/, 'the marks follow the switch')
  assert.match(installShell, /nativeSidebar \? installNativeReady\(roster\) : \(\) => \{\}/, 'the first-state report follows the switch')
  // Flipping the switch remounts the shell, so neither surface can be left half-applied.
  assert.match(source, /groups\.remount\('shell'\)/)
  assert.match(source, /const offSwitches = roster\.subscribe/)
  // The pill shadows DSH's header, so it draws the chip itself until that retires.
  const header = readFileSync(new URL('../src/client/header.js', import.meta.url), 'utf8')
  assert.match(header, /h\(BotIdentityChip, \{ key: `bot-chip:\$\{sessionId\}`/)
  assert.match(header, /featureOn\('anbot:native-sidebar'\)/)
})

// #314 (D-232): the shell fixes its 「插件」 launcher in the list and keeps it out of
// 「更多」; with the native sidebar the row is not drawn and plugins stay under 「更多」.
test('the shell\'s fixed plugins launcher is not drawn, and the rule follows the row', () => {
  document.head.innerHTML = ''
  document.body.innerHTML = '<nav><div><button aria-label="插件">插件</button></div><div><button aria-label="自动化任务">自动化任务</button></div></nav>'
  const root = document.documentElement
  const pluginsRow = document.querySelector('nav button[aria-label="插件"]')
  const otherRow = document.querySelector('nav button[aria-label="自动化任务"]')
  let label = '插件'
  let listed = true
  const listeners = new Set()
  const localeListeners = []
  let unsubscribed = 0
  const ctx = {
    slots: {
      entriesOfSlot: name => (name === 'sidebar.panellist' && listed ? [{ options: { id: 'plugins', order: 0, label: () => label } }] : []),
      subscribe: (name, listener) => {
        assert.equal(name, 'sidebar.panellist')
        listeners.add(listener)
        return () => { unsubscribed += 1; listeners.delete(listener) }
      },
    },
    // The plugin does not inject the language service: a plain `ctx.locale` refuses to
    // load the whole plugin on the real shell, so it must be read with `get`.
    get: name => (name === 'locale' ? { subscribe: listener => { localeListeners.push(listener); return () => {} } } : undefined),
  }
  Object.defineProperty(ctx, 'locale', { get() { throw new Error('cannot get property "locale" without inject') } })
  const fire = () => { for (const listener of listeners) listener() }
  const sheet = () => document.querySelector('style[data-anbot-plugins-more]')
  const rules = label => '[data-anbot-plugins-more] nav button[aria-label="' + label + '"]{display:none!important}'
    + '[data-anbot-plugins-more] nav:has(button[aria-label="' + label + '"][aria-current="page"]) button[aria-haspopup="menu"]'
    + '{background-color:var(--dsw-alias-interactive-bg-hover)}'

  const stop = installPluginsUnderMore(ctx)
  assert.ok(root.hasAttribute('data-anbot-plugins-more'))
  assert.equal(sheet().textContent, rules('插件'))
  assert.equal(window.getComputedStyle(pluginsRow).display, 'none')
  assert.notEqual(window.getComputedStyle(otherRow).display, 'none')

  // A language change renames the row; the rules follow the new label.
  label = 'Plugins'
  assert.equal(localeListeners.length, 1, 'a language change is followed too')
  localeListeners[0]()
  assert.equal(sheet().textContent, rules('Plugins'))

  // A profile without the plugin page lists no launcher: nothing is hidden.
  listed = false
  fire()
  assert.equal(sheet(), null)
  assert.equal(root.hasAttribute('data-anbot-plugins-more'), false)

  stop()
  assert.equal(listeners.size, 0)
  assert.equal(unsubscribed, 1)
})

test('the plugins launcher is left alone without the slots service', () => {
  document.head.innerHTML = ''
  const stop = installPluginsUnderMore({ slots: {} })
  assert.equal(document.querySelector('style[data-anbot-plugins-more]'), null)
  stop()
})

const launcherContext = label => ({
  slots: {
    entriesOfSlot: name => (name === 'sidebar.panellist' ? [{ options: { id: 'plugins', order: 0, label } }] : []),
    subscribe: () => () => {},
  },
  get: () => undefined,
})

test('a launcher label with quotes or backslashes stays one selector and adds no rule', () => {
  document.head.innerHTML = ''
  document.body.innerHTML = '<nav><div></div><div><button aria-label="自动化任务">自动化任务</button></div></nav>'
  const label = '插件 "Pro" v2\\beta'
  const row = document.createElement('button')
  row.setAttribute('aria-label', label)
  document.querySelector('nav > div').append(row)
  const stop = installPluginsUnderMore(launcherContext(label))
  assert.equal(document.querySelector('style[data-anbot-plugins-more]').sheet.cssRules.length, 2)
  assert.equal(window.getComputedStyle(row).display, 'none')
  assert.notEqual(window.getComputedStyle(document.querySelector('nav button[aria-label="自动化任务"]')).display, 'none')
  stop()
})

test('「更多」 shows the launcher as selected while its page is open, and only in its own list', () => {
  document.head.innerHTML = ''
  document.body.innerHTML = '<nav><div><button aria-label="插件">插件</button></div><button aria-haspopup="menu">更多</button></nav>'
    + '<nav><button aria-haspopup="menu">另一个</button></nav>'
  const menu = document.querySelector('nav button[aria-haspopup="menu"]')
  const other = document.querySelector('nav:last-of-type button')
  const token = 'var(--dsw-alias-interactive-bg-hover)'
  const stop = installPluginsUnderMore(launcherContext('插件'))
  assert.notEqual(window.getComputedStyle(menu).backgroundColor, token, 'another page is open')
  document.querySelector('nav button[aria-label="插件"]').setAttribute('aria-current', 'page')
  assert.equal(window.getComputedStyle(menu).backgroundColor, token)
  assert.notEqual(window.getComputedStyle(other).backgroundColor, token, 'a menu button of another list is left alone')
  stop()
})

test('the plugins launcher follows the native-sidebar switch in either mode', () => {
  const source = readFileSync(new URL('../src/client/index.js', import.meta.url), 'utf8')
  const effect = source.slice(source.indexOf("'anbot: plugins under More'") - 520, source.indexOf("'anbot: plugins under More'"))
  assert.match(effect, /featureOn\('anbot:native-sidebar'\) \? installPluginsUnderMore\(ctx\) : null/, 'on while the switch is on')
  // It sits outside the shell group, which Agent mode withdraws.
  const surface = source.indexOf("'anbot: surface'")
  assert.ok(source.indexOf("'anbot: plugins under More'") > surface)
})
