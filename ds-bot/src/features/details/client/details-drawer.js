import { createElement as h, Fragment, useEffect, useRef, useState } from 'react'
import { useFeature, FeatureOff } from '../../../client/features.js'
import { isMainOf } from '../../reply-view/client.sources.js'
import { HEADER, currentPart, runStatsOf, stripHeader, usageOf } from '../../../client/text.js'
import { PlusIcon, ShareIcon, CloseIcon, ChevronLeftIcon, GearIcon } from '../../../client/icons.js'
import { botState, BotMark, BotAvatar } from '../../../client/mark.js'
import { GlobeIcon, Favicon, PanelMenu, menuItemFor } from '../../ui-kit/client.panel-parts.js'
import { drawerMenuKeys } from '../../side-chat/client.side-model.js'
import { useEscape } from '../../../client/overlay-hooks.js'
import { BotSettingsForm, InlineText } from '../../bot-settings/client.bot-settings.js'
import { GroupSettingsForm, GroupTodos, ROOM_MODES, roomSubtitle, shownMode } from '../../team/client.group-settings.js'
import { ModelMenu, modelOf } from '../../models/client.model-menu.js'
import { AdvisorSection } from '../../advisor/client.advisor.js'
import { FolderMenu } from '../../files/client.folder-menu.js'
import { MemoryRow } from '../../memory/client.memory-panel.js'
import { ScheduleSummary } from '../../schedules/client.schedules.js'
import { useGlide, useMorph } from '../../../client/motion.js'
import { MemberApprovals, MemberState, StopMemberWork, StopRoomWork, useMemberWork, workState } from '../../team-board/client.member-status.js'
import { canSetGoal, goalView, hasGoalAdmin } from '../../goals/client.goal.js'
import { PermissionPicker, presetDanger, presetName } from '../../approvals/client.permission-picker.js'
import { TaskBoard } from '../../tasks/client.task-board.js'
import { DetailsTaskList, isActiveTask, tasksForChat } from '../../tasks/client.bot-tasks.js'
import { WorkOrderDetail, WorkOrderList } from '../../../client/work-orders.js'
import { BotConnectors } from '../../connectors/client.connectors.js'
import { ComputerView } from '../../computer/client.computer.js'
import { BotXRay } from './bot-xray.js'
import { BotSpecEditor } from './bot-spec-editor.js'
import { BotContractEditor } from './bot-contract-editor.js'
import { BotWorktree } from './bot-worktree.js'
import { BotRuntime } from './bot-runtime.js'
import { t } from '../../../client/i18n.js'

function transcriptOf(list, id, name, hiddenTurns = []) {
  const outline = list.projectionsBySession?.[id]?.values?.turnOutline ?? list.byId[id]?.projectionValues?.turnOutline
  if (!Array.isArray(outline)) return ''
  const lines = []
  for (const entry of outline) {
    if (hiddenTurns.includes(entry.turn)) continue
    if (entry.prompt && !HEADER.test(entry.prompt)) lines.push(`**${t('You')}:** ${entry.prompt.trim()}`)
    if (entry.response) lines.push(`**${name}:** ${stripHeader(entry.response).trim()}`)
  }
  return lines.join('\n\n')
}

const TAB_LABELS = { details: 'Details', xray: 'X-Ray', tasks: 'Tasks', browser: 'Browser', computer: 'Computer' }

