// The prototype's host: the small stand-in for the DSH shell that the real client modules expect.
// It owns the data sources in the real shapes, the hooks the views read them through, and the
// actions they call. The views are the real ones from the plugin (the column, the dex, Settings,
// the plugin, scheduled-task and phone pages, the Bot form); the pages Anbot does not have yet are
// the prototype's own, in the same shapes (the lead page, 工作台, the desk, the Bot card, 建 Bot).
import { createElement as h, Fragment, useEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { TeamSidebar } from '@proto-sidebar'
import { DexView } from '@client/dex-view.js'
import { SettingsDialog } from '@client/settings.js'
import { createSource, indexRoster } from '@client/sources.js'
import { frameLayout } from '@client/frame-layout.js'
import { BotAvatar, RoomAvatar } from '@client/mark.js'
import { t } from '@client/i18n.js'
import { LeadView } from './lead-view.js'
import { WorkbenchView, ModulePage } from './workbench.js'
import { FilesTool, NotesTool } from './tools.js'
import { BotCard } from './bot-card.js'
import { DeskView } from './desk-view.js'
import { MePage, Palette, RealPage } from './pages.js'
import { Proposal, botFromProposal, draftProposal, isBotRequest, reviseProposal } from './propose.js'
import { DEMO_OFFERS, GOALS } from './goals-demo.js'
import { routesOf } from './routes.js'
import { setLook, useLook } from './look.js'
import { ACTIVITY, BOTS, CHATS, MODELS, MODULES, PHONE, PLUGINS, ROOMS, ROSTER, SCHEDULES, WORK, buildSessions, buildStatus } from './data.js'

// ---------- the sources, in the shapes the real client reads ----------
let revision = ROSTER.revision
const snapshotOf = () => indexRoster({ ...ROSTER, revision, bots: BOTS, rooms: ROOMS })
const roster = createSource(snapshotOf())
const modules = createSource(MODULES.map(module => ({ ...module })))
const ui = createSource({ unread: {}, leftDrawer: false, details: null, view: 'details', panelYield: false, bootFailed: false, renameSection: undefined, renameAgent: undefined, accountSeated: false, settings: null, palette: false, revealLead: null })
const sessions = createSource(buildSessions())
const status = createSource(new Map(buildStatus()))
const activity = createSource(ACTIVITY)
const work = createSource(WORK)
const computer = createSource({ asks: {} })
const botCompletions = createSource({})
const registry = createSource({})
const frame = createSource({ viewport: window.innerWidth, sidebarWidth: 280, collapsedWidth: 0 })
const sidebarPref = createSource('open')
const panelInfo = createSource({ activePanelId: null })
// The update status the About page and the column read, in the host's shape (host/update.js):
// the installed version, the last check time and, with no newer version, "Up to date".
const update = createSource({ phase: 'idle', available: false, current: '0.4.0', latest: '0.4.0', source: 'registry', enabled: true, checkedAt: Date.now() - 10 * 60000, notesUrl: null, installed: null, error: null, presentation: {} })
const notice = createSource(null)
const view = createSource({ id: ROSTER.mainBotId })
const chat = createSource(0)
const typing = createSource(new Set())
window.addEventListener('resize', () => frame.set(value => ({ ...value, viewport: window.innerWidth })))

const threads = new Map(Object.entries(CHATS).map(([id, lines]) => [id, lines.map(([who, text]) => ({ who, text }))]))
const withRetained = (list, id) => {
  const byId = {}
  for (const [sessionId, session] of Object.entries(list.byId)) byId[sessionId] = { ...session, retainedBy: { mainView: sessionId === id ? 1 : 0 } }
  return { ...list, byId }
}
// After the roster or a thread changes, every surface that lists Bots reads the same lists again.
const refresh = () => { roster.set(snapshotOf()); sessions.set(withRetained(buildSessions(), view.getSnapshot().id)); status.set(new Map(buildStatus())) }
const namesOf = ids => { const names = ids.map(id => roster.getSnapshot().byId[id]?.name).filter(Boolean); return names.length > 0 ? names.join('、') : t('Anbot') }

// ---------- the hooks ----------
// A source read through a selector, with the last value kept so a selector that builds a new
// object each time cannot loop the store.
const useSrc = (source, select = value => value) => {
  let last
  return useSyncExternalStore(source.subscribe, () => {
    const value = select(source.getSnapshot())
    if (!Object.is(value, last)) last = value
    return last
  })
}
const useRoster = select => useSrc(roster, select)
const useUi = select => useSrc(ui, select)
const useSessions = select => useSrc(sessions, select)
const useRegistry = select => useSrc(registry, select)
const useFrame = select => useSrc(frame, select)
const useSidebarPref = select => useSrc(sidebarPref, select)
const usePanelInfo = select => useSrc(panelInfo, select)
const useBotCompletions = select => useSrc(botCompletions, select)
const useSessionStatus = select => useSrc(status, select)
const useSessionRetainInfo = (part, select) => useSrc(sessions, list => select(list.byId[part]))
const useActivity = select => useSrc(activity, select)
const useWork = select => useSrc(work, select)
const useComputer = select => useSrc(computer, select)
const useUpdate = select => useSrc(update, select)

// ---------- what changes ----------
const openView = (id, draft = '') => {
  view.set({ id, draft })
  panelInfo.set(value => (value.activePanelId === null ? value : { ...value, activePanelId: null }))
  sessions.set(list => withRetained(list, id))
  ui.set(value => (value.unread[id] ? { ...value, unread: { ...value.unread, [id]: false } } : value))
}
const setTyping = (id, on) => { const set = new Set(typing.getSnapshot()); if (on) set.add(id); else set.delete(id); typing.set(set) }
const push = (id, turn) => { threads.set(id, [...(threads.get(id) ?? []), turn]); chat.set(count => count + 1) }
const replaceProposal = (id, key, next) => {
  threads.set(id, (threads.get(id) ?? []).map(turn => (turn.proposal?.key === key ? { who: 'bot', proposal: next } : turn)))
  chat.set(count => count + 1)
}

// What a Bot answers in the demo. Anbot's answers are the ones that matter: a request for a Bot
// becomes a proposal card, never a form; the rest is a line and, where it helps, a way in.
function answer(id, text) {
  const snapshot = roster.getSnapshot()
  if (id === ROSTER.mainBotId) {
    if (isBotRequest(text)) return { proposal: draftProposal(text, snapshot) }
    if (/发|抖音|小红书|视频号|平台/u.test(text)) return { text: '今天抖音 09:00 那条已经发了；小红书那条等你过目。要我打开发布台吗？', open: 'module:desk', openLabel: t('Open the publishing desk') }
    if (/卡住|侦探|侦察|资料/u.test(text)) return { text: '侦察员卡在 3 家资料上：两家要登录，一家打不开。侦探在换来源，你不用管。' }
    if (/大家|都在|做什么|怎么样/u.test(text)) return { text: '厨师在盯分镜，宇航员那边窄屏页今晚能交，侦探的对比出了初稿。要细看，点左边它们的名字。' }
    return { text: '好，我来安排。有结果我在这里告诉你。' }
  }
  const about = BOTS.find(bot => bot.id !== id && bot.archived !== true && text.includes(bot.name))
  if (/^关于/u.test(text) && about) return { text: `${about.name}：${about.saying ?? threads.get(about.id)?.at(-1)?.text ?? ''}我来跟它说。` }
  if (snapshot.roomsById[id]) return { text: '厨师：小红书那条改好了标题，再过目一次。' }
  return { text: snapshot.mainBotIds.includes(id) ? '收到。我来盯。' : '收到。' }
}
const say = (id, text) => {
  push(id, { who: 'user', text })
  setTyping(id, true)
  setTimeout(() => {
    setTyping(id, false)
    const { proposal, ...line } = answer(id, text)
    if (threads.has(id)) push(id, proposal ? { who: 'bot', proposal } : { who: 'bot', ...line })
  }, 700)
}

const addBot = record => {
  BOTS.push(record)
  CHATS[record.id] = [['bot', record.saying ?? '']]
  threads.set(record.id, [{ who: 'bot', text: record.saying ?? '' }])
  revision += 1
  refresh()
  // The lead's fold opens, so the new Bot is seen where it was put.
  ui.set(value => ({ ...value, revealLead: record.managers?.[0] ?? null }))
}
const setArchived = (id, on) => {
  revision += 1
  const bot = BOTS.find(one => one.id === id)
  if (bot) bot.archived = on
  refresh()
  // A Bot put back is seen where it sits again: its lead's fold opens.
  if (!on && bot) ui.set(value => ({ ...value, revealLead: bot.managers?.[0] ?? null }))
}
const setModule = (id, on) => modules.set(list => list.map(module => {
  if (module.id !== id) return module
  const plugin = module.plugin ? PLUGINS.plugins.find(one => one.id === module.plugin) : null
  if (plugin) { plugin.installed = on; plugin.enabled = on }
  return { ...module, on, line: on ? t('Just turned on · {names} takes its first task', { names: namesOf(module.by) }) : '' }
}))

const sayNotice = text => notice.set({ text, at: Date.now() })
const clone = value => JSON.parse(JSON.stringify(value))
const schedulesView = () => clone(SCHEDULES)
const pluginsView = () => clone(PLUGINS)
// The providers the Models page lists, in the host's shape (host/providers.js): the catalog's
// models, served by DeepSeek, whose key is already set. `available` lets the page open instead
// of hiding the Models tab.
const modelsOfProvider = () => MODELS.map(model => ({ id: model.id, ref: model.ref, name: model.name }))
const providersView = () => ({
  available: true,
  providers: [{
    id: 'deepseek', name: 'DeepSeek',
    models: modelsOfProvider(), declaredModels: modelsOfProvider(),
    refreshable: false, removable: false, custom: false,
    key: { configured: true, writable: true },
  }],
  addable: [],
  protocols: ['openai-completions', 'openai-responses', 'anthropic-messages'],
  revision: 1,
})
// Where the team and the Bots work, in the host's shape (host/folders.js): `team` is a path,
// and `folders` are the ones a picker can offer besides it.
const foldersView = () => {
  const team = '~/Anbot/团队'
  const folders = []
  for (const bot of BOTS) {
    for (const dir of [bot.workDir, ...(bot.extraDirs ?? [])]) {
      if (dir && dir !== team && !folders.some(folder => folder.path === dir)) folders.push({ path: dir, title: dir.split('/').at(-1) || dir })
    }
  }
  return { team, picker: null, folders }
}
const patchBot = (id, patch) => { const bot = BOTS.find(one => one.id === id); if (bot) { Object.assign(bot, patch); revision += 1; refresh() } }
const noop = () => {}
const idle = async () => undefined

// Usage of the last 30 days, in the shape the service returns (host/usage.js): hourly rows of
// [hour, owner, model, kind, input, cacheRead, cacheWrite, output, calls]. The numbers are
// examples, laid out so the page's ranges and rankings have something to show.
const USAGE_MODELS = MODELS.map(model => ({ key: `deepseek/${model.ref}`, provider: 'deepseek', model: model.ref, name: model.label }))
const USAGE_KINDS = ['chat', 'group', 'memory', 'compaction']
const pad = value => String(value).padStart(2, '0')
const hourKey = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}`
const usageView = () => {
  const owners = [...BOTS.filter(bot => bot.archived !== true).map(bot => ({ key: bot.id, kind: 'bot', id: bot.id, name: bot.name })), ...ROOMS.map(room => ({ key: `room:${room.id}`, kind: 'room', id: room.id, name: room.name }))]
  const rows = []
  let seed = 7
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const now = Date.now()
  for (let back = 0; back < 30 * 24; back += 1) {
    const key = hourKey(new Date(now - back * 3600000))
    for (let at = 0, calls = back < 24 ? 4 : 2; at < calls; at += 1) {
      const count = 1 + Math.floor(next() * 6)
      const weight = (back < 24 ? 1.6 : 1) * (0.4 + next())
      rows.push([key, Math.floor(next() * owners.length), Math.floor(next() * USAGE_MODELS.length), Math.floor(next() * USAGE_KINDS.length),
        Math.round(2700 * count * weight), Math.round(24000 * count * weight), Math.round(600 * count * weight), Math.round(1200 * count * weight), count])
    }
  }
  return { owners, models: USAGE_MODELS, kinds: USAGE_KINDS, rows: rows.sort((a, b) => (a[0] < b[0] ? -1 : 1)), now: hourKey(new Date(now)), scanning: false }
}

// ---------- the actions the real views call ----------
// Where the real app asks the Host, the prototype answers from its demo data and changes it, so
// the page shows what the app would show after the same click.
const actions = {
  openSession: openView,
  openLeadPage: id => panelInfo.set({ activePanelId: `lead:${id}` }),
  openBotCard: id => panelInfo.set({ activePanelId: `bot:${id}` }),
  openModule: id => panelInfo.set({ activePanelId: `module:${id}` }),
  // From a step of the lead page or a Bot's card: its lead's conversation, about that step or Bot.
  tellAbout: (leadId, proId) => openView(leadId, proId ? `关于${roster.getSnapshot().byId[proId]?.name ?? ''}：` : '关于这一步：'),
  openAccount: () => panelInfo.set({ activePanelId: 'account' }),
  accountName: () => '小林',
  openPalette: () => ui.set(value => ({ ...value, palette: true })),
  closePalette: () => ui.set(value => ({ ...value, palette: false })),
  openSettings: (page = 'overview', id) => ui.set(value => ({ ...value, settings: { page, id } })),
  closeSettings: () => ui.set(value => ({ ...value, settings: null })),
  openNewChat: () => openView(ROSTER.mainBotId),
  selectPanel: id => panelInfo.set({ activePanelId: id }),
  openPlugins: () => panelInfo.set({ activePanelId: 'plugins' }),
  openConnectors: () => ui.set(value => ({ ...value, settings: { page: 'connectors' } })),
  openModels: () => ui.set(value => ({ ...value, settings: { page: 'bot-models' } })),
  openTeamActivity: noop,
  setSurface: noop,
  surfaceMode: () => 'bot',
  isAgentSession: () => false,
  seatAccount: noop,
  hasPlugins: () => true,
  toggleSidebar: noop,
  toggleLeftHidden: () => sidebarPref.set(value => (value === 'hidden' ? 'open' : 'hidden')),
  setSidebarPref: pref => sidebarPref.set(pref),
  setSidebarWidth: width => frame.set(value => ({ ...value, sidebarWidth: width })),
  setLeftDrawer: on => ui.set(value => ({ ...value, leftDrawer: on })),
  setPanelYield: noop,
  holdSettingsLook: () => () => {},
  installUpdate: idle, installDshUpdate: idle, openAppUpdates: idle,
  // The About page asks for a fresh check; the stand-in has nowhere to look, so it only
  // moves the check time the page shows.
  checkUpdate: async () => { update.set(value => ({ ...value, checkedAt: Date.now() })); return true },
  openAgent: noop, newAgentSession: idle, renameAgentSession: idle, endAgentRename: noop, openMenu: noop, openTaskDeck: noop,
  clearUnread: id => ui.set(value => (value.unread[id] ? { ...value, unread: { ...value.unread, [id]: false } } : value)),
  setFlags: async (id, flags) => patchBot(id, flags),
  saveSection: async () => ({}),
  beginSectionRename: id => ui.set(value => ({ ...value, renameSection: id })),
  endSectionRename: () => ui.set(value => ({ ...value, renameSection: undefined })),
  reportError: (error, where) => console.error(`[${where}]`, error),
  notice: sayNotice,
  // Bots
  updateBot: async (id, patch) => patchBot(id, patch),
  duplicateBot: async id => { const bot = BOTS.find(one => one.id === id); const copy = { ...bot, id: `${bot.id}-copy`, name: `${bot.name} 二号`, createdAt: Date.now() }; addBot(copy); return copy },
  deleteBot: async id => { const index = BOTS.findIndex(one => one.id === id); if (index >= 0) BOTS.splice(index, 1); revision += 1; refresh() },
  setMain: async (id, on) => { ROSTER.mainBotIds = on ? [...new Set([...ROSTER.mainBotIds, id])] : ROSTER.mainBotIds.filter(one => one !== id); refresh() },
  refreshModels: idle,
  // The way messages are drawn is one of the look's parts, so the account menu shows it too.
  setPrefs: async patch => { Object.assign(ROSTER.prefs, patch); if (patch.layout) setLook({ mode: patch.layout }); refresh() },
  usage: async () => usageView(),
  // About: the repository is private, so it has no stars to show; there are no diagnostics to read.
  repoStars: async () => 0,
  diagnostics: async () => ({ issuesUrl: 'https://github.com/rml4791lol-lang/Anbot/issues/new', markdown: 'Anbot 桌面端原型：没有可读的诊断。' }),
  folders: async () => foldersView(),
  setTeamWorkspace: async path => ({ team: String(path) }),
  // Models: the provider list and its models, as DSH serves them. Every write answers with
  // the same view, so the page shows its state after a save.
  providers: async () => providersView(),
  providerModels: async () => modelsOfProvider().map(model => ({ id: model.id, name: model.name })),
  saveProviderModels: async () => providersView(),
  setProviderKey: async () => providersView(),
  addProvider: async () => providersView(),
  removeProvider: async () => providersView(),
  // No thinking levels in the demo, so the picker offers none; the tab is off, so the Models
  // page keeps its three parts; and the demo Bots keep no memory to list.
  efforts: async () => undefined,
  deepseekServices: undefined,
  memoryView: async () => ({ entries: [], topics: [] }),
  openMemory: noop,
  // Scheduled tasks
  schedules: async () => schedulesView(),
  // The page asks for the state it wants (`active`), as the real action does.
  schedulePause: async (_sessionId, id, active) => { const task = SCHEDULES.tasks.find(one => one.id === id); if (task) task.status = active ? 'active' : 'paused'; return schedulesView() },
  scheduleDelete: async (_sessionId, id) => { SCHEDULES.tasks = SCHEDULES.tasks.filter(one => one.id !== id); return schedulesView() },
  scheduleCreate: async () => schedulesView(),
  // Plugins
  pluginsList: async () => pluginsView(),
  pluginsCatalogRefresh: async () => pluginsView(),
  pluginsToggle: async (id, enabled) => { const plugin = PLUGINS.plugins.find(one => one.id === id); if (plugin) plugin.enabled = enabled; return { view: pluginsView() } },
  pluginsInstall: async ({ id }) => { const plugin = PLUGINS.plugins.find(one => one.id === id); if (plugin) { plugin.installed = true; plugin.enabled = true } return { view: pluginsView() } },
  pluginsRemove: async id => { const plugin = PLUGINS.plugins.find(one => one.id === id); if (plugin) { plugin.installed = false; plugin.enabled = false } return { view: pluginsView() } },
  pluginsUpdate: async id => ({ view: pluginsView() }),
  pluginsRetry: async () => ({ view: pluginsView() }),
  pluginsSlotSet: async () => ({ view: pluginsView() }),
  pluginsSourceSave: async () => ({ view: pluginsView() }), pluginsSourceRemove: async () => ({ view: pluginsView() }),
  pluginsCustomSave: async () => ({ view: pluginsView() }), pluginsBotToggle: async () => ({ view: pluginsView() }),
  // The phone
  phoneSet: async patch => { Object.assign(PHONE, patch); if (PHONE.on && PHONE.status !== 'online') PHONE.status = 'online'; if (!PHONE.on) PHONE.pairing = null; refresh(); return true },
  phonePair: async () => { PHONE.pairing = { uri: 'anbot-pair://demo/7F2K', expiresAt: Date.now() + 10 * 60000 }; refresh() },
  phonePairCancel: async () => { PHONE.pairing = null; refresh() },
  phoneRemove: async id => { PHONE.phones = PHONE.phones.filter(one => one.id !== id); refresh() },
}
// An action the real pages look for and the host does not have is reported once, and reads as
// absent, which is how a page hides what this host cannot do.
const absent = new Set()
const given = new Proxy(actions, { get(target, name) {
  if (typeof name === 'string' && !(name in target) && !absent.has(name)) { absent.add(name); console.info('[prototype] no stand-in for action:', name) }
  return target[name]
} })

// ---------- the conversation, until the real one is wired ----------
function Thread() {
  const { id, draft } = useSrc(view)
  const snapshot = useRoster(value => value)
  useSrc(chat)
  const busy = useSrc(typing, set => set.has(id))
  const who = snapshot.byId[id] ?? snapshot.roomsById[id]
  const turns = threads.get(id) ?? []
  const end = useRef(null)
  const count = turns.length + (busy ? 1 : 0)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [id, count])
  const send = event => {
    event.preventDefault()
    const input = event.currentTarget.elements.text
    const text = input.value.trim()
    if (text === '') return
    input.value = ''
    say(id, text)
  }
  const isAnbot = id === ROSTER.mainBotId
  const isLead = snapshot.mainBotIds.includes(id) && !isAnbot
  // Flat: no bubbles; a Bot's turn starts with its face, as in the plugin's flat layout.
  const flat = useLook(value => value.mode) === 'flat'
  return h('div', { className: flat ? 'proto-chat proto-flat' : 'proto-chat' },
    h('header', { className: 'proto-chat-head' },
      who?.members ? h(RoomAvatar, { room: who, roster: snapshot, size: 28 }) : h(BotAvatar, { bot: who, size: 28 }),
      h('b', null, who?.name ?? ''),
      h('span', null, who?.role ?? (who?.members ? t('Group chat') : '')),
      isLead ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => actions.openLeadPage(id) }, t('What it is doing')) : null),
    h('div', { className: 'proto-thread' }, turns.map((turn, index) => turn.proposal
      ? h(Proposal, { key: turn.proposal.key, proposal: turn.proposal, roster: snapshot,
        onAgree: proposal => {
          // A name the team already has is not used twice; the person is told, and the card stays.
          if (BOTS.some(bot => bot.name === proposal.name)) return sayNotice(t('{name} is already on the team', { name: proposal.name }))
          const record = botFromProposal(proposal); addBot(record); replaceProposal(id, proposal.key, { ...proposal, state: 'created', botId: record.id })
        },
        onRevise: (proposal, text) => replaceProposal(id, proposal.key, reviseProposal(proposal, text, snapshot)),
        onDrop: proposal => replaceProposal(id, proposal.key, { ...proposal, state: 'dropped' }),
        onOpenBot: botId => actions.openBotCard(botId) })
      : h('div', { key: index, className: `proto-turn ${turn.who}` },
        flat && turn.who === 'bot' && who && !who.members ? h('span', { className: 'proto-turn-face' }, h(BotAvatar, { bot: who, size: 28, badge: false, live: false })) : null,
        h('p', null, turn.text),
        turn.open ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm proto-turn-open', onClick: () => actions.selectPanel(turn.open) }, turn.openLabel) : null)),
      busy ? h('div', { className: 'proto-turn bot' }, h('p', { className: 'proto-typing', 'aria-label': t('Writing…') }, h('i'), h('i'), h('i'))) : null,
      h('div', { ref: end })),
    isAnbot ? h('div', { className: 'proto-chips' }, [
      ['Add a Bot', '帮我做一个盯竞品更新的 bot'],
      ['I want to post on Douyin', '我想把书单视频发到抖音和小红书'],
      ['What is everyone doing', '大家现在都在做什么？'],
    ].map(([label, text]) => h('button', { key: label, type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => say(id, text) }, t(label)))) : null,
    h('form', { className: 'proto-composer', onSubmit: send },
      h('input', { key: `${id}:${draft}`, name: 'text', defaultValue: draft, placeholder: t('Message {name}', { name: who?.name ?? '' }), 'aria-label': t('Message {name}', { name: who?.name ?? '' }), autoComplete: 'off' })))
}

// ---------- the main area ----------
function Main({ panel, snapshot, mods }) {
  const [kind, id] = (panel ?? '').split(':')
  if (panel === 'dex') return h(DexView)
  if (panel === 'workbench') return h(WorkbenchView, { modules: mods, roster: snapshot, onOpen: module => actions.openModule(module.id), onToggle: module => setModule(module.id, true) })
  if (kind === 'module') {
    const module = mods.find(one => one.id === id)
    if (!module) return h(Thread)
    if (id === 'desk') return h(DeskView, { onOpen: page => actions.selectPanel(page), start: openArgs.get('open') ?? '' })
    const tool = id === 'files' ? h(FilesTool) : id === 'notes' ? h(NotesTool, { roster: snapshot }) : null
    const work = id === 'files' ? [['12-04 06:12', 'bot-keeper', '巡了一遍：3 个文件不在位', false], ['12-04 03:50', 'bot-keeper', '把 2 个封面放回了「源」', true], ['12-03 21:04', 'bot-keeper', '内容下新建「书单视频/发布」', true]]
      : id === 'notes' ? [['12-04 07:00', 'bot-gardener', '合并了 4 条记忆，没有冲突', true], ['12-03 16:20', 'bot-gardener', '记下你的规矩：新排的内容先给你看', true]] : undefined
    const settings = id === 'files' ? [['12-01', 'you', '不在位的文件每天 06:00 报一次', true], ['11-28', 'bot-keeper', '提出：封面统一放「源」，先问过你', true]]
      : id === 'notes' ? [['11-28', 'you', '你的规矩永远排在经验前面', true]] : undefined
    return h(ModulePage, { module, roster: snapshot, onBack: () => actions.selectPanel('workbench'), onToggle: target => (target ? setModule(target.id, true) : actions.selectPanel('workbench')), onTell: leadId => leadId && openView(leadId, ''), tool, work, settings })
  }
  if (kind === 'lead') return h(LeadView, { leadId: id, roster: snapshot, routes: routesOf(GOALS, id, DEMO_OFFERS), demo: true,
    onTalk: leadId => actions.openSession(leadId), onTell: actions.tellAbout, onDex: () => actions.selectPanel('dex') })
  if (kind === 'bot') return h(BotCard, { botId: id, saying: threads.get(id)?.at(-1)?.text ?? '', roster: snapshot, goals: GOALS, actions: given, run: promise => Promise.resolve(promise).then(() => true, () => false),
    onTell: actions.tellAbout, onDex: () => actions.selectPanel('dex'), onArchive: setArchived })
  if (kind === 'schedules' || kind === 'plugins' || kind === 'phone') return h(RealPage, { id: kind, roster: snapshot, actions: given })
  if (kind === 'account') return h(MePage, { name: '小林', onSettings: () => actions.openSettings('overview') })
  return h(Thread)
}

// The address a check can open on: #page=lead:bot-chef, #page=module:desk&open=accounts,
// #settings=plugins, #page=bot:bot-painter.
const args = new URLSearchParams(location.hash.replace(/^#/, ''))
if (args.get('page')) panelInfo.set({ activePanelId: args.get('page') })
if (args.get('settings')) ui.set(value => ({ ...value, settings: { page: args.get('settings'), id: args.get('id') ?? undefined } }))
const openArgs = args

export function App() {
  const panel = usePanelInfo(info => info.activePanelId)
  const snapshot = useRoster(value => value)
  const mods = useSrc(modules)
  const pref = useSidebarPref(value => value)
  const width = useFrame(value => value.sidebarWidth)
  const viewport = useFrame(value => value.viewport)
  const drawer = useUi(value => value.leftDrawer === true)
  const settings = useUi(value => value.settings)
  const palette = useUi(value => value.palette === true)
  const said = useSrc(notice)
  const layout = frameLayout({ viewport, sidebarWidth: width, pref, drawer, panel: null })
  const pushed = layout.left === 'open' ? width : layout.left === 'hidden' ? 0 : layout.column
  useEffect(() => { if (!said) return undefined; const timer = setTimeout(() => notice.set(null), 2600); return () => clearTimeout(timer) }, [said])
  const pick = (id, kind) => {
    if (kind === 'page') return actions.selectPanel(id)
    if (kind === 'module') return actions.openModule(id.slice(7))
    if (kind === 'room') return openView(id)
    const bot = snapshot.byId[id]
    if (bot && id !== snapshot.mainBotId && snapshot.mainBotIds.includes(id) && bot.archived !== true) return actions.openLeadPage(id)
    return actions.openBotCard(id)
  }
  return h(Fragment, null,
    h('div', { className: 'proto-main', style: { marginLeft: `${pushed}px` } }, h(Main, { panel, snapshot, mods })),
    h(TeamSidebar, {
      wide: true, actions: given, useRoster, useUi, useSessions, useRegistry, useFrame, useSidebarPref, usePanelInfo,
      useBotCompletions, useSessionStatus, useSessionRetainInfo, useActivity, useWork, useComputer, useUpdate,
    }),
    said ? h('div', { className: 'bt-notice', role: 'status' }, said.text) : null,
    palette ? h(Palette, { roster: snapshot, modules: mods, onPick: pick, onClose: actions.closePalette }) : null,
    settings ? h(SettingsDialog, { page: settings.page, id: settings.id, roster: snapshot, actions: given, useUpdate, leaving: false,
      dsh: { sections: [], items: [], renderSlot: (_name, _props, options) => options?.fallback ?? null } }) : null)
}

// The interface strings the prototype adds to the plugin's own dictionary.
export const PROTO_TEXT = {
  zh: {
    Workbench: '工作台', Automation: '自动化', Leads: '负责人', 'Anbot direct': 'Anbot 直属', 'Group chats': '群聊', Archived: '已归档',
    'Mobile remote': '移动端远程控制', 'Managed by several leads': '由多个负责人管理',
    'Expand {name}': '展开{name}', 'Collapse {name}': '收起{name}',
    'What {name} is doing': '{name} 在做的事', '{routes} routes · {steps} steps · {done} done': '{routes} 条路径 · {steps} 步 · {done} 步完成',
    '{routes} routes': '{routes} 条路径', '{done}/{steps} done': '完成 {done}/{steps}', '{count} working': '{count} 步在做', '{count} blocked': '{count} 处卡住',
    'The star map of {name}: {count} routes': '{name}的星图：{count} 条路径', 'assigned to {name}': '交给{name}',
    'Waiting for review': '等验收', 'Can evolve': '可进化', 'To do': '待做',
    'Waiting for review · Can evolve': '等验收 · 可进化', 'How the map is shown': '星图的看法', 'Talk to {name}': '和{name}对话',
    'Demo data. Routes, steps and evidence are examples.': '演示数据：路径、步骤和证据都是示例。',
    'Drag to rotate · scroll to zoom · click a star': '拖动旋转 · 滚轮缩放 · 点一颗星', 'Reset view': '复位视角',
    'The steps of {name}': '{name}的步骤', Route: '路径', Step: '步骤', Who: '谁在做', Status: '状态',
    'Step details': '步骤详情', 'One step': '一步', 'How it is judged': '做法', 'See all {count}': '看全部 {count} 条', 'No evidence yet.': '还没有证据。',
    'Blocked on: {reason}': '卡在：{reason}', 'Passed: {text}': '通过时的结论：{text}', 'Tell {name}': '告诉{name}', 'Choose a branch in the dex': '去图鉴选分支',
    // 工作台 and the module pages
    'Open {name}': '打开{name}', 'Not on yet': '还没启用', 'No Bot yet': '还没有 Bot', Open: '打开', 'Not available yet': '还不能启用', 'Turn on': '启用',
    '{on} on · {off} can be turned on': '{on} 个在用 · {off} 个可以启用', 'Where this page is': '这一页在哪', 'The tool': '工具',
    'This tool is not drawn yet. It will have:': '这个工具还没画。它会有：', 'This module is off. Turning it on gives its Bots their first task.': '这个模块没开。开了以后，名下的 Bot 会接第一单活。',
    'What the Bots did': 'Bot 做了什么', 'Settings · one record': '设置记录（只有一份）', 'Nothing yet.': '还没有。',
    'You': '你', 'Not in place': '不在位', 'Everything is in place.': '都在位。', 'in {where} now · its place is {place}': '现在在{where} · 该放{place}',
    '{name} is back in {place}': '{name} 已放回 {place}', 'The rules': '规矩', 'One kind of file, one place.': '一类文件，一个位置。',
    'A Bot never deletes: it names what is out of place and puts it back when asked.': 'Bot 不删东西：不在位的它报出来，你说了才归位。', 'What it is not sure about, it asks first.': '拿不准的，先问你。',
    'Kinds of notes': '笔记的分类', All: '全部', 'Your rules': '你的规矩', Experience: '经验', References: '资料', 'Search the notes': '搜笔记', 'No note matches.': '没有对应的笔记。',
    // The Bot card
    Recent: '近况', Settings: '设置', 'What is shown': '看哪一块', 'What it is doing': '在做的事', 'Nothing assigned.': '没有派给它的活。',
    'No task yet. Its lead gives it a first small one.': '还没有任务。负责人会先派一单小的。', 'No evidence yet. Until there is some, its grade stays {grade}.': '还没有证据。有证据以前，品级停在 {grade}。',
    'Its own words': '它说的话', 'Archived: it takes no new work, and everything it did stays.': '已归档：不接新活，做过的都留着。', Restore: '恢复',    'Managed by several leads: {names}': '由几个负责人一起管：{names}', 'managed by {names}': '{names} 管', 'See it in the dex': '在图鉴里看',
    'Archive it?': '归档它？', Archive: '归档',
    'A new Bot, as Anbot would set it up': '一个新 Bot，Anbot 的安排', 'I would set it up like this': '我打算这样安排', Name: '名字', Does: '做什么', 'Does not': '不做什么',
    Lead: '归谁管', 'What counts as done': '怎么算做好', Why: '为什么', 'Yours to decide': '要你定的', 'A working folder of its own': '给它一个自己的文件夹',
    '{what}: {value}': '{what}：{value}', 'What should change? For example: call it 顺风耳, put it under 厨师': '哪里要改？比如：叫顺风耳，归厨师管', 'What should change': '哪里要改',
    Send: '发送', Agree: '同意', 'Change something': '改一下', 'All right, not for now.': '好，先不建。', 'See it': '去看看',
    '{name} is on the team now, under {lead}.': '{name} 进团队了，归{lead}管。', 'Just turned on · {names} takes its first task': '刚启用 · {names} 在接第一单活',
    // Search, the person's page, the real pages
    Search: '搜索', Page: '页面', Module: '模块', Bot: 'Bot', 'Search Bots, modules and pages': '搜 Bot、模块和页面', 'Nothing matches.': '没有找到。',
    'This is you. Anbot reads these rules before it acts.': '这是你。Anbot 做事之前先读这些。', 'Only you can': '只能你做的', 'The rest': '其它',
    'Show me a few of what is scheduled before it goes out': '新排的内容先给我看几条', 'New pieces wait for a look until you let them go.': '排好的先等你过目，你放了才发。',
    'Ask before spending money': '花钱的事先问我', 'Anything that costs, or signs up somewhere, waits for you.': '要花钱、要注册的，都等你点头。',
    'A new Bot is proposed, never made on the spot': '建 Bot 先给方案，不当场建', 'Anbot sorts it out and you agree.': 'Anbot 整理好，你同意了才建。',
    'Signing in by a code only you can scan': '扫码登录', 'The windows only a person can click on a platform': '平台上只有人能点的弹窗', 'A new working folder, a new lead, an outside account': '新的工作文件夹、新的负责人、外面的账号',
    'Language, look, models, connections and updates.': '语言、外观、模型、连接和更新。',
    'Anbot and the leads keep these, and they run on time. You can pause one, drop it, or ask its lead.': '这些是 Anbot 和负责人定的活，到点自己跑。你可以暂停、删掉，或让负责人改。',
    Phone: '手机', 'Writing…': '在写…',
    'Add a Bot': '加一个 Bot', 'I want to post on Douyin': '我要发抖音', 'What is everyone doing': '大家都在做什么', 'Open the publishing desk': '打开发布台', Anbot: 'Anbot',
    // The account menu
    'Interface language': '界面语言', 'Interface theme': '界面主题', 'Interface mode': '界面模式', 'Interface size': '界面缩放',
    'Dark theme': '深色', 'Light theme': '浅色', 'Copy the team folder': '复制团队文件夹的位置', 'Copied: {path}': '已复制：{path}',
    '{name} is already on the team': '{name} 已经在团队里了',
  },
}

export { BOTS }