const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } }
const shortUrl = url => String(url ?? '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '')
const EMPTY_TABS = { ids: [], active: null }

// The Bot's permission preset, from the presets DeepSeek Harness offers.
function PermissionRow({ bot, roster, actions, run }) {
  const catalog = roster.permissions
  if (!catalog?.options?.length) return null
  return h('div', { className: 'bt-drawer-permission' },
    h('div', { className: 'bt-section-title' }, t('Permissions')),
    // A Bot without its own preset may run on another one set in DSH, so its first pick always applies.
    h(PermissionPicker, { catalog, saved: bot.permission ?? catalog.defaultPreset, repick: bot.permission === undefined, onPick: permission => run(actions.updateBot(bot.id, { permission })) }))
}

// The current part's turns, speed, cache hits and context, refreshed when a turn starts or ends.
export function RunStats({ bot, part, running, actions }) {
  const scope = `${bot.id}:${part ?? ''}`
  const [read, setRead] = useState(null)
  useEffect(() => {
    if (!actions.runStats) return undefined
    let current = true
    actions.runStats(bot.id, part).then(
      (values) => { if (current) setRead({ scope, values }) },
      // The line stays as it was until the next read works.
      () => {},
    )
    return () => { current = false }
  }, [scope, bot.id, part, running, actions])
  const shown = runStatsOf(read?.scope === scope ? read.values : null)
  if (shown.length === 0) return null
  return h('div', { className: 'bt-run-stats' },
    shown.map((entry, index) => h(Fragment, { key: entry.key },
      index > 0 ? h('span', { className: 'bt-run-sep', 'aria-hidden': true }, '·') : null,
      h('span', { title: entry.title }, entry.text))))
}

// The Bot's browser inside the details page: its tabs as small window cards in the
// desktop apps, a pointer there on web.
function BrowserCards({ bot, sessionId, roster, actions, useBrowserTabs, useBrowserPages }) {
  const state = useBrowserTabs(map => map[bot.id] ?? EMPTY_TABS)
  const pages = useBrowserPages(map => map)
  useEffect(() => { actions.browserEnsure?.(bot.id) }, [bot.id])
  if (roster.browser !== true || !actions.browserShow) {
    return h('div', { className: 'bt-muted' }, t('The browser is in DSH Desktop and the Anbot app.'))
  }
  if (state.ids.length === 0) {
    return h('div', { className: 'bt-browser-empty-mark' },
      h(BotMark, { bot, size: 40, state: 'idle', live: true }),
      h('div', { className: 'bt-browser-empty-title' }, t("{name}'s browser", { name: bot.name })),
      h('div', { className: 'bt-muted' }, t('Open a page here and {name} can read it with you. Logins and cookies stay with {name}; other Bots never see them.', { name: bot.name })),
      h('button', { type: 'button', className: 'bt-browser-retry', onClick: () => actions.openBrowser(sessionId) }, t('Open browser')))
  }
  return h('div', { className: 'bt-bcards' },
    state.ids.map((tabId, index) => {
      const page = pages[tabId] ?? {}
      const label = page.title || shortUrl(page.url) || t('New tab')
      return h('div', { key: tabId, className: 'bt-bcard', 'data-active': state.active === tabId || undefined, style: { animationDelay: `${index * 30}ms` } },
        h('button', { type: 'button', className: 'bt-bcard-shot', 'aria-label': t('Open {title}', { title: label }), title: page.url, onClick: () => actions.browserPick(sessionId, tabId) },
          page.excerpt
            ? h('span', { className: 'bt-bcard-preview' },
                h('span', { className: 'bt-bcard-ptitle' }, label),
                h('span', { className: 'bt-bcard-excerpt' }, page.excerpt))
            : h('span', { className: 'bt-bcard-blank' }, h(GlobeIcon), h('span', null, label))),
        h('button', {
          type: 'button', className: 'bt-bcard-x', 'aria-label': t('Close tab'), title: t('Close tab'),
          onClick: () => { void actions.browserCloseTab(bot.id, tabId) },
        }, '×'),
        h('div', { className: 'bt-bcard-row' },
          h(Favicon, { src: page.favicon, className: 'bt-bcard-fav' }),
          h('span', { className: 'bt-bcard-title' }, label),
          page.url ? h('span', { className: 'bt-bcard-host' }, hostOf(page.url)) : null))
    }),
    h('button', { type: 'button', className: 'bt-bcard-new', style: { animationDelay: `${state.ids.length * 30}ms` }, onClick: () => actions.browserNewTab(sessionId) }, h(PlusIcon), t('New tab')))
}

// A saved value shows as soon as it is typed and until the host has answered, so the
// old text does not flash back between the blur and the roster update. `save` returns
// the promise of the save.
function useSaved(value, save) {
  const [pending, setPending] = useState(null)
  const commit = (next) => {
    setPending({ next })
    return Promise.resolve(save(next)).then(
      (ok) => { setPending(null); return ok },
      () => { setPending(null); return false },
    )
  }
  return [pending ? pending.next : value, commit]
}

// The Bot's label under its name, a field that reads as plain text until it is hovered.
function BotLabel({ bot, actions, run }) {
  const [role, save] = useSaved(bot.role ?? '', next => run(actions.updateBot(bot.id, { role: next })))
  return h(InlineText, { label: t('Label'), value: role, placeholder: t('Add a label'), maxLength: 24, className: 'bt-drawer-role-input', onSave: save })
}

// About: a Bot's instructions or a group's notice in the overview, folded to five lines.
// With `onSave` the Bot's text is edited in place: a click turns it into a field, and an
// empty one is a field already.
// Preset intros written in English (e.g. the Lead preset) are shown in Chinese; the stored text is untouched.
const INTRO_ZH = [
  ['Inspect the installed local agents and choose from observed capability, sign-in and task fit. Give each worker an isolated worktree or non-overlapping files, a self-contained goal, constraints and acceptance. Integrate returned diffs only after checking the evidence and conflicts.',
    '先查看已安装的本地智能体，按实际能力、登录状态和任务是否合适来挑选。给每个执行者一个独立的工作区或不重叠的文件，并写清目标、限制和验收标准。只有核对过证据和冲突后，才合并返回的改动。'],
  ['Acceptance criteria:', '验收标准：'],
  ['Every worker returns a diff or artifact plus checks, conflicts are resolved deliberately, and one integrated check verifies the combined result.',
    '每个执行者都要交回改动或成果，并附上检查结果；冲突要有意处理，最后用一次整体检查验证合并结果。'],
  ['Expected output:', '预期产出：'],
  ['Ownership map, exact handoffs, returned evidence, integrated diff and checks, and any unresolved overlap.',
    '分工说明、明确的交接、返回的证据、合并后的改动与检查，以及仍未解决的重叠。'],
]
function introInChinese(text) {
  let out = text
  for (const [en, zh] of INTRO_ZH) out = out.split(en).join(zh)
  return out
}

function About({ text, title = 'About', label, placeholder, onSave }) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [shown, save] = useSaved(text, next => onSave(next))
  const display = introInChinese(shown)
  const long = display.split('\n').length > 5 || display.length > 240
  const body = useRef(null)
  useMorph(body, open)
  const field = onSave !== undefined && (editing || shown === '')
  // A click that ends a text selection is a copy, not an edit.
  const edit = () => { if (!window.getSelection?.()?.toString()) setEditing(true) }
  return h('div', null,
    h('div', { className: 'bt-section-title' }, t(title)),
    field
      ? h(InlineText, { label, value: shown, multiline: true, placeholder, autoFocus: editing, className: 'bt-input bt-input-area', onSave: save, onDone: () => setEditing(false) })
      : h('div', {
          ref: body, className: 'bt-about', 'data-open': open || undefined,
          ...(onSave ? { role: 'button', tabIndex: 0, title: t('Edit'), 'data-editable': '', onClick: edit, onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setEditing(true) } } } : {}),
        }, display),
    long && !field ? h('button', { type: 'button', className: 'bt-more', onClick: () => setOpen(value => !value) }, open ? t('Show less') : t('Show more')) : null)
}

// A group's face in its details: its first members side by side, each on a disc that
// cuts into the one before, and how many more there are.
const PILE_MAX = 4
function MemberPile({ room, roster }) {
  const members = room.members.map(id => roster.byId[id]).filter(Boolean)
  const shown = members.length > PILE_MAX ? members.slice(0, PILE_MAX - 1) : members
  const more = members.length - shown.length
  return h('span', { className: 'bt-pile', 'aria-hidden': true },
    shown.map((bot, index) => h('span', { key: bot.id, className: 'bt-pile-face', style: { animationDelay: `${index * 40}ms` } }, h(BotMark, { bot, size: 44, live: true }))),
    more > 0 ? h('span', { key: 'more', className: 'bt-pile-face bt-pile-more', style: { animationDelay: `${shown.length * 40}ms` } }, `+${more}`) : null)
}

const markOf = entry => (entry?.state === 'ask' ? 'alert' : entry?.state === 'work' ? workState(entry.doing) : 'idle')

// One member: its mark, name and what it is doing on one surface that opens its chat;
// Stop beside it while it works here, and the approvals it waits on below.
function MemberRow({ member, entry, room, roster, actions }) {
  return h('div', { role: 'listitem', className: 'bt-member' },
    h('div', { className: 'bt-member-row' },
      h('button', { type: 'button', className: 'bt-member-open', title: t("Open {name}'s chat", { name: member.name }), onClick: () => actions.openSession(member.id) },
        h(BotMark, { bot: member, size: 32, state: markOf(entry) }),
        h('span', { className: 'bt-member-text' },
          h('span', { className: 'bt-member-line' },
            h('span', { className: 'bt-member-name' }, member.name),
            room.admin === member.id ? h('span', { className: 'bt-tag' }, t('Admin')) : null),
          h(MemberState, { entry, bot: member, room, roster }))),
      h(StopMemberWork, { entry, bot: member, room, actions })),
    h(MemberApprovals, { entry, bot: member, actions }))
}

// A group's overview: what members read, who is in it, who answers, and what it
// remembers. Changes are made in its settings.
function GroupOverview({ room, roster, actions, usage, useWork, useComputer, openSettings }) {
  const members = room.members.map(id => roster.byId[id]).filter(Boolean)
  const { entries } = useMemberWork(room, useWork, useComputer)
  return [
    room.notice
      ? h(About, { key: 'notice', title: 'Notice', text: room.notice })
      : h('button', { key: 'notice', type: 'button', className: 'bt-more', onClick: openSettings }, t('Add a notice in group settings')),
    h(GroupTodos, { key: 'todos', room, actions }),
    h('div', { key: 'members' },
      h('div', { className: 'bt-members-head' },
        h('div', { className: 'bt-section-title' }, t('Members · {count}', { count: members.length })),
        h(StopRoomWork, { room, entries, actions })),
      h('div', { className: 'bt-members', role: 'list' }, members.map(member => h(MemberRow, {
        key: member.id, member, entry: entries.find(item => item.id === member.id), room, roster, actions,
      })))),
    h('div', { key: 'tasks' }, h(TaskBoard, { room, roster, actions })),
    h('div', { key: 'goal' }, h('div', { className: 'bt-section-title' }, t('Goal')),
      h('div', { className: 'bt-kv' },
        room.goal
          ? [h('span', { key: 't' }, room.goal.title, ' ', h('span', { className: 'bt-note' }, goalView(room.goal, { roster })?.barLabel ?? '')),
            h('button', {
              key: 's', type: 'button', className: 'bt-soft bt-soft-sm',
              onClick: () => {
                actions.toggleGoal(room.id)
                // On a narrow layout the panel is a drawer over the header: leave it.
                if (typeof document !== 'undefined' && document.querySelector('[data-rightbar-fullscreen]')) actions.closeOverlay()
              },
            }, t('Show'))]
          : h('button', {
            type: 'button', className: 'bt-soft bt-soft-sm', disabled: !canSetGoal(room, roster),
            title: hasGoalAdmin(room, roster) ? undefined : t('This group has no admin'),
            onClick: () => actions.composeGoal(room.id),
          }, t('Set a goal')))),
    h('div', { key: 'mode' }, h('div', { className: 'bt-section-title' }, t('Who answers')),
      h('div', { className: 'bt-kv' }, h('span', null, t(ROOM_MODES.find(([id]) => id === shownMode(room, roster))?.[1] ?? 'Everyone')))),
    room.permission ? h('div', { key: 'permission' }, h('div', { className: 'bt-section-title' }, t('Permissions')),
      h('div', { className: 'bt-kv' }, h('span', { className: presetDanger(room.permission) ? 'bt-perm-danger' : undefined }, presetName(room.permission, roster.permissions)))) : null,
    roster.memory === false ? null : h(MemoryRow, { key: 'memory', owner: { id: room.id, name: room.name, group: true }, actions }),
    usage ? h('div', { key: 'usage' }, h('div', { className: 'bt-section-title' }, t('Usage')),
      h('div', { className: 'bt-kv' }, h('span', null, room.name), h('span', null, usage))) : null,
  ]
}

function DetailsDrawerInner({ sessionId, startRenaming, startTab, hasStrip, roster, actions, useSessions, useSessionStatus, useActivity, useWork, useBrowserTabs, useBrowserPages, useComputer }) {
  // A Bot's own chat is found by id, like the Sessions the roster maps to the Bot (an
  // earlier part, a background task); they read from where the chat is now. A Session that
  // only carries the Bot does not map to it: one marked since the Bot could be recorded on
  // a Session, or a group member's listed by its room. The panel is that Bot's for it and
  // reads from the Session itself.
  const markedBotId = useSessions(list => list.byId?.[sessionId]?.projectionValues?.anbotBot?.botId)
  const mapped = roster.byId[sessionId]
  const carried = mapped === undefined ? roster.byId[markedBotId ?? roster.memberBotOf?.[sessionId] ?? ''] : undefined
  const owner = mapped ?? carried
  const part = carried !== undefined ? sessionId : owner === undefined ? sessionId : currentPart(owner)
  const isMainBot = isMainOf(roster, owner?.id)
  const [tab, setTab] = useState(
    startTab === 'tasks' ? 'tasks'
      : startTab === 'xray' && owner ? 'xray'
      : startTab === 'computer' && owner && roster.computer?.enabled === true ? 'computer'
      : startTab === 'browser' && owner ? 'browser'
      : 'details',
  )
  const room = roster.roomsById[sessionId]
  // The info pane swaps its overview for the Bot or group settings view in place.
  const [view, setView] = useState(startTab === 'settings' && (owner || room) ? 'settings' : 'overview')
  const [editing, setEditing] = useState(Boolean(startRenaming && (roster.byId[sessionId] || roster.roomsById[sessionId])))
  const [draftName, setDraftName] = useState(roster.byId[sessionId]?.name ?? (roster.roomsById[sessionId]?.named ? roster.roomsById[sessionId].name : ''))
  const cancellingRename = useRef(false)
  const cancelRename = () => { cancellingRename.current = true; setEditing(false) }
  useEscape(cancelRename, editing)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const bot = owner
  const chatTasks = bot || room ? tasksForChat({ bot, room, roster }) : []
  const activeTaskCount = chatTasks.filter(isActiveTask).length
  // The finished work orders of the Bot whose drawer is open: the tickets it was
  // handed and the ones it handed on.
  const botId = bot?.id
  const [orders, setOrders] = useState([])
  const [ordersOf, setOrdersOf] = useState(null)
  const [order, setOrder] = useState(null)
  useEffect(() => {
    if (botId === undefined || typeof actions.workOrders !== 'function') return undefined
    let current = true
    setOrders([])
    void Promise.resolve(actions.workOrders(botId)).then(
      (list) => { if (current) { setOrders(Array.isArray(list) ? list : []); setOrdersOf(botId) } },
      () => { if (current) { setOrders([]); setOrdersOf(botId) } },
    )
    return () => { current = false }
  }, [botId, actions])
  // The orders of the Bot whose drawer is open are still on their way.
  const ordersLoading = botId !== undefined && ordersOf !== botId
  // One work order at a time, with the whole of its ask and its result.
  const openOrder = row => {
    setOrder({ ...row, loading: true })
    void Promise.resolve(actions.workOrder?.(botId, row.id)).then(
      (detail) => { if (detail !== undefined && detail !== null) setOrder(detail) },
      () => { setOrder(current => (current === null ? null : { ...current, loading: false })) },
    )
  }
  // The steps of a work order that ran in a background task are in that task's reader.
  const openOrderTask = row => actions.openTask?.(sessionId, row.to?.id ?? botId, row.taskId)
  // Tab sets: Tasks appears as its own clean tab only when this chat has background
  // tasks or the Bot has finished work orders; a Bot keeps X-Ray and Browser, and
  // Computer while the computer is on.
  const tabs = [
    'details',
    ...(chatTasks.length > 0 || orders.length > 0 || (ordersLoading && tab === 'tasks') ? ['tasks'] : []),
    ...(bot ? ['xray'] : []),
    ...(bot ? ['browser'] : []),
    ...(bot && roster.computer?.enabled === true ? ['computer'] : []),
  ]
  const activeTab = tabs.includes(tab) ? tab : 'details'
  const glide = useGlide(`${activeTab}:${tabs.join(',')}`)
  // The settings view comes in from the right and the overview back from the left; a
  // new tab clears from a blur. The first view arrives with the panel.
  const last = useRef({ view, tab: activeTab, move: undefined })
  if (last.current.view !== view) last.current = { view, tab: activeTab, move: view === 'settings' ? 'in' : 'out' }
  else if (last.current.tab !== activeTab) last.current = { view, tab: activeTab, move: 'tab' }
  const move = last.current.move
  const side = move === 'tab' ? undefined : move
  const close = () => actions.closeOverlay()
  const running = useSessionStatus(map => map.get(part)?.running === true)
  const doing = useActivity(map => map[bot?.id ?? sessionId])
  const sessionsRef = useRef(null)
  useSessions((list) => { sessionsRef.current = list; return null })
  const usage = useSessions(list => usageOf(list, [part, ...(bot?.parts ?? room?.parts ?? [])]))
  const run = promise => Promise.resolve(promise)
    .then(() => { setError(''); return true })
    .catch(failure => { setError(failure?.message ?? String(failure)); return false })
  const share = () => {
    const transcript = sessionsRef.current
      ? transcriptOf(sessionsRef.current, part, bot?.name ?? room?.name ?? t('Bot'), roster.exchangeTurns[part])
      : ''
    void navigator.clipboard?.writeText(transcript).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    })
  }
  const errorLine = error ? h('div', { className: 'bt-error', role: 'alert', style: { padding: 0 } }, error) : null
  if ((bot || room) && view === 'settings') {
    return [
      h('div', { key: 'head', className: 'bt-subhead', 'data-move': move, 'data-window-drag': !hasStrip || undefined },
        h('button', { type: 'button', className: 'bt-icon-btn', 'aria-label': t('Back to details'), onClick: () => setView('overview') }, h(ChevronLeftIcon)),
        h('span', { className: 'bt-subhead-title' }, bot ? t('Settings') : t('Group settings')),
        hasStrip ? null : h('button', { type: 'button', className: 'bt-icon-btn', 'aria-label': t('Close details'), onClick: close }, h(CloseIcon))),
      h('div', { key: 'set-body', className: 'bt-drawer-body bt-set-body', 'data-move': move }, errorLine,
        bot ? h(BotSettingsForm, { bot, roster, actions, run }) : h(GroupSettingsForm, { room, roster, actions, run, onDeleted: close })),
    ]
  }
  // The `···` button holds Browser, a new side chat, and DSH's right-column
  // tabs; it hides when none of them applies.
  const more = drawerMenuKeys({
    bot: bot !== undefined,
    room: room !== undefined,
    canBrowse: bot !== undefined && roster.browser === true && actions.openBrowser !== undefined,
    canTerminal: actions.canOpenTerminal?.() === true,
    canFiles: actions.canOpenFiles?.() === true,
  }).map(key => menuItemFor(key, actions, sessionId))
  const top = h('div', { className: 'bt-drawer-top', 'data-move': side, 'data-window-drag': !hasStrip || undefined },
    bot || room ? h('button', { type: 'button', className: 'bt-round', 'aria-label': bot ? t('Edit Bot') : t('Group settings'), title: bot ? t('Edit Bot') : t('Group settings'), 'data-info-row': 'settings', onClick: () => setView('settings') }, h(GearIcon)) : null,
    more.length > 0 ? h('span', { 'data-info-row': 'more' }, h(PanelMenu, { items: more, className: 'bt-round', 'aria-label': t('More') })) : null,
    bot || room ? h('button', { type: 'button', className: 'bt-round', 'aria-label': copied ? t('Copied conversation') : t('Share conversation'), title: copied ? t('Copied') : t('Copy conversation as Markdown'), onClick: share }, copied ? h('span', { key: 'copied', className: 'bt-pop-in' }, '✓') : h(ShareIcon)) : null,
    hasStrip ? null : h('button', { type: 'button', className: 'bt-round', 'aria-label': t('Close details'), onClick: close }, h(CloseIcon)))
  // A conversation that is no Bot's and no group's has nothing here: the panel leaves
  // rather than say so (D-232). The actions keep `details` off such a conversation, so
  // this is the way back from a state that was opened before. Until the roster has
  // arrived a Bot's record may still be on its way, so the panel only waits.
  const outside = !bot && !room
  const settled = roster.ready === true
  const closePanel = actions.closePanel
  useEffect(() => { if (outside && settled) closePanel?.() }, [outside, settled, closePanel])
  if (outside) return null
  const current = bot?.name ?? room.name
  const saveName = async () => {
    if (cancellingRename.current) { cancellingRename.current = false; return }
    setEditing(false)
    const next = draftName.trim()
    if (next === current || (room && !room.named && next === '')) return
    if (bot && next) await run(actions.updateBot(bot.id, { name: next }))
    // An empty group name goes back to naming the group after its members.
    if (room) await run(actions.updateRoom(room.id, { name: next }))
  }
  const subtitle = bot ? undefined : roomSubtitle(room, roster)
  // What the open tab shows: the detail of a work order when one is open, the
  // tab's own content otherwise.
  const tabBody = order !== null
    ? h(WorkOrderDetail, { order, onBack: () => setOrder(null), onOpenTask: openOrderTask })
    : h(Fragment, null,
      activeTab === 'tasks' ? h(Fragment, null,
        h(DetailsTaskList, { tasks: chatTasks, sessionId, showBot: room !== undefined, actions, run }),
        h(WorkOrderList, { orders, onOpen: openOrder })) : null,
      room && activeTab === 'details' ? h(GroupOverview, { room, roster, actions, usage, useWork, useComputer, openSettings: () => setView('settings') }) : null,
      bot && activeTab === 'computer' ? h(ComputerView, { bot, actions, hooks: { useComputer } }) : null,
      bot && activeTab === 'xray' ? h(Fragment, null,
        h(BotRuntime, { key: `runtime:${part}`, botId: bot.id, sessionId: part, running, readOnly: Boolean(roster.readOnly) }),
        h(BotWorktree, { key: `worktree:${part}`, botId: bot.id, sessionId: part, readOnly: Boolean(roster.readOnly), openSession: actions.openAgentSession,
          followRestore: () => actions.landOn(bot.id, { botId: bot.id, sessionId: part }) }),
        h(BotSpecEditor, { key: part, botId: bot.id, sessionId: part, readOnly: Boolean(roster.readOnly) }),
        h(BotXRay, { key: bot.id, botId: bot.id, sessionId: part, readOnly: Boolean(roster.readOnly) })) : null,
      bot && activeTab === 'details' ? [
        h('div', { key: 'model', className: 'bt-drawer-model' },
          h('div', { className: 'bt-section-title' }, t('Model')),
          h(ModelMenu, { bot, roster, actions, run, wide: true, inline: true }),
          modelOf(bot, roster) ? null : h('div', { className: 'bt-note' }, t('Pick a model and {name} can start.', { name: bot.name })),
        ),
        h('div', { key: 'advisor' }, h('div', { className: 'bt-section-title' }, t('Advisor')), h(AdvisorSection, { bot, roster, actions, run })),
        h(PermissionRow, { key: 'permission', bot, roster, actions, run }),
        h(BotConnectors, { key: 'connectors', bot, roster, actions, run }),
        h('div', { key: 'folder', className: 'bt-drawer-model' },
          h('div', { className: 'bt-section-title' }, t('Working folder')),
          h(FolderMenu, { value: bot.workDir, actions, run, wide: true, onPick: workDir => run(actions.updateBot(bot.id, { workDir })) })),
        roster.readOnly
          ? (bot.instructions ? h(About, { key: `about:${bot.id}`, text: bot.instructions }) : null)
          : h(About, {
              key: `about:${bot.id}`, text: bot.instructions ?? '', label: t('Instructions'), placeholder: t('What this Bot is responsible for…'),
              onSave: instructions => run(actions.updateBot(bot.id, { instructions })),
            }),
        roster.memory === false ? null : h(MemoryRow, { key: 'memory', owner: { id: bot.id, name: bot.name }, actions }),
        h(BotContractEditor, { key: `contract:${bot.id}`, bot, actions, run, readOnly: Boolean(roster.readOnly) }),
        usage ? h('div', { key: 'usage' }, h('div', { className: 'bt-section-title' }, t('Usage')),
          h('div', { className: 'bt-kv' }, h('span', null, bot.name), h('span', null, usage))) : null,
        h(ScheduleSummary, { key: 'routines', bot, actions }),
      ] : null,
      bot && activeTab === 'browser' ? h(BrowserCards, { bot, sessionId, roster, actions, useBrowserTabs, useBrowserPages }) : null)
  return [h(Fragment, { key: 'top' }, top),
    h('div', { key: 'id', className: 'bt-drawer-id', 'data-move': side },
      bot ? h(BotAvatar, { bot, size: 64, state: botState(running, doing, roster.questions?.[part] !== undefined), main: isMainBot, badge: false, gaze: true, pokeable: true })
        : h(MemberPile, { room, roster }),
      editing
        ? h('input', {
            className: 'bt-drawer-name-input', autoFocus: true, value: draftName, 'aria-label': bot ? t('Bot name') : t('Group name'),
            placeholder: room ? t('Name after members') : undefined,
            onChange: event => setDraftName(event.target.value), onBlur: saveName,
            onKeyDown: (event) => {
              if (event.key === 'Enter' && !event.nativeEvent?.isComposing && event.keyCode !== 229) void saveName()
              if (event.key === 'Escape' && !event.nativeEvent?.isComposing && event.keyCode !== 229) {
                event.preventDefault?.()
                event.stopPropagation?.()
                event.nativeEvent?.stopPropagation?.()
                cancelRename()
              }
            },
          })
        : h('button', { type: 'button', className: 'bt-drawer-name', 'aria-label': t('Rename {name}', { name: current }), title: t('Rename'), onClick: () => { cancellingRename.current = false; setDraftName(room && !room.named ? '' : current); setEditing(true) } }, current),
      bot
        ? (roster.readOnly
            ? (bot.role ? h('span', { className: 'bt-drawer-role' }, bot.role) : null)
            : h(BotLabel, { key: `role:${bot.id}`, bot, actions, run }))
        : subtitle ? h('span', { className: 'bt-drawer-role' }, subtitle) : null),
    tabs.length > 1 ? h('div', { key: 'tabs', ref: glide.box, className: 'bt-tabs', role: 'tablist', 'data-move': side },
      h('span', { ref: glide.thumb, className: 'bt-thumb', 'aria-hidden': true }),
      tabs.map(key => h('button', { key, type: 'button', role: 'tab', className: 'bt-tab', 'aria-selected': activeTab === key, onClick: () => { setOrder(null); setTab(key) } },
        t(TAB_LABELS[key]),
        key === 'tasks' && activeTaskCount > 0 ? h('span', { className: 'bt-tab-badge' }, activeTaskCount) : null))) : null,
    h('div', { key: `body:${activeTab}`, className: 'bt-drawer-body', 'data-move': move },
      errorLine,
      tabBody)]
}

// Feature plugin anbot:details (t232): switched off, it shows a short note instead.
export function DetailsDrawer(props) {
  return useFeature('anbot:details') ? h(DetailsDrawerInner, props) : h(FeatureOff, { name: '详情面板' })
}
