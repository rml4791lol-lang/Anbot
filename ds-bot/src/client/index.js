import { call } from './api.js'
import { isHex, inkText, paintCss } from './inks.js'
import { DEFAULT_MASK, SHAPES, markupCache, maskOf, builtImage } from '../features/avatars/client.characters.js'
import { createSource, EMPTY_ROSTER, indexRoster, isAgentSession, withGrades } from '../features/reply-view/client.sources.js'
import { teamActions } from './team-actions.js'
import { themeCss, shellTokens, registry, registerShape, registerTheme, allThemes, layoutOf, effectsOf, widthOf, flatWidthOf } from './themes.js'
import { readSkinSurfaceVars, writeSkinSurfaceVars } from './skin.js'
import { MENTION_ORIGIN, currentPart } from './text.js'
import { SHELL_CSS, CONVERSATION_CSS, botOwnCss, installStyles, installCompiledStyles, RETURN_TOKENS } from './styles.js'
import { lookOf } from './mark.js'
import { TeamSidebar, FooterAccount, BrandMark, BrandName, BotReturn, SIDEBAR_CSS, RETURN_CSS, holdShellShortcuts } from '../features/sidebar/client.sidebar.js'
import { ACCOUNT_MENU_CSS } from '../features/account/client.account-menu.js'
import { PhonePanel, PHONE_PANEL_CSS } from '../features/channels/client.phone-panel.js'
import { DEX_CSS, DexView } from '../features/growth/client.dex-view.js'
import { WorkbenchPanel, MODULE_PAGE_IDS, modulePage, WORKBENCH_CSS } from '../features/workbench/client.workbench.js'
import { InsightsPanel } from '../features/insights/client.insights-page.js'
import { MATTERS_CSS } from '../features/matters/client.matters.js'
import { installMattersTab, RIGHT_MATTERS_CSS, installMattersLock } from '../features/my-matters/client.right-matters.js'
import { featureOn, setFeatures } from './features.js'
import { registerAnbotBuiltin, installBuiltinGroup, ANBOT_BUILTIN_CSS } from '../features/plugins-page/client.anbot-builtin.js'
import { registerAnbotFeatures, ANBOT_FEATURES_CSS } from '../features/plugins-page/client.anbot-features.js'
import { KNOWLEDGE_CSS } from '../features/workbench/client.knowledge.js'
import { FILES_CSS } from '../features/files/client.files-page.js'
import { DESK_CSS } from '../features/workbench/client.desk-page.js'
import { MEMORY_LIBRARY_CSS } from '../features/memory/client.memory-library.js'
import { PlanPanel, PLAN_PANEL_CSS } from '../features/plan/client.plan-panel.js'
import { installSettingsSections } from '../features/settings/client.settings-sections.js'
import { frameLayout, readSidebar, writeSidebar, toggledPref, DSH_NARROW } from './frame-layout.js'
import { installFrameWatch } from './frame-watch.js'
import { HeaderPill } from './header.js'
import { STAR_CSS, StarPage, sessionEventsPayload } from '../features/star-map/client.star-page.js'
import { LEAD_CSS, LeadPage } from '../features/lead/client.lead-page.js'
import { BOT_CARD_CSS } from '../features/ownership/client.bot-card.js'
import { BOT_CHAT_CSS, installBotPages } from '../features/ownership/client.bot-chat.js'
import { watchAgentTerminals } from '../features/local-agents/client.agent-terminals.js'
import { ComposerPlus, ComposerVoice, DraftKeeper, menuIcons } from '../features/composer/client.composer.js'
import { CHATS_SOURCE, atSources } from '../features/composer/client.at-menu.js'
import { BtwDock, BtwTurnTail } from '../features/side-chat/client.btw.js'
import { SIDE_CSS, sideSource } from '../features/side-chat/client.side-chat.js'
import { VOICE_BUNDLE, closingReplyText, requestPreparation } from '../features/voice/client.speech.js'
import { sameVersion } from '../features/updates/client.dsh-offer.js'
import { QuestionCard, QuestionDock } from '../features/questions/client.questions.js'
import { AnsweredReply, WidgetDock, WIDGET_CSS } from './widget-cell.js'
import { CHANGES_CSS } from '../features/checkpoints/client.changes-card.js'
import { DshUiFence, LAYERED_REPLY_CSS } from '../features/reply-view/client.layered-reply.js'
import { HandoffDock, HANDOFF_CSS } from '../features/dispatch/client.handoff-card.js'
import { PROPOSE_CSS } from '../features/proposals/client.proposal-card.js'
import { WorkPauseDock } from '../features/dispatch/client.work-pause-card.js'
import { AppAccessDock, ComputerHandoffDock, ComputerIndicator, COMPUTER_CSS } from '../features/computer/client.computer.js'
import { installHeaderNavigation } from './header-navigation.js'
import { AssistantCell, TriggerCell, TurnProcessCell, Nothing, CellEmpty, TurnTailCell, ToolCell } from './cells.js'
import { SaveFileAction } from '../features/files/client.file-save.js'
import { fileMentionSource } from '../features/files/client.mention-source.js'
import { FailureCell, TURN_ERROR_CSS } from '../features/reply-view/client.turn-error.js'
import { Overlays } from './overlays.js'
import { createBotBrowsers, serveBrowserReads } from '../features/browser/client.bot-browsers.js'
import { BROWSER_CSS } from '../features/browser/client.browser-pane.js'
import { TEAM_BOARD_CSS } from '../features/team-board/client.team-board.js'
import { TEAM_BOARD_HOST_CSS, TeamBoardHost } from '../features/team-board/client.team-board-host.js'
import { SECRET_CSS, SecretDock } from '../features/secrets/client.secret-card.js'
import { ConnectorDock, MailDock, CONNECTOR_CSS } from '../features/connectors/client.connectors.js'
import { CONNECTORS_PAGE_CSS } from '../features/connectors/client.connectors-page.js'
import { PROVIDERS_CSS } from '../features/models/client.providers-page.js'
import { LearningDock, LearningTurnTail, PendingLearning, LEARNING_CSS } from '../features/memory-tidy/client.learning-card.js'
import { ADVISOR_CSS } from '../features/advisor/client.advisor.js'
import { AdvisorDock, AdvisorTurnTail } from '../features/advisor/client.advisor-chat.js'
import { MODEL_CSS, ModelChoiceDock, DeepSeekSignIn } from '../features/models/client.model-menu.js'
import { createAccountStore, GREETING_CSS } from '../features/onboarding/client.greeting.js'
import { ENTRANCE_CSS } from '../features/onboarding/client.entrance.js'
import { BOT_SETTINGS_CSS } from '../features/bot-settings/client.bot-settings.js'
import { SKILL_LEDGER_CSS, installSkillLedgerPanels, skillLedgerActions } from '../features/skills/client.skill-ledger.js'
import { BOT_CONTRACT_CSS } from '../features/details/client.bot-contract-editor.js'
import { BOT_MODELS_CSS } from '../features/models/client.bot-models-page.js'
import { AGENT_CARDS_CSS } from '../features/local-agents/client.agent-cards.js'
import { AVATAR_LIBRARY_CSS } from '../features/avatars/client.avatar-library.js'
import { BOT_PANELS_CSS, installAnbotPageRows, installBotPanelRows, installBotSessionMarks, installNativeReady, installPluginsUnderMore } from '../features/team/client.bot-panels.js'
import { GROUP_SETTINGS_CSS } from '../features/team/client.group-settings.js'
import { FOLDER_CSS } from '../features/files/client.folder-menu.js'
import { USAGE_CSS } from '../features/usage/client.usage-page.js'
import { SCHEDULE_CSS } from '../features/schedules/client.schedules.js'
import { STATUS_BAR_CSS } from '../features/reply-view/client.status-bar.js'
import { STORAGE, migrateStorage } from './storage.js'
import { noteLeft, setUnread, sharedMap, toggleReaction } from './shared-map.js'
import { freePriority, groupsFor, readMode, surfaceGroups, writeMode } from './surface.js'
import { installLocale, language, t } from './i18n.js'
import { leaveMainPanel, panelRegistered } from './main-panel.js'
import { noteClientError, quietly } from '../features/feedback/client.diagnostics.js'
import { steerQueued } from '../features/composer/client.enter-steer.js'
import { installCommandActions } from '../features/composer/client.command-actions.js'
import { RIGHTBAR_ATTRIBUTES, columnOpened, createSwitchWindow, drawerOpened, rightColumnOpen } from './right-panel.js'
import { armClosablePanels, closeReviewTab, reviewTabId } from '../features/checkpoints/client.closable-panels.js'
import { ErrorToast, FEEDBACK_CSS } from '../features/feedback/client.feedback.js'
import { ABOUT_CSS } from '../features/updates/client.about.js'
import { appLifecycleActions } from './app-lifecycle.js'
import { MEMBER_CSS, MemberDock } from '../features/team-board/client.member-status.js'
import { TASK_CSS } from '../features/tasks/client.task-board.js'
import { IM_CSS } from '../features/channels/client.im-page.js'
import { GOAL_CSS } from '../features/goals/client.goal.js'
import { TASKS_CSS } from '../features/tasks/client.bot-tasks.js'
import { WORK_ORDERS_CSS } from './work-orders.js'
import { RUN_CSS, WorkflowRunCell } from '../features/workflow/client.workflow-run.js'
import { RUN_PANEL_CSS } from '../features/workflow/client.workflow-panel.js'
import { WORKFLOW_SETTINGS_CSS } from '../features/workflow/client.workflow-settings.js'
import { BotMention, USER_MESSAGE_CSS, UserMessageCell, canDrawUserMessages, installUserBubble } from '../features/reply-view/client.user-message.js'
import { BOT_MENTION_ID, installBotMentionRule } from '../features/reply-view/client.user-text-rule.js'
import { QueueDock, QUEUE_CSS } from '../features/composer/client.queue-dock.js'
import { PASTE_CSS, PasteDock, PasteGuard } from '../features/composer/client.paste-card.js'
import { pruneDrafts } from '../features/composer/client.draft-keep.js'
import { createQuestionDrafts } from '../features/questions/client.question-draft.js'
import { OPENING_CSS, bindOpeningWait } from '../features/onboarding/client.opening.js'
import { noticeApprovals } from '../features/approvals/client.approval-notices.js'
import { listedOpener } from './open-listed.js'
import { needsIdleSample, pollDelay } from './polling.js'
import { installMotionRest } from './motion-rest.js'
import { agentSessionToReuse, singleFlight } from '../features/local-agents/client.agent-new.js'
import { TEAM_OVERVIEW_CSS } from '../features/team-board/client.team-overview.js'
import { TextSelectionAction, ANNOTATION_CSS } from '../features/reply-view/client.text-annotation.js'
import { installAgentForks } from '../features/local-agents/client.agent-fork.js'
import { createAvatarRefCache } from '../features/avatars/client.avatar-refs.js'
import { watchBotCompletions } from '../features/bot-settings/client.bot-completions.js'

export const inject = ['sessions', 'uiWorkspace', 'uiConversation', 'slots', 'theme', 'layout']

const WINDOWS = globalThis.navigator?.userAgentData?.platform === 'Windows' || (globalThis.navigator?.platform ?? '').startsWith('Win')

export function apply(ctx) {
  ctx.effect(() => installLocale(ctx.get('locale')), 'anbot: interface copy')
  migrateStorage()
  // The window's cached prefs stand in until the first pull answers: a saved
  // `enterToSend: false` then already holds, instead of Enter sending meanwhile.
  const PREFS_KEY = STORAGE.prefs
  let savedPrefs = {}
  try { savedPrefs = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') ?? {} } catch { savedPrefs = {} }
  const roster = createSource({ ...EMPTY_ROSTER, prefs: savedPrefs })
  // Feature plugin switches reach every module through features.js (t232).
  roster.subscribe(() => setFeatures(roster.getSnapshot().plugins?.features))
  const unreadStore = sharedMap(STORAGE.unread)
  const botCompletions = createSource({})
  const reactionStore = sharedMap(STORAGE.reactions)
  // When each conversation was last left; a visit compares new turns against it.
  const seenStore = sharedMap(STORAGE.seen)
  let seenAt = seenStore.read()
  // `details` is the panel's subject (a Session id); `view` picks details or the
  // subject Bot's browser inside it. `run` is the workflow run the panel shows; `runSurface`
  // a run shown over the whole window (workflow-run.js).
  const starMap = createSource({ sessionId: null, title: '' })
  const ui = createSource({ details: null, view: 'details', readOnlyPart: null, renaming: false, tab: null, side: null, task: null, taskDeck: null, run: null, runSurface: null, workflowSave: null, newChat: null, exchange: null, menu: null, voice: null, palette: null, quote: null, paste: {}, pendingOpen: null, settings: null, memory: null, teamOverview: false, teamBoardOpen: false, toast: null, signIn: null, renameAgent: null, unread: unreadStore.read(), reactions: reactionStore.read(), visits: {}, panelYield: false, leftDrawer: false, bootFailed: false, goalCompose: null, goalOpen: null, approvalOpen: null })
  // The left column's kept preference, and the frame geometry the layout rules
  // in frame-layout.js read: the window and the shell's collapsed track come from
  // installFrameWatch, the open column's width is the user's own.
  let sidebarSaved = readSidebar()
  const sidebarPref = createSource(sidebarSaved.pref)
  const frame = createSource({ viewport: typeof window === 'undefined' ? 0 : window.innerWidth, sidebarWidth: sidebarSaved.width, collapsedWidth: 0, collapsed: false })
  // Bot mode paints the whole team surface; Agent mode withdraws every slot and
  // style so the shell's own interface returns. `plain` stays false until a Bot-mode
  // view hosts a plain session, which drops only the conversation replacements.
  const surface = createSource({ mode: readMode(), plain: false })
  // DSH Agent Session ids from the last pull, so a reload already knows the main
  // view is a plain Session before the team answers.
  let agentSessionCache = new Set()
  try { agentSessionCache = new Set(JSON.parse(localStorage.getItem(STORAGE.agentSessions) ?? '[]')) } catch { agentSessionCache = new Set() }
  // Sessions adopted on this window (workspace pick, fork) but not yet in the roster.
  const pendingAdopt = new Map()
  // A create can finish before the DSH list publishes its Session (#1225).
  const pendingAgentSession = new Map()
  const agentNewInFlight = new Map()
  const isAgentSessionId = id => isAgentSession(roster.getSnapshot(), agentSessionCache, id) || pendingAdopt.has(id)
  const agentOfSession = id => roster.getSnapshot().agentOf[id] ?? pendingAdopt.get(id)
  // The Bot a Session says it belongs to (the host records it on the Session): a Bot's
  // background tasks and later parts carry it; the Bot's own chat is found by its id.
  const sessionBotOf = (id) => {
    if (typeof id !== 'string') return undefined
    const list = ctx.sessions.list.getSnapshot()
    const botId = list.projectionsBySession?.[id]?.values?.anbotBot?.botId ?? list.byId?.[id]?.projectionValues?.anbotBot?.botId
    return typeof botId === 'string' ? botId : undefined
  }
  // The workspace a Session lives in, for follow-up creates and switch detection.
  const workspaces = ctx.get('workspaces')
  const workspaceOf = (sessionId) => {
    const items = workspaces?.list?.getSnapshot()?.items ?? []
    return items.find(item => item.sessionIds?.includes(sessionId))?.workspaceId
  }
  // A navigation this plugin started: the surface effect trusts the id it lands on.
  let expected = null
  const setPlain = (plain) => surface.set(state => (state.plain === plain ? state : { ...state, plain }))
  // A DSH Agent Session shows the plain conversation: the Bot details and browser
  // panels would follow it and report it is not on the team, so they close.
  const dropPanels = () => ui.set(state => (state.details || state.renaming ? { ...state, details: null, view: 'details', renaming: false, tab: null } : state))
  // A Bot's chat spans several parts, so when it was last left is kept per Bot.
  const seenKey = id => roster.getSnapshot().byId?.[id]?.id ?? roster.getSnapshot().roomsById?.[id]?.id ?? id
  const leaveVisits = (ids) => {
    seenAt = seenStore.update(seen => noteLeft(seen, ids.map(seenKey), Date.now()), seenAt)
  }
  ctx.effect(() => {
    const onPageHide = () => leaveVisits(Object.keys(ui.getSnapshot().visits ?? {}))
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  }, 'anbot: remember visits on page hide')
  // Unread marks, reactions and visits are shared by every window; one saved elsewhere
  // shows here at once. A `null` key is a cleared storage.
  ctx.effect(() => {
    const onStorage = (event) => {
      if (event.storageArea !== localStorage) return
      if (event.key === null || event.key === unreadStore.key) ui.set(state => ({ ...state, unread: unreadStore.read(state.unread) }))
      if (event.key === null || event.key === reactionStore.key) ui.set(state => ({ ...state, reactions: reactionStore.read(state.reactions) }))
      if (event.key === null || event.key === seenStore.key) seenAt = seenStore.read(seenAt)
      if (event.key === null || event.key === STORAGE.rescuedDrafts) questionDrafts.syncFromStorage()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, 'anbot: follow other windows')
  const activity = createSource({})
  // Per Bot, the turn it runs and its tool; and the approvals waiting for the user.
  const work = createSource({ bots: {}, approvals: [] })
  let workKey = ''
  // The workflow runs that are going or wait for a look (workflow-runs.js).
  const workflow = createSource([])
  let workflowKey = '[]'
  // The version of the live fields this window last got; while it still names the
  // host's answer, the poll leaves those fields out.
  let liveKey
  // Per Session, what its transcript has in flight (running tools, a streaming reply).
  const live = createSource({})
  // Computer use: leases, per-Bot control, pending app cards and holds.
  const computer = createSource({})
  let computerKey = '{}'
  // Per Session, the ask_user and request_secret calls its transcript draws; the
  // docks carry the cards of the other calls.
  const cards = createSource({})
  // Edited dock cards keep their component when history arrives. This source
  // holds only request identities and counts, never drafts or secret values.
  const heldCards = createSource({})
  // Unsubmitted custom answers on open question cards; rescued into the main
  // composer draft if a question is externally cancelled, replaced, or timed out.
  const questionDrafts = createQuestionDrafts()
  // Per Session, the first visible time and the end time of each turn the transcript
  // has rendered; time separators compare one turn's end with the next turn's start.
  const turnClock = createSource({})
  let activityKey = '{}'
  // Per Bot, its latest memory change, and `seen`: when this window first saw it, or 0
  // for a change made before the window opened, which is no news.
  const memoryNews = createSource({})
  let memoryNewsKey
  const noteMemoryNews = (next) => {
    const key = JSON.stringify(next)
    if (key === memoryNewsKey) return
    const opening = memoryNewsKey === undefined
    memoryNewsKey = key
    memoryNews.set(state => Object.fromEntries(Object.entries(next).map(([id, entry]) => [id,
      state[id]?.at === entry.at ? state[id] : { ...entry, seen: opening ? 0 : Date.now() }])))
  }
  const writeUnread = (id, value) => {
    const unread = unreadStore.update(marks => setUnread(marks, id, value), ui.getSnapshot().unread)
    ui.set(state => (JSON.stringify(state.unread) === JSON.stringify(unread) ? state : { ...state, unread }))
  }
  const refreshed = new Set()
  const avatarRefs = createAvatarRefCache(call)
  // Pulls can overlap (the poll and a navigation); an older answer never wins.
  let pulls = 0
  let applied = 0
  let avatarIncomplete = false
  const pull = async () => {
    const order = ++pulls
    const known = roster.getSnapshot()
    const since = avatarIncomplete ? -1 : known.revision
    const value = await call('state', { since, models: known.modelsKey ?? '', live: liveKey, locale: language(), avatars: 'ref' })
    if (order < applied) return false
    applied = order
    const prevLiveKey = liveKey
    if (value.liveKey !== undefined) liveKey = value.liveKey
    if (value.activity !== undefined) {
      const nextActivity = JSON.stringify(value.activity)
      if (nextActivity !== activityKey) { activityKey = nextActivity; activity.set(value.activity) }
    }
    if (value.work !== undefined) {
      const nextWork = JSON.stringify(value.work)
      if (nextWork !== workKey) { workKey = nextWork; work.set(value.work) }
    }
    if (value.workflow !== undefined) {
      const nextWorkflow = JSON.stringify(value.workflow)
      if (nextWorkflow !== workflowKey) { workflowKey = nextWorkflow; workflow.set(value.workflow) }
    }
    if (value.computerLive !== undefined) {
      const nextComputer = JSON.stringify(value.computerLive)
      if (nextComputer !== computerKey) { computerKey = nextComputer; computer.set(value.computerLive) }
    }
    if (value.memoryNews !== undefined) noteMemoryNews(value.memoryNews)
    const current = roster.getSnapshot()
    // Connector, capability, phone and MCP states change without a new revision.
    const live = {}
    // A grade can move when the 180-day window leaves a day behind, without a save.
    // The live poll carries the letters; put them on the Bot rows the column reads.
    if (value.grades !== undefined) {
      const graded = withGrades(current, value.grades ?? {})
      if (graded !== null) {
        live.bots = graded.bots
        live.byId = graded.byId
      }
    }
    if (value.secretStore !== undefined && JSON.stringify(value.secretStore) !== JSON.stringify(current.secretStore ?? {})) live.secretStore = value.secretStore
    if (value.secrets !== undefined && JSON.stringify(value.secrets) !== JSON.stringify(current.secrets ?? [])) live.secrets = value.secrets
    if (value.connectors !== undefined && JSON.stringify(value.connectors) !== JSON.stringify(current.connectors ?? [])) live.connectors = value.connectors
    if (value.capabilityStatuses !== undefined && JSON.stringify(value.capabilityStatuses) !== JSON.stringify(current.capabilityStatuses ?? {})) live.capabilityStatuses = value.capabilityStatuses
    if (value.skillCatalog !== undefined && JSON.stringify(value.skillCatalog) !== JSON.stringify(current.skillCatalog ?? [])) live.skillCatalog = value.skillCatalog
    if (value.newBotSkillCatalog !== undefined && JSON.stringify(value.newBotSkillCatalog) !== JSON.stringify(current.newBotSkillCatalog ?? [])) live.newBotSkillCatalog = value.newBotSkillCatalog
    if (value.phone !== undefined && JSON.stringify(value.phone) !== JSON.stringify(current.phone ?? null)) live.phone = value.phone
    if (value.api !== undefined && JSON.stringify(value.api) !== JSON.stringify(current.api ?? null)) live.api = value.api
    if (value.learning !== undefined && JSON.stringify(value.learning) !== JSON.stringify(current.learning ?? {})) live.learning = value.learning
    if (value.learningSettled !== undefined && JSON.stringify(value.learningSettled) !== JSON.stringify(current.learningSettled ?? {})) live.learningSettled = value.learningSettled
    if (value.btwCards !== undefined && JSON.stringify(value.btwCards) !== JSON.stringify(current.btwCards ?? {})) live.btwCards = value.btwCards
    if (value.sideChats !== undefined && JSON.stringify(value.sideChats) !== JSON.stringify(current.sideChats ?? {})) live.sideChats = value.sideChats
    if (value.imStatus !== undefined && JSON.stringify(value.imStatus) !== JSON.stringify(current.imStatus ?? {})) live.imStatus = value.imStatus
    if (value.imVia !== undefined && JSON.stringify(value.imVia) !== JSON.stringify(current.imVia ?? {})) live.imVia = value.imVia
    if (value.apiVia !== undefined && JSON.stringify(value.apiVia) !== JSON.stringify(current.apiVia ?? {})) live.apiVia = value.apiVia
    if (value.plugins !== undefined && JSON.stringify(value.plugins) !== JSON.stringify(current.plugins ?? null)) live.plugins = value.plugins
    // The read-only notice goes once this host takes the team over from a dsh that
    // closed, without a reload: the window holds the answer's live fields until then.
    if (value.readOnly !== undefined && (value.readOnly ?? null) !== (current.readOnly ?? null)) live.readOnly = value.readOnly
    if (value.unchanged || (!avatarIncomplete && value.revision === current.revision && value.modelsKey === current.modelsKey)) {
      if (Object.keys(live).length > 0 && current.ready) roster.set({ ...current, ...live })
      return value.liveKey !== undefined && value.liveKey !== prevLiveKey
    }
    const { state: hydrated, incomplete } = await avatarRefs.hydrate(value)
    if (order < applied) return false
    avatarIncomplete = incomplete
    const latest = roster.getSnapshot()
    const sameState = hydrated.revision === latest.revision && hydrated.modelsKey === latest.modelsKey && latest.ready
    const avatarsChanged = sameState && (
      (hydrated.bots ?? []).some(bot => bot?.avatar?.image !== latest.byId?.[bot.id]?.avatar?.image)
      || (hydrated.rooms ?? []).some(room => room?.avatar?.image !== latest.roomsById?.[room.id]?.avatar?.image)
    )
    if (sameState && !avatarsChanged) {
      if (Object.keys(live).length > 0) roster.set({ ...latest, ...live })
      return value.liveKey !== undefined && value.liveKey !== prevLiveKey
    }
    // On a browser with no visit record yet, everything already there counts as seen.
    if (Object.keys(seenAt).length === 0) leaveVisits([...hydrated.bots, ...hydrated.rooms].map(entry => entry.id))
    roster.set(indexRoster(hydrated))
    try {
      const ids = (hydrated.agents ?? []).flatMap(agent => agent.sessions ?? [])
      localStorage.setItem(STORAGE.agentSessions, JSON.stringify(ids))
      agentSessionCache = new Set(ids)
    } catch { /* storage unavailable */ }
    // Adopted ids are known by the roster now; ones gone from the list were archived.
    const listed = ctx.sessions.list.getSnapshot().byId ?? {}
    for (const id of pendingAdopt.keys()) {
      if (roster.getSnapshot().agentOf[id] !== undefined || listed[id] === undefined) pendingAdopt.delete(id)
    }
    for (const [agentId, sessionId] of pendingAgentSession) {
      if (listed[sessionId] !== undefined || roster.getSnapshot().agentOf[sessionId] !== agentId) pendingAgentSession.delete(agentId)
    }
    const activeIds = new Set([...hydrated.bots.map(currentPart), ...hydrated.rooms.map(room => room.sessionId ?? room.id)])
    for (const id of refreshed) {
      if (!activeIds.has(id)) refreshed.delete(id)
    }
    for (const id of activeIds) {
      if (refreshed.has(id)) continue
      refreshed.add(id)
      void Promise.resolve(ctx.sessions.refreshProjections?.(id)).catch(quietly('refresh projections'))
    }
    return true
  }

  ctx.effect(() => {
    let stopped = false
    let running = false
    let timer
    let misses = 0
    // While the host keeps answering that nothing changed, asking every 1.5 s only makes
    // the renderer serialise requests and compare answers (#1462). The wait stretches to
    // POLL_MAX_MS and snaps back on the first change, a wake, or any action's own pull.
    let unchanged = 0
    const loop = async () => {
      clearTimeout(timer)
      if (running || stopped) return
      running = true
      try {
        unchanged = await pull() ? 0 : unchanged + 1
        misses = 0
        // A late-arriving API clears the failure the misses reported.
        ui.set(state => (state.bootFailed ? { ...state, bootFailed: false } : state))
      } catch (error) {
        if (!stopped) {
          console.warn('[anbot] state', error)
          // Only a missing Bot API counts toward a failed start: while the
          // host plugin stays unmounted the route answers 404. A network miss
          // is the host reconnecting, not a start-up failure (#516).
          if (error?.code === 'HTTP_404') {
            misses += 1
            if (misses >= 10 && !roster.getSnapshot().ready) ui.set(state => (state.bootFailed ? state : { ...state, bootFailed: true }))
          }
        }
      } finally { running = false }
      if (!stopped) timer = setTimeout(loop, pollDelay(document.hidden ? 10000 : 1500, unchanged))
    }
    const wake = () => { if (!document.hidden) { unchanged = 0; void loop() } }
    document.addEventListener('visibilitychange', wake)
    void loop()
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', wake) }
  }, 'anbot: roster poll')

  // Plugin updates: every window that opens asks the host once (the host keeps its
  // answer for a while), again each hour, and every two seconds while installing.
  const update = createSource({ available: false, phase: 'idle' })
  let wakeUpdate = () => {}
  ctx.effect(() => {
    let stopped = false
    let timer
    const loop = async () => {
      clearTimeout(timer)
      if (stopped) return
      const value = await call('update-check', { fresh: false }).catch(() => null)
      if (stopped) return
      if (value) update.set(previous => ({ ...value, app: previous.app, ownApp: previous.ownApp }))
      timer = setTimeout(loop, value?.phase === 'installing' || value?.dsh?.phase === 'installing' ? 2000 : 60 * 60_000)
    }
    wakeUpdate = loop
    void loop()
    return () => { stopped = true; clearTimeout(timer); wakeUpdate = () => {} }
  }, 'anbot: update check')

  // A packaged DSH updates through its own updater; what that updater found is
  // kept beside the host's answer so the card can match it to the verified DSH.
  const appUpdates = window.dshDesktop?.protocolVersion === 1 ? window.dshDesktop.updates ?? null : null
  if (appUpdates?.status && appUpdates.subscribe) {
    ctx.effect(() => {
      let stopped = false
      const take = (app) => { if (!stopped && app) update.set(previous => ({ ...previous, app })) }
      void appUpdates.status().then(take, () => {})
      const unsubscribe = appUpdates.subscribe(take)
      return () => { stopped = true; unsubscribe?.() }
    }, 'anbot: app update status')
  }

  // The Anbot app's own updater; its state goes beside the host's answer as ownApp,
  // which the About row turns into the app's update state and buttons.
  const ownAppUpdates = globalThis.anbotApp?.updates ?? null
  if (ownAppUpdates?.state && ownAppUpdates.subscribe) {
    ctx.effect(() => {
      let stopped = false
      const take = (ownApp) => { if (!stopped && ownApp) update.set(previous => ({ ...previous, ownApp })) }
      void ownAppUpdates.state().then(take, () => {})
      const unsubscribe = ownAppUpdates.subscribe(take)
      return () => { stopped = true; unsubscribe?.() }
    }, 'anbot: own app update state')
  }

  // Bot browsers need a webview bridge: DSH Desktop's, or the desktop app's of the
  // same shape. The host serves read_browser only in those two (`browser` in the state).
  const bridge = (window.dshDesktop?.protocolVersion === 1 ? window.dshDesktop.browser : globalThis.anbotApp?.browser) ?? null
  const browsers = bridge ? createBotBrowsers({ bridge, createSource }) : null
  if (browsers) {
    ctx.effect(() => {
      let stopReads = null
      const sync = () => {
        const snapshot = roster.getSnapshot()
        if (!snapshot.ready) return
        const on = snapshot.browser === true
        if (on && !stopReads) stopReads = serveBrowserReads({ browsers, post: call })
        if (!on && stopReads) { stopReads(); stopReads = null }
        // A Bot deleted here or in another window takes its guests and saved tabs along.
        void browsers.retain(snapshot.bots.map(bot => bot.id))
        // A panel open on the browser view without a browsable subject falls back
        // to the details view.
        ui.set(state => (state.details && state.view === 'browser' && (!on || !snapshot.byId[state.details]) ? { ...state, view: 'details' } : state))
      }
      sync()
      const offRoster = roster.subscribe(sync)
      return () => { offRoster(); stopReads?.(); browsers.dispose() }
    }, 'anbot: Bot browsers')
  }

  ctx.effect(() => () => { markupCache.clear(); avatarRefs.clear(); avatarIncomplete = false }, 'anbot: character markup')
  ctx.effect(() => installMotionRest(), 'anbot: motion rest')

  // Mentions wear each Bot's color and character silhouette (or its photo). User text
  // DSH draws (a message waiting to be sent or to join a running turn, and since DSH
  // 0.2.1-alpha.3 the contents of Anbot's own user bubble, .bt-uhost) shows "@Name" as
  // a file reference; one whose label is a whole Bot name wears the Bot's mark there too
  // (a name with a space is cut by DSH, so it stays as DSH draws it).
  const installMentions = () => {
    const style = installStyles('', 'mentions')
    let last = ''
    let lastReg = null
    let lastSig = null
    const render = () => {
      const reg = registry.getSnapshot()
      const bots = roster.getSnapshot().bots
      if (lastSig !== null && reg === lastReg && bots.length === lastSig.length && bots.every((b, i) => {
        const prev = lastSig[i]
        return prev[0] === b.id
          && prev[1] === b.name
          && prev[2] === b.color
          && prev[3] === b.avatar?.shape
          && prev[4] === b.avatar?.color
          && prev[5] === b.avatar?.image
      })) return
      lastReg = reg
      lastSig = bots.map(b => [b.id, b.name, b.color, b.avatar?.shape, b.avatar?.color, b.avatar?.image])
      const next = bots.map((bot) => {
        const anchor = `.bt-bubble a[href="${MENTION_ORIGIN}${bot.id}"]`
        const chip = /\s/.test(bot.name) ? '' : `:is([class*="_userRow"],.bt-uhost) [data-ref-chip="file"][title="@${bot.name.replace(/["\\]/g, '\\$&')}" i]`
        const look = lookOf(bot)
        const marks = chip ? `${anchor}::before,${chip}::before` : `${anchor}::before`
        const built = builtImage(look.shape)
        const chipImage = look.image || built
        const mark = chipImage
          ? `${marks}{background:center/${look.image ? 'cover' : 'contain'} url("${chipImage}");-webkit-mask:none;mask:none;border-radius:50%}`
          : `${marks}{background:${paintCss(look.color)};-webkit-mask-image:${maskOf(look.shape)};mask-image:${maskOf(look.shape)}}`
        const chipBase = chip ? `${chip}{color:inherit;font-weight:600}${chip}>svg{display:none}${chip}::before{content:"";display:inline-block;flex:none;width:16px;height:16px;margin-right:3px;vertical-align:-3px;-webkit-mask:${DEFAULT_MASK} center/contain no-repeat;mask:${DEFAULT_MASK} center/contain no-repeat}` : ''
        return `${anchor}{color:${inkText(look.color)}}${chipBase}${mark}`
      }).join('\n')
      if (next !== last) style.textContent = last = next
    }
    render()
    const offRoster = roster.subscribe(render)
    const offRegistry = registry.subscribe(render)
    return () => { offRoster(); offRegistry(); style.remove() }
  }

  // The chosen theme lives in the team state so every device shares it; the local
  // copy only avoids a flash of the default theme before the first state pull.
  const installTheme = () => {
    const style = installStyles('', 'theme')
    let key = ''
    let releaseTokens = null
    let activeTheme = null
    // A third-party skin's glass sliders change DSH's background tokens; the surfaces
    // follow them through --bt-skin-*, and nothing is set while the tokens are opaque.
    const skin = writeSkinSurfaceVars(document, () => (activeTheme === null ? {} : readSkinSurfaceVars(document, activeTheme)))
    let skinRaf = 0
    const scheduleSkin = () => {
      if (skinRaf) return
      if (typeof requestAnimationFrame === 'function') skinRaf = requestAnimationFrame(() => { skinRaf = 0; skin.apply() })
      else skin.apply()
    }
    const offTheme = ctx.on('theme/change', () => skin.apply())
    const isTitleOnly = (record) => {
      const target = record.target
      const el = target?.nodeType === 1 ? target : target?.parentElement
      if (el?.tagName === 'TITLE') return true
      if (record.type === 'childList' && target === document.head) {
        const nodes = [...record.addedNodes, ...record.removedNodes]
        if (nodes.length > 0 && nodes.every(node => node?.nodeType === 1 && node.tagName === 'TITLE')) return true
      }
      return false
    }
    // A skin may write the tokens itself (some set them straight on the document); the
    // composed value is what counts, so re-read whenever the tokens may have moved.
    const observer = typeof MutationObserver === 'function' ? new MutationObserver((records) => {
      if (records.length > 0 && records.every(isTitleOnly)) return
      scheduleSkin()
    }) : null
    if (observer !== null) {
      observer.observe(document.body, { attributes: true, attributeFilter: ['style', 'data-ds-dark-theme'] })
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] })
      observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    }
    const render = () => {
      const snapshot = roster.getSnapshot()
      const prefs = snapshot.ready ? snapshot.prefs ?? {} : savedPrefs
      const themes = allThemes()
      const id = themes[prefs.theme] ? prefs.theme : 'deepseek'
      const accent = isHex(prefs.accent) ? prefs.accent : undefined
      const motion = prefs.motion === 'quiet' || prefs.motion === 'lively' ? prefs.motion : 'normal'
      const layout = layoutOf(prefs)
      const effects = effectsOf(prefs)
      const width = widthOf(prefs)
      const flatWidth = flatWidthOf(prefs)
      const work = ['full', 'compact'].includes(prefs.workStatus) ? prefs.workStatus : 'star'
      const glass = prefs.glass === 'solid' || prefs.glass === 'clear' ? prefs.glass : 'frosted'
      const next = `${id}|${accent ?? ''}|${motion}|${layout}|${effects}|${width}|${flatWidth}|${work}|${glass}|${registry.getSnapshot()}`
      if (next === key) return
      key = next
      if (document.body.dataset.btMotion !== motion) document.body.dataset.btMotion = motion
      if (document.body.dataset.btLayout !== layout) document.body.dataset.btLayout = layout
      if (document.body.dataset.btEffects !== effects) document.body.dataset.btEffects = effects
      if (document.body.dataset.btWork !== work) document.body.dataset.btWork = work
      if (glass === 'frosted') delete document.body.dataset.btGlass
      else if (document.body.dataset.btGlass !== glass) document.body.dataset.btGlass = glass
      if (WINDOWS && document.body.dataset.btOs !== 'windows') document.body.dataset.btOs = 'windows'
      const msgW = String(width / 100)
      if (document.body.style.getPropertyValue('--bt-msg-w') !== msgW) document.body.style.setProperty('--bt-msg-w', msgW)
      const flatW = String(flatWidth / 100)
      if (document.body.style.getPropertyValue('--bt-flat-w') !== flatW) document.body.style.setProperty('--bt-flat-w', flatW)
      style.textContent = themeCss(themes[id], accent)
      activeTheme = themes[id]
      skin.apply()
      const release = releaseTokens
      releaseTokens = ctx.theme.overrideTokens('anbot', shellTokens(themes[id]))
      if (typeof release === 'function') release()
      if (snapshot.ready) {
        try { localStorage.setItem(PREFS_KEY, JSON.stringify({ theme: prefs.theme, accent: prefs.accent, motion: prefs.motion, layout: prefs.layout, effects: prefs.effects, width: prefs.width, flatWidth: prefs.flatWidth, thinking: prefs.thinking, defaultBotModel: prefs.defaultBotModel, enterToSend: prefs.enterToSend, workStatus: prefs.workStatus, workOrb: prefs.workOrb, workMetrics: prefs.workMetrics, orbSpeed: prefs.orbSpeed, loadingStyle: prefs.loadingStyle, subagentStyle: prefs.subagentStyle, glass: prefs.glass })) } catch { /* storage unavailable */ }
      }
    }
    render()
    const offRoster = roster.subscribe(render)
    const offRegistry = registry.subscribe(render)
    return () => {
      offRoster()
      offRegistry()
      offTheme()
      if (skinRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(skinRaf)
      observer?.disconnect()
      skin.clear()
      try {
        if (typeof releaseTokens === 'function') releaseTokens()
      } finally {
        delete document.body.dataset.btMotion
        delete document.body.dataset.btLayout
        delete document.body.dataset.btEffects
        delete document.body.dataset.btWork
        delete document.body.dataset.btGlass
        delete document.body.dataset.btOs
        document.body.style.removeProperty('--bt-msg-w')
        document.body.style.removeProperty('--bt-flat-w')
        style.remove()
      }
    }
  }

  ctx.effect(() => {
    const hub = { registerShape, registerTheme, themes: () => Object.keys(allThemes()), shapes: () => Object.keys(SHAPES) }
    const queued = Array.isArray(window.dshBotQueue) ? window.dshBotQueue : []
    window.dshBot = hub
    window.dshBotQueue = { push: (task) => { try { task(hub) } catch (error) { console.warn('[anbot] registration', error); noteClientError('registration', error) } } }
    for (const task of queued) window.dshBotQueue.push(task)
    return () => {
      if (window.dshBot === hub) delete window.dshBot
      delete window.dshBotQueue
    }
  }, 'anbot: registry')

  ctx.inject(['shortcuts'], scope => { scope.effect(() => holdShellShortcuts(scope.shortcuts), 'anbot: settings shortcut') })

  // DSH's own changes-review tab opens by resource address in the right column. A window
  // without that column never provides the service; the change row then says it cannot
  // open the review instead of doing nothing.
  let openReview
  ctx.inject(['sidebarRight'], (scope) => {
    openReview = changes => scope.sidebarRight.openResource(`dsh-resource://changes-review/session/${encodeURIComponent(changes.sessionId)}/${changes.seq}/${changes.turn}`)
    scope.effect(() => () => { openReview = undefined }, 'anbot: change review opener')
  })
  // The one jump into the review: DSH's tab belongs to the Session the shell shows, so the
  // member's Session opens first, and the tab is asked for once its column is mounted.
  // Keeping it here means a future review that can stay in the group replaces one function.
  const openChangesReview = (changes, tries = 60) => {
    actions.openSession(changes.sessionId)
    let left = tries
    const timer = setInterval(() => {
      if (mainView() === changes.sessionId) {
        try {
          openReview(changes)
          clearInterval(timer)
          return
        } catch { /* the Session's column is still mounting */ }
      }
      if ((left -= 1) <= 0) {
        clearInterval(timer)
        actions.notice(t('This window cannot open the change review'))
      }
    }, 100)
  }

  const after = promise => promise.then(async (value) => { await pull().catch(() => {}); return value })
  // A Bot id or a group chat id, or any part of either's chat, opens the current part.
  const partFor = (id) => {
    const snapshot = roster.getSnapshot()
    const bot = snapshot.byId[id]
    if (bot !== undefined) return currentPart(bot)
    const room = snapshot.roomsById[id]
    return room === undefined ? id : (room.sessionId ?? room.id)
  }
  // Sessions owned by an Agent, including ones adopted before the roster caught up.
  const agentSessions = (agentId) => {
    const ids = [...(roster.getSnapshot().agentsById[agentId]?.sessions ?? [])]
    for (const [id, owner] of pendingAdopt) if (owner === agentId && !ids.includes(id)) ids.push(id)
    return ids
  }
  const latestAgentSession = (agentId, list) => agentSessions(agentId)
    .sort((a, b) => (list.byId[b]?.updatedAt ?? 0) - (list.byId[a]?.updatedAt ?? 0))[0]
  const mainView = () => Object.values(ctx.sessions.list.getSnapshot().byId ?? {}).find(session => (session?.retainedBy?.mainView ?? 0) > 0)?.id
  // A Session the Host made a moment ago is not in the shell's list yet, so the main view
  // would keep showing the chat that was there before — for a Bot the user just opened,
  // that reads as "the new Bot loaded someone else's conversation" (#1196). The asked-for
  // Bot stays over that chat until its Session is the one on screen, or the user opens
  // something else. A long wait changes the note and asks for the list again; it does
  // not uncover the previous conversation.
  const ownerOfSession = (sessionId) => {
    const snapshot = roster.getSnapshot()
    if (snapshot.byId[sessionId] !== undefined) return snapshot.byId[sessionId]
    if (snapshot.roomsById[sessionId] !== undefined) return snapshot.roomsById[sessionId]
    return Object.values(snapshot.byId).find(bot => currentPart(bot) === sessionId)
      ?? Object.values(snapshot.roomsById).find(room => (room.sessionId ?? room.id) === sessionId)
  }
  // Monotonic counter so a slower async `landOn` pull never overrides a newer navigation.
  let navSeq = 0
  const openingWait = bindOpeningWait(ui, {
    onSlow: () => { void Promise.resolve(ctx.sessions.refresh?.()).catch(quietly('refresh sessions')) },
  })
  const beginOpening = (target) => {
    const owner = ownerOfSession(target)
    openingWait.begin({ target, id: owner?.id ?? target, name: owner?.name ?? '' })
  }
  const endOpening = () => { openingWait.end() }
  const show = listedOpener({ list: ctx.sessions.list, refresh: () => Promise.resolve(ctx.sessions.refresh?.()).catch(quietly('refresh sessions')), open: (target) => { expected = target; ctx.uiWorkspace.openSession(target) }, current: mainView, begin: beginOpening, done: endOpening })
  // Whether the open Bot panel is folded away for lack of room: its opener then
  // means "show it" (the column yields), not "close it". A panel shown because
  // the column already yielded is not folded, so its opener closes it.
  const panelFolded = (view) => {
    const state = ui.getSnapshot()
    if (state.details === null) return false
    const f = frame.getSnapshot()
    return frameLayout({ viewport: f.viewport, sidebarWidth: f.sidebarWidth, pref: sidebarPref.getSnapshot(), drawer: state.leftDrawer, panel: { view: view ?? state.view, yielded: state.panelYield === true } }).panel === 'folded'
  }
  const yieldBrowser = state => state.panelYield === true || panelFolded('browser')
  // Bot mode's view must hold a team conversation; an outside Session wears the
  // Bot skin without one. Runs whenever the surface is (or stays) Bot mode —
  // including a cold start, where no setSurface call ever fires.
  const homeToMainBot = () => {
    const snapshot = roster.getSnapshot()
    if (!snapshot.ready || !snapshot.mainBotId) return
    const main = mainView()
    if (main !== undefined && snapshot.byId[main] === undefined && snapshot.roomsById[main] === undefined) {
      actions.openSession(snapshot.mainBotId)
    }
  }
  const ensureBotHome = () => {
    if (roster.getSnapshot().ready) homeToMainBot()
    else {
      const off = roster.subscribe(() => {
        if (!roster.getSnapshot().ready) return
        off()
        homeToMainBot()
      })
    }
  }
  const leavePanel = () => leaveMainPanel(ctx)
  const actions = {
    ...teamActions({ call, after, partFor, roster, ui, live, cards, heldCards, turnClock, panelFolded, questionDrafts, sessionBot: sessionBotOf }),
    // The files a group row names open DSH's own review tab for that turn. The tab reads
    // the changes of the Session the shell shows, so that Session is opened first; the same
    // call then retries until its right column is mounted. This jump is the one place a
    // different place for the review (in the group, or a review that carries its Session)
    // would replace. A summary the Host no longer serves, or a window without the column,
    // says so instead of doing nothing.
    openChanges: async (changes) => {
      if (changes === null || typeof changes !== 'object' || typeof changes.sessionId !== 'string'
        || !Number.isInteger(changes.seq) || !Number.isInteger(changes.turn)) return
      let available = false
      try { available = (await call('changes-check', { sessionId: changes.sessionId, seq: changes.seq })) === true } catch { available = false }
      if (!available) { actions.notice(t('These changes are no longer available')); return }
      if (openReview === undefined) { actions.notice(t('This window cannot open the change review')); return }
      openChangesReview(changes)
    },
    learningAnswer: (id, approve) => after(call('learning-answer', { id, approve })),
    proposeImprovement: (taskId) => after(call('task-improvement-propose', { taskId })),
    // A workflow run (workflow-runs.js) is stopped through its job, and one that ended
    // badly is put aside. Saving writes a `.wf.js` file; running again starts a fresh job.
    stopWorkflow: runId => call('workflow-run-cancel', { runId }),
    // A run the engine held at its budget goes on under a higher ceiling. No release asks
    // the host for one more budget.
    continueWorkflow: (runId, release) => call('workflow-run-continue', { runId, ...(release === undefined ? {} : { release }) }),
    dismissWorkflow: runId => call('workflow-run-dismiss', { runId }),
    workflowSave: (runId, sessionId) => actions.openWorkflowSave(runId, sessionId),
    onWorkflowSaved: (_runId, definition) => {
      actions.closeWorkflowSave()
      if (definition?.name) actions.notice(t('Saved workflow “{name}”', { name: definition.name }))
      void pull()
    },
    workflowAgain: async (runId, sessionId) => {
      try {
        const started = await call('workflow-run-again', { runId, sessionId })
        await pull()
        if (started?.id) actions.followWorkflowRun(started)
        return started
      } catch (error) {
        actions.notice(error?.message || t('Could not start the workflow'))
        return null
      }
    },
    // A run that stopped at a boundary continues from there (workflow-journal.js). The
    // user's click starts it without the confirmation a model start gets.
    workflowResume: async (runId, sessionId) => {
      try {
        const started = await call('workflow-run-resume', { runId, sessionId })
        await pull()
        if (started?.id) actions.followWorkflowRun(started)
        return started
      } catch (error) {
        actions.notice(error?.message || t('Could not resume the workflow'))
        return null
      }
    },
    workflowRunDefinition: async (definitionId, botId, source, preset) => {
      try {
        const started = await call('workflow-run-again', { definitionId, botId, ...(source === undefined ? {} : { source }), ...(preset === undefined ? {} : { preset }) })
        await pull()
        if (started?.id) actions.followWorkflowRun(started)
        return started
      } catch (error) {
        actions.notice(error?.message || t('Could not start the workflow'))
        return null
      }
    },
    // The full-pane overlays sit above the conversation, so opening one must dismiss them
    // or the click appears to do nothing.
    isAgentSession: id => isAgentSessionId(id),
    openSession: (id) => {
      // A DSH Agent Session id lands on the plain surface, not the Bot skin.
      if (isAgentSessionId(id)) return actions.openAgentSession(id)
      leavePanel()
      navSeq += 1
      ui.set(state => (state.teamOverview || state.newChat || state.exchange || state.menu || state.palette || state.groupSearch ? { ...state, teamOverview: false, newChat: null, exchange: null, menu: null, palette: null, groupSearch: null } : state))
      setPlain(false)
      const target = partFor(id)
      show(target)
    },
    // The conversation replacements withdraw for a plain Session; set the surface
    // before the navigation so the Bot skin never flashes.
    openAgentSession: (sessionId) => {
      leavePanel()
      navSeq += 1
      ui.set(state => ({ ...state, teamOverview: false, newChat: null, exchange: null, menu: null, palette: null, groupSearch: null, details: null, view: 'details', renaming: false, tab: null, task: null, run: null, runSurface: null, workflowSave: null }))
      setPlain(true)
      show(sessionId)
    },
    addAgent: async () => {
      const agent = await after(call('add-agent'))
      if (agent?.sessions?.[0] !== undefined) actions.openAgentSession(agent.sessions[0])
      return agent
    },
    openAgent: (agentId) => {
      const agent = roster.getSnapshot().agentsById[agentId]
      if (agent === undefined) return
      const list = ctx.sessions.list.getSnapshot()
      const latest = latestAgentSession(agentId, list)
      if (latest === undefined) return actions.newAgentSession(agentId)
      actions.openAgentSession(latest)
    },
    newAgentSession: async (agentId) => {
      const agent = roster.getSnapshot().agentsById[agentId]
      if (agent === undefined) return
      // One create per Agent at a time, so two clicks in a row make one Session.
      return singleFlight(agentNewInFlight, agentId, async () => {
        const list = ctx.sessions.list.getSnapshot()
        const latest = latestAgentSession(agentId, list)
        const pending = pendingAgentSession.get(agentId)
        if (pending !== undefined && list.byId[pending] !== undefined) pendingAgentSession.delete(agentId)
        const reuse = agentSessionToReuse(list, latest, pending)
        if (reuse !== undefined) {
          actions.openAgentSession(reuse)
          return reuse
        }
        const { sessionId } = await after(call('agent-session', { agentId, workspaceId: workspaceOf(latest) }))
        if (ctx.sessions.list.getSnapshot().byId[sessionId] === undefined) pendingAgentSession.set(agentId, sessionId)
        actions.openAgentSession(sessionId)
        return sessionId
      })
    },
    archiveAgentSession: async (agentId, sessionId) => {
      await after(call('agent-archive', { agentId, sessionId }))
      const list = ctx.sessions.list.getSnapshot()
      const main = Object.values(list.byId ?? {}).find(session => (session?.retainedBy?.mainView ?? 0) > 0)?.id
      if (main !== sessionId) return
      const rest = roster.getSnapshot().agentsById[agentId]?.sessions ?? []
      if (rest.length > 0) actions.openAgent(agentId)
      else if (roster.getSnapshot().mainBotId) actions.openSession(roster.getSnapshot().mainBotId)
    },
    renameAgentSession: (agentId, sessionId, title) => after(call('agent-rename', { agentId, sessionId, title })),
    beginAgentRename: sessionId => ui.set(state => ({ ...state, renameAgent: sessionId })),
    endAgentRename: () => ui.set(state => (state.renameAgent ? { ...state, renameAgent: null } : state)),
    // Removing the Agent archives every Session it owns; one of them may fill the
    // main view, and it must not stay there wearing the Bot surface afterwards.
    removeAgent: async (agentId) => {
      const owned = agentSessions(agentId)
      const result = await after(call('remove-agent', { agentId }))
      const list = ctx.sessions.list.getSnapshot()
      const main = Object.values(list.byId ?? {}).find(session => (session?.retainedBy?.mainView ?? 0) > 0)?.id
      if (main !== undefined && owned.includes(main) && roster.getSnapshot().mainBotId) actions.openSession(roster.getSnapshot().mainBotId)
      return result
    },
    navSeq: () => navSeq,
    // `last` is the Bot or group conversation the view held before it cleared: when that
    // part was archived for a fresh one, the view goes on in the fresh one.
    landOn: async (id, last, expectedSeq) => {
      if (expectedSeq !== undefined && expectedSeq !== navSeq) return
      const seq = ++navSeq
      const currentOfLast = (snap) => {
        if (!last) return undefined
        const bot = last.kind === 'room' ? undefined : snap.byId[last.botId ?? last.id]
        if (bot !== undefined) return currentPart(bot)
        const room = snap.roomsById[last.roomId ?? last.id]
        return room === undefined ? undefined : (room.sessionId ?? room.id)
      }
      let moved = currentOfLast(roster.getSnapshot())
      if (last && (moved === undefined || moved === last.sessionId)) {
        await pull().catch(() => {})
        if (seq !== navSeq) return
        moved = currentOfLast(roster.getSnapshot())
      }
      if (seq !== navSeq) return
      const now = mainView()
      if (last && now !== undefined && now !== last.sessionId) {
        const snap = roster.getSnapshot()
        const list = ctx.sessions.list.getSnapshot()
        const nowBot = snap.byId[now]
        const nowRoom = snap.roomsById[now]
        if ((nowBot !== undefined && currentPart(nowBot) === now)
          || (nowRoom !== undefined && (nowRoom.sessionId ?? nowRoom.id) === now)
          || isAgentSessionId(now)
          || (nowBot === undefined && nowRoom === undefined && list.byId?.[now]?.blank !== true)) return
      }
      setPlain(false)
      const target = moved !== undefined && moved !== last?.sessionId ? moved : partFor(id)
      // Never try to reopen an archived part that already vanished from the list.
      if (last && target === last.sessionId && ctx.sessions.list.getSnapshot().byId?.[target] === undefined) return
      show(target)
    },
    selectPanel: (id) => { ctx.layout.selectPanel(id) },
    // The Automation page is DSH's own task manager. It is there only while DSH's
    // Automation tasks are on, so a caller asks before it counts or opens it.
    hasAutomation: () => panelRegistered(ctx, 'schedules'),
    // Open the Automation page. The Settings dialog closes before it opens, so the
    // page is not left under the dialog; without the page the team's own task list
    // takes its place.
    openAutomation: () => {
      if (!panelRegistered(ctx, 'schedules')) { actions.openSettings('schedules'); return }
      actions.closeSettings?.()
      ctx.layout.selectPanel('schedules')
    },
    // The session star map is a page of the main area, opened from the session header.
    openStarMap: (sessionId) => {
      const entry = ctx.sessions.list.getSnapshot()?.byId?.[sessionId]
      starMap.set({ sessionId, title: String(entry?.displayTitle ?? entry?.title ?? '') })
      ctx.layout.selectPanel('star-map')
    },
    starMapBack: () => ctx.layout.selectPanel(null),
    // A lead's page is a page of the main area; the column's lead row opens it, and goes
    // back to the conversation until the page is registered.
    openLead: (leadId) => {
      if (typeof leadId !== 'string' || leadId === '') return
      if (panelRegistered(ctx, `lead:${leadId}`)) ctx.layout.selectPanel(`lead:${leadId}`)
      else ctx.layout.selectPanel(null)
    },
    // A Bot's card is a page of the main area behind its chat: the chat header and the
    // old column's row menu open it. The card has its own key now that `bot:<id>` opens
    // the chat; until the key is registered, the chat is the safe place to land.
    openBot: (botId) => {
      if (typeof botId !== 'string' || botId === '') return
      if (panelRegistered(ctx, `botcard:${botId}`)) ctx.layout.selectPanel(`botcard:${botId}`)
      else actions.openSession(botId)
    },
    // From a Bot's card: its first manager's conversation, with a sentence about the
    // Bot in the composer. The draft is prepared on a borrowed reference before the
    // navigation, as DSH's input service expects.
    tellAbout: (leadId, botId) => {
      const snapshot = roster.getSnapshot()
      const lead = snapshot.byId?.[leadId]
      const bot = snapshot.byId?.[botId]
      if (lead === undefined || bot === undefined) return
      const input = ctx.get('conversation')?.input
      let reference
      try { reference = ctx.sessions.retain(lead.sessionId ?? leadId, { source: 'botCard' }) } catch { reference = undefined }
      if (reference !== undefined && typeof input?.requestDraftInitialization === 'function') {
        try {
          input.requestDraftInitialization(reference.binding, {
            prompt: `${t('About {name}:', { name: bot.name })} `,
            whenDraftExists: 'append',
          })
        } catch { /* a draft is a convenience; the conversation still opens */ }
      }
      actions.openSession(lead.id)
      if (reference !== undefined) setTimeout(() => reference.release(), 0)
    },
    // A sentence into the composer of the chat that is open, as the greeting's starter
    // buttons do: prepared on a borrowed reference, as above, and not sent.
    draftPrompt: (sessionId, prompt) => {
      if (typeof sessionId !== 'string' || sessionId === '' || typeof prompt !== 'string' || prompt === '') return
      const input = ctx.get('conversation')?.input
      let reference
      try { reference = ctx.sessions.retain(sessionId, { source: 'greeting' }) } catch { reference = undefined }
      if (reference !== undefined && typeof input?.requestDraftInitialization === 'function') {
        try { input.requestDraftInitialization(reference.binding, { prompt, whenDraftExists: 'keep' }) } catch { /* a draft is a convenience */ }
      }
      if (reference !== undefined) setTimeout(() => reference.release(), 0)
    },
    starSessionSource: (sessionId) => ctx.sessions.binding(sessionId)?.eventSource,
    starSessionEvents: (sessionId, cursor) => call('session-events', sessionEventsPayload(sessionId, cursor)),
    toggleSidebar: () => { ctx.layout.toggleSidebar() },
    // The left column's own preference: 'open', 'rail' or 'hidden'. The switch
    // remembers the shown one it hid; a drag sets the open column's width.
    setSidebarPref: (pref) => {
      const next = pref === 'rail' || pref === 'hidden' ? pref : 'open'
      sidebarSaved = { ...sidebarSaved, pref: next, ...(next === 'hidden' ? {} : { shown: next }) }
      writeSidebar(sidebarSaved)
      sidebarPref.set(next)
    },
    toggleLeftHidden: () => {
      ui.set(state => (state.leftDrawer || state.panelYield ? { ...state, leftDrawer: false, panelYield: false } : state))
      actions.setSidebarPref(toggledPref(sidebarPref.getSnapshot(), sidebarSaved.shown))
    },
    setSidebarWidth: (width) => {
      sidebarSaved = { ...sidebarSaved, width }
      writeSidebar(sidebarSaved)
      frame.set(state => (state.sidebarWidth === width ? state : { ...state, sidebarWidth: width }))
    },
    setLeftDrawer: (on) => ui.set(state => (state.leftDrawer === on ? state : { ...state, leftDrawer: on })),
    setPanelYield: (on) => ui.set(state => (state.panelYield === on ? state : { ...state, panelYield: on })),
    // Agent mode hands the surface back to the shell; everything open on the Bot
    // surface closes first so nothing stale reopens on the way back.
    surfaceMode: () => surface.getSnapshot().mode,
    setSurface: (mode) => {
      if (mode !== 'bot' && mode !== 'agent') return
      // Already there: still worth the landing check — a cold start never calls
      // setSurface, so this is also how a stuck Bot surface recovers itself.
      if (surface.getSnapshot().mode === mode) {
        if (mode === 'bot') ensureBotHome()
        return
      }
      if (mode === 'agent') {
        ui.set(state => ({ ...state, teamOverview: false, details: null, view: 'details', task: null, taskDeck: null, run: null, runSurface: null, workflowSave: null, settings: null, palette: null, groupSearch: null, newChat: null, menu: null, voice: null, exchange: null, memory: null, toast: null, goalOpen: null, goalCompose: null, approvalOpen: null }))
      }
      writeMode(mode)
      surface.set(state => ({ ...state, mode }))
      // The Bot view kept the shell's sidebar collapsed under its own column; the
      // shell's own view gets it back (below DSH_NARROW the shell decides itself).
      if (mode === 'agent' && window.innerWidth >= DSH_NARROW && frame.getSnapshot().collapsed) ctx.layout.toggleSidebar()
      if (mode !== 'bot') return
      ensureBotHome()
    },
    markUnread: id => writeUnread(id, true),
    beginVisit: (id) => {
      // A conversation a Bot started, never opened here, is unread from its start.
      const made = roster.getSnapshot().byId[id] ?? roster.getSnapshot().roomsById[id]
      const seen = seenAt[seenKey(id)] ?? (made?.createdBy && Number.isFinite(made.createdAt) ? made.createdAt : null)
      ui.set(state => ({ ...state, visits: { ...state.visits, [id]: { seen, entered: Date.now() } } }))
    },
    endVisit: (id) => {
      leaveVisits([id])
      ui.set((state) => {
        if (!(id in (state.visits ?? {}))) return state
        const visits = { ...state.visits }
        delete visits[id]
        return { ...state, visits }
      })
    },
    toggleReaction: (key, index, emoji) => {
      const reactions = reactionStore.update(saved => toggleReaction(saved, key, index, emoji), ui.getSnapshot().reactions)
      ui.set(state => ({ ...state, reactions }))
    },
    clearUnread: id => writeUnread(id, false),
  }
  Object.assign(actions, skillLedgerActions({ ctx, actions }))
  // Without the Desktop bridge these stay undefined, and no browser control renders.
  if (browsers) {
    Object.assign(actions, {
      // The globe button: the Bot's active tab in the browser view, or a new tab.
      openBrowser: (id) => {
        const bot = roster.getSnapshot().byId[id]
        if (!bot) return
        browsers.ensureTabs(bot.id)
        if (browsers.tabs.getSnapshot()[bot.id]?.active == null) browsers.openTab(bot.id)
        ui.set(state => ({ ...state, details: id, view: 'browser', renaming: false, tab: null, panelYield: yieldBrowser(state) }))
      },
      // '+' on the strip or the drawer's new-tab card: a blank tab in the browser view.
      browserNewTab: (id) => {
        const bot = roster.getSnapshot().byId[id]
        if (!bot) return null
        browsers.ensureTabs(bot.id)
        const tabId = browsers.openTab(bot.id)
        ui.set(state => ({ ...state, details: id, view: 'browser', renaming: false, tab: null, panelYield: yieldBrowser(state) }))
        return tabId
      },
      // A drawer card: its tab active, the panel on the browser view.
      browserPick: (id, tabId) => {
        const bot = roster.getSnapshot().byId[id]
        if (!bot) return
        browsers.activate(bot.id, tabId)
        ui.set(state => ({ ...state, details: id, view: 'browser', panelYield: yieldBrowser(state) }))
      },
      browserEnsure: botId => browsers.ensureTabs(botId),
      browserCloseTab: (botId, tabId) => browsers.closeTab(botId, tabId),
      browserCloseAll: (botId) => browsers.closeAll(botId),
      browserActivate: (botId, tabId) => browsers.activate(botId, tabId),
      browserShow: (tabId, box) => browsers.show(tabId, box),
      browserNavigate: (tabId, input) => browsers.navigate(tabId, input),
      browserCommand: (tabId, name) => browsers.command(tabId, name),
      browserFocus: (tabId) => browsers.focus(tabId),
      browserTakeover: bridge.views ? async botId => {
        const result = await call('browser-takeover', { botId })
        await bridge.views.hold(botId, true)
        return result
      } : undefined,
      browserStop: bridge.views ? async botId => {
        const result = await call('browser-stop', { botId })
        await bridge.views.hold(botId, true)
        return result
      } : undefined,
      // `answer` is a handoff card's { callId, outcome }; the panel's Give back sends none.
      browserGiveBack: bridge.views ? async (botId, answer = {}) => {
        const result = await call('browser-give-back', { botId, ...answer })
        await bridge.views.hold(botId, false)
        return result
      } : undefined,
      // Cookie imports, only where the bridge offers them (the desktop app): an installed
      // browser profile, a file, or pasted cookies/cURL is previewed, then applied into
      // the Bot's storage key.
      browserImport: typeof bridge.importSources === 'function' ? {
        sources: () => bridge.importSources(),
        probe: typeof bridge.importProbe === 'function' ? (source) => bridge.importProbe(source) : null,
        pick: () => bridge.importPick(),
        paste: typeof bridge.importPaste === 'function' ? (text, defaultUrl) => bridge.importPaste(text, defaultUrl) : null,
        launch: typeof bridge.importLaunch === 'function' ? (source) => bridge.importLaunch(source) : null,
        openPermission: typeof bridge.importOpenPermission === 'function' ? () => bridge.importOpenPermission() : null,
        live: (source, close, requestId) => bridge.importLive(source, close, requestId),
        apply: (botId, pending, options) => bridge.importApply(`bot:${botId}`, pending, options),
        cancel: (pending) => bridge.importCancel(pending),
      } : null,
    })
  }
  // Whether AccountLauncher holds the shell's settings seat; FooterAccount steps aside if so.
  actions.signInEntry = () => ctx.slots.entries?.('settings.models.sign-in')?.[0] ?? null
  actions.canSignIn = () => Boolean(actions.signInEntry())
  actions.signIn = () => ui.set(state => ({ ...state, signIn: (state.signIn ?? 0) + 1 }))
  actions.closeSignIn = () => ui.set(state => ({ ...state, signIn: null }))
  actions.accountT = () => ctx.get('locale').bind('settings.account')
  // The account menu reads the shell's own theme preference and language catalog.
  const themeMode = createSource({ mode: 'light' })
  ctx.effect(() => {
    const read = () => {
      const snapshot = ctx.get('theme')?.getTheme?.()
      const mode = snapshot?.active?.colorScheme === 'light' ? 'light' : 'dark'
      themeMode.set(value => (value.mode === mode ? value : { mode }))
    }
    read()
    return ctx.on('theme/change', read)
  }, 'anbot: account menu theme')
  actions.accountTheme = { getSnapshot: themeMode.getSnapshot, subscribe: themeMode.subscribe, setMode: mode => ctx.get('theme')?.setTheme?.(mode) }
  actions.accountLocale = () => ctx.get('locale')
  actions.botRoutes = leadId => call('bot-routes', { leadId })
  actions.botCard = (botId, signal) => call('bot-card', { id: botId }, signal)
  // Anbot's own Plugins panel works consistently in both the desktop app and plugin mode.
  actions.hasPlugins = () => true
  actions.openPlugins = (focus = null) => actions.openSettings('plugins', focus)
  // DSH's public plugin catalog, the same action its 「更多」 menu opens. The app's profile may
  // keep the plugin manager off, so the entry only shows while the service is there.
  actions.canBrowsePlugins = () => ctx.get('pluginNavigation') !== undefined
  actions.browsePlugins = () => {
    const navigation = ctx.get('pluginNavigation')
    if (navigation === undefined) return false
    navigation.openList()
    return true
  }
  // The Voice Input plugin's speech Remote; absent while that plugin is off.
  actions.speech = () => ctx.get('remote.speech') ?? undefined
  // The Automation page's own list: the Host's task catalog, the source its
  // "Enabled" tab counts. The team's own view knows only the team's tasks, so
  // the two can disagree; this is the page's answer. Absent while DSH's
  // Automation tasks are off.
  actions.scheduleCatalog = async () => {
    const remote = ctx.get('remote.schedule')
    if (!remote || typeof remote.catalog !== 'function') return undefined
    try {
      const result = await remote.catalog()
      return result?.ok === true ? result.value : undefined
    } catch {
      return undefined
    }
  }
  // DSH owns its settings modal now (native fusion), so it cannot be opened from here; the
  // DeepSeek key is entered on Anbot's own Models page, which this flow already owns.
  actions.openHarnessOnboarding = () => actions.openSettings('models')
  // With the plugin manager mounted, setup is its bundle page (the model's size
  // and download notes live there). Where it is not mounted — the desktop app's
  // profile has no plugin manager — the speech Remote prepares the provider
  // itself, and the voice pane follows its progress.
  actions.voiceSetup = (providerId) => {
    const navigation = ctx.get('pluginNavigation')
    if (navigation !== undefined) return { navigate: () => navigation.openBundle(VOICE_BUNDLE) }
    const speech = ctx.get('remote.speech')
    return speech === undefined || providerId === undefined ? null : { prepare: () => requestPreparation(speech, providerId) }
  }
  // The full text the voice chat reads aloud: the turn's closing Assistant
  // message, not the turn outline's bounded preview. undefined while the chat
  // view has not materialized the turn; null when the Session is not bound.
  actions.closingReply = (sessionId, turn) => {
    try {
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) return null
      return closingReplyText(ctx.uiConversation.binding(binding).target('chat').getSnapshot(), turn)
    } catch {
      return null
    }
  }
  actions.seatAccount = on => ui.set(state => (state.accountSeated === on ? state : { ...state, accountSeated: on }))
  // The install runs on the host; the check loop follows it every two seconds.
  actions.installUpdate = async () => {
    const value = await call('update-install')
    update.set(previous => ({ ...previous, ...value }))
    wakeUpdate()
  }
  // The DSH the newest released Anbot verified installs the same way.
  actions.installDshUpdate = async () => {
    const dsh = await call('dsh-update-install')
    update.set(previous => ({ ...previous, dsh }))
    wakeUpdate()
  }
  // The app's panel installs whatever its updater found by now, so it opens only
  // while that is still the verified version.
  actions.openAppUpdates = async (verified) => {
    const app = await appUpdates?.status?.()
    if (app) update.set(previous => ({ ...previous, app }))
    if (sameVersion(app?.version, verified)) await appUpdates.open()
  }
  actions.checkUpdate = async () => {
    const value = await call('update-check', { fresh: true })
    update.set(previous => ({ ...value, app: previous.app, ownApp: previous.ownApp }))
    wakeUpdate()
  }
  // The app's own updater answers through its bridge; the state it pushes back re-renders
  // the About row.
  actions.checkOwnApp = async () => { await ownAppUpdates?.check?.() }
  actions.installOwnApp = async () => { await ownAppUpdates?.install?.() }
  actions.openOwnApp = async () => { await ownAppUpdates?.open?.() }
  actions.downloadOwnApp = async () => { await ownAppUpdates?.download?.() }
  actions.setOwnAppAutoUpdate = async (enabled) => { await ownAppUpdates?.setAutoUpdate?.(enabled === true) }
  // The desktop app's own way out: the window can end the app and start it again.
  Object.assign(actions, appLifecycleActions(globalThis.anbotApp))
  const browserPages = browsers?.pages ?? createSource({})
  const browserTabs = browsers?.tabs ?? createSource({})
  const browserHolds = browsers?.holds ?? createSource({})

  // The desktop app carries the floating indicator and the tray entries, and reads the
  // OS idle time for the foreground gate; the entries and the pushes ride its bridge.
  const appComputer = globalThis.anbotApp
  if (typeof appComputer?.computer === 'function') {
    ctx.effect(() => {
      const nameOf = id => roster.getSnapshot().byId[id]?.name ?? 'a Bot'
      const sync = () => {
        const live = computer.getSnapshot()
        const name = id => nameOf(id)
        const look = id => lookOf(roster.getSnapshot().byId[id])
        const rows = (live.leases ?? []).map(entry => ({
          botId: entry.botId,
          name: name(entry.botId),
          app: entry.kind === 'foreground' ? t('In the foreground') : entry.appName,
          label: entry.kind === 'foreground' ? t('{name} · foreground', { name: name(entry.botId) }) : `${name(entry.botId)} · ${entry.appName}`,
          color: look(entry.botId).color,
          avatar: look(entry.botId).image,
        }))
        for (const [botId, entry] of Object.entries(live.bots ?? {})) {
          if (entry.waitingFor === 'user-idle') rows.push({ botId, waiting: true, name: name(botId), app: t('waits for the computer'), label: t('{name} waits for the computer', { name: name(botId) }), color: look(botId).color, avatar: look(botId).image })
        }
        appComputer.computer({
          rows,
          labels: { stop: t('Stop'), stopAll: t('Stop all'), letGo: t('Let it continue') },
        })
      }
      sync()
      return computer.subscribe(sync)
    }, 'anbot: computer indicator')
  }
  if (typeof appComputer?.computerCursor === 'function') {
    ctx.effect(() => {
      // Cursor events get their own long-poll: the shared state poll drops to
      // 10 s while the window is hidden, far too slow for an on-screen cursor.
      let dead = false
      let wakeEnabled = null
      let cancelPause = null
      const waitEnabled = () => new Promise((resolve) => {
        if (dead || roster.getSnapshot().computer?.enabled === true) { resolve(); return }
        wakeEnabled = resolve
      })
      const pause = ms => new Promise((resolve) => {
        if (dead) { resolve(); return }
        const timer = setTimeout(() => {
          if (cancelPause === cancel) cancelPause = null
          resolve()
        }, ms)
        const cancel = () => {
          clearTimeout(timer)
          if (cancelPause === cancel) cancelPause = null
          resolve()
        }
        cancelPause = cancel
      })
      const notifyEnabled = () => {
        if (wakeEnabled) { const fn = wakeEnabled; wakeEnabled = null; fn() }
      }
      const offRoster = roster.subscribe(() => {
        if (roster.getSnapshot().computer?.enabled === true) notifyEnabled()
      })
      const run = async () => {
        let after = 0
        while (!dead) {
          if (roster.getSnapshot().computer?.enabled !== true) { await waitEnabled(); continue }
          try {
            const reply = await call('computer-cursor-wait', { after })
            if (dead) break
            for (const event of reply?.events ?? []) {
              if (Number.isFinite(event.seq) && event.seq > after) after = event.seq
              if (Number.isFinite(event.t) && Number.isFinite(reply?.now) && reply.now - event.t > 3000) continue
              appComputer.computerCursor({ ...event, color: lookOf(roster.getSnapshot().byId[event.botId]).color, avatar: lookOf(roster.getSnapshot().byId[event.botId]).image })
            }
          } catch {
            if (!dead) await pause(2000)
          }
        }
      }
      void run()
      return () => { dead = true; offRoster(); notifyEnabled(); cancelPause?.() }
    }, 'anbot: computer cursor')
  }
  if (typeof appComputer?.idleSeconds === 'function') {
    ctx.effect(() => {
      let timer = 0
      const push = () => {
        const current = roster.getSnapshot()
        if (current.computer?.enabled !== true) return
        // Read OS idle time whenever a Bot can claim foreground control or is waiting for idle.
        if (!needsIdleSample(computer.getSnapshot(), current.computer)) return
        void Promise.resolve(appComputer.idleSeconds()).then((idle) => {
          if (Number.isFinite(idle)) call('computer-user-active', { idleSeconds: idle }).catch(() => {})
        }).catch(() => {})
      }
      const sync = () => {
        const enabled = roster.getSnapshot().computer?.enabled === true
        if (enabled && !timer) timer = setInterval(push, 2000)
        else if (!enabled && timer) { clearInterval(timer); timer = 0 }
      }
      sync()
      const offRoster = roster.subscribe(sync)
      return () => { offRoster(); if (timer) clearInterval(timer) }
    }, 'anbot: computer user active')
  }
  if (typeof appComputer?.onComputerAction === 'function') {
    ctx.effect(() => {
      const off = appComputer.onComputerAction(({ kind, botId }) => {
        if (kind === 'stop') void actions.computerStop(botId)
        else if (kind === 'stopall') void actions.computerStop(null, true)
        else if (kind === 'letgo') void actions.computerAllowForeground(botId)
      })
      return () => { if (typeof off === 'function') off() }
    }, 'anbot: computer actions')
  }
  // The account's status as the interface keeps it: the first screen and the account menu read it.
  const account = createAccountStore(actions)
  actions.accountStore = account
  const face = () => ({ actions, hooks: { roster, ui, account, starMap, activity, work, memoryNews, registry, turnClock, live, computer, cards, heldCards, rescuedDrafts: questionDrafts.rescued, browserPages, browserTabs, browserHolds, surface, update, frame, sidebarPref, workflow, panelInfo: ctx.layout?.panelInfo } })
  // Since DSH 0.2.1-alpha.3 user text is drawn by rules and a content factory, not the
  // primitives' text projection; the user's bubble draws with either (user-message.js).
  const hostDrawsUserText = typeof ctx.uiConversation.userText?.register === 'function'
  // Anbot's own rows in the `/` menu of a Bot chat and a group chat (the DSH rows stay;
  // the host module stops their execution there).
  ctx.effect(() => installCommandActions(ctx, { roster, actions }), 'anbot: bot command actions')
  // Anbot's pages are sections of DSH's own settings modal (native fusion, #292); the old
  // Anbot dialog stays for the flows that open it directly, without holding DSH's seat.
  ctx.effect(() => installSettingsSections(ctx, { face }), 'anbot: settings sections')
  // The queue dock's per-session verbs, supplied the way the shell's own dock
  // injects them (the session facade and the conversation service).
  const queueFace = (sessionId) => ({
    ...face(),
    updateQueue: async (itemId, action) => (await ctx.sessions.binding(sessionId)?.session?.updateQueue(itemId, action)) ?? { ok: false },
    loadImage: (attachment) => ctx.uiConversation.imageUrl(sessionId, attachment),
  })
  // A deleted Bot or group takes its kept draft (and any part-keyed rescued draft) with it.
  ctx.effect(() => {
    let chats = null
    return roster.subscribe(() => {
      const snapshot = roster.getSnapshot()
      if (!snapshot.ready) return
      const now = new Map()
      for (const bot of snapshot.bots) {
        const ids = [bot.id, bot.sessionId, ...(bot.parts ?? [])].filter(id => typeof id === 'string' && id !== '')
        now.set(bot.id, [...new Set(ids)])
      }
      for (const room of snapshot.rooms) {
        const ids = [room.id, room.sessionId, ...(room.ownParts ?? [])].filter(id => typeof id === 'string' && id !== '')
        now.set(room.id, [...new Set(ids)])
      }
      if (chats !== null) {
        const goneChats = []
        const goneAll = []
        for (const [chatId, prevIds] of chats) {
          if (now.has(chatId)) continue
          goneChats.push(chatId)
          for (const id of prevIds) goneAll.push(id)
        }
        if (goneChats.length > 0) {
          pruneDrafts(goneChats)
          questionDrafts.pruneChats([...new Set(goneAll)])
        }
      }
      chats = now
    })
  }, 'anbot: drafts of removed chats')
  // Move unsubmitted question-card text back to the main composer when a pending
  // question disappears externally (never on explicit submit, skip, scroll, or switch).
  ctx.effect(() => {
    const offRoster = roster.subscribe(() => { questionDrafts.reconcileRoster(roster.getSnapshot()) })
    const sessionStatus = ctx.get('uiSession')?.sessionStatus
    const offStatus = sessionStatus?.subscribe?.(() => { questionDrafts.reconcileBlocking(sessionStatus.getSnapshot(), roster.getSnapshot()) })
    return () => { offRoster(); offStatus?.() }
  }, 'anbot: rescue interrupted question drafts')
  ctx.effect(() => noticeApprovals({
    work,
    roster,
    shownSession: () => Object.values(ctx.sessions.list.getSnapshot().byId ?? {}).find(session => (session?.retainedBy?.mainView ?? 0) > 0)?.id,
    openSession: id => actions.openSession(id),
  }), 'anbot: approval notifications')
  const assistantFace = (sessionId) => {
    const binding = ctx.sessions.binding(sessionId)
    if (binding === undefined) throw new Error(`anbot: unknown session "${sessionId}"`)
    const chat = ctx.uiConversation.binding(binding).target('chat')
    return { ...face(), fileMentions: fileMentionSource(ctx, sessionId), keyedHooks: {
      turnSteps: (turn) => {
        const snapshot = chat.getSnapshot()
        if (snapshot === undefined) throw new Error('anbot: Chat target is unavailable')
        return snapshot.nodes.turnDataSource(Number(turn), 'assistant-step')
      },
      turnContext: (turn) => {
        const snapshot = chat.getSnapshot()
        if (snapshot === undefined) throw new Error('anbot: Chat target is unavailable')
        return snapshot.nodes.turnDataSource(Number(turn), 'context')
      },
    } }
  }

  // The dock lives outside the chat snapshot, so it subscribes for the turn that
  // owns a card. Until that turn closes, the card stays by the composer.
  actions.turnFacts = (sessionId) => {
    try {
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) return { turns: undefined, openTurn: undefined }
      const conversation = ctx.uiConversation.binding(binding)
      const chat = conversation.target('chat').getSnapshot()
      return { turns: chat?.timeline?.turns, openTurn: conversation.openTurn.getSnapshot() }
    } catch {
      return { turns: undefined, openTurn: undefined }
    }
  }
  actions.watchTurns = (sessionId, listener) => {
    try {
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) return () => {}
      const conversation = ctx.uiConversation.binding(binding)
      const offChat = conversation.target('chat').subscribe(listener)
      const offOpen = conversation.openTurn.subscribe(listener)
      return () => { offChat(); offOpen() }
    } catch {
      return () => {}
    }
  }
  // Enter on an empty composer while the Bot works sends the user's queued
  // messages into the running turn (the "+" owns the key; #839).
  actions.steerQueued = async (sessionId) => {
    const session = ctx.sessions.binding(sessionId)?.session
    if (session === undefined) return
    if (await steerQueued(session) === 'failed') {
      actions.reportError(new Error(t('Couldn’t steer the queued messages. Try again.')), 'steer-queue')
    }
  }
  // The shell's own draft intake, for files a chat's draft gets back (draft-keep.js).
  actions.draftFiles = (ids) => {
    const conversation = ctx.get('conversation')
    if (ids.length === 0 || typeof conversation?.resolveDraftAttachments !== 'function') return []
    return conversation.resolveDraftAttachments(ids).map(item => ({ kind: item.kind, file: item.file }))
  }
  actions.restoreDraftFiles = (sessionId, files) => {
    const conversation = ctx.get('conversation')
    if (typeof conversation?.createDrafts !== 'function') return []
    return conversation.createDrafts(sessionId, files, true).map(item => item.id)
  }
  actions.releaseDraftFiles = (ids) => {
    const conversation = ctx.get('conversation')
    if (typeof conversation?.releaseDraftAttachment !== 'function') return
    for (const id of ids) conversation.releaseDraftAttachment(id)
  }
  // A terminal tab in DSH's right column, only where the terminal plugin
  // registered its type and the column face is there.
  actions.canOpenTerminal = () => ctx.get('sidebarRight') !== undefined && ctx.get('sidebarRightTabs')?.get('terminal') !== undefined
  // The tabs of the terminals a shown Bot starts, as DSH's own header opens them.
  actions.watchAgentTerminals = sessionId => watchAgentTerminals(ctx.slots, sessionId, error => actions.reportError(error, 'right-sidebar'))
  actions.newTerminal = () => {
    // The column takes the drawer's space: hand it over first.
    actions.closePanel()
    try {
      ctx.get('sidebarRight')?.openTab('terminal')
    } catch (error) {
      actions.reportError(error, 'right-sidebar')
    }
  }
  // The same hand-off for DSH's files tab, where that plugin registered it.
  actions.canOpenFiles = () => ctx.get('sidebarRight') !== undefined && ctx.get('sidebarRightTabs')?.get('files') !== undefined
  actions.openFiles = () => {
    actions.closePanel()
    try {
      ctx.get('sidebarRight')?.openTab('files')
    } catch (error) {
      actions.reportError(error, 'right-sidebar')
    }
  }

  // The drawer and DSH's right column never share the window: whichever the
  // user asked for last wins. The column's state is read off the frame's
  // attributes through a MutationObserver. `mounted` moves before the DOM of a
  // Session switch does, so a switch opens a timed window (createSwitchWindow):
  // an attribute batch inside it is the switch revealing that Session's own
  // column — the drawer wins and folds it back — while one outside it is the
  // user's own opening and takes the space.
  ctx.effect(() => {
    const sidebar = ctx.get('sidebarRight')
    if (!sidebar) return undefined
    let open = rightColumnOpen(document)
    // Long enough for a fullscreen panel's slide, which reports only once it ends.
    const switchWindow = createSwitchWindow(done => setTimeout(done, 400))
    const collapseColumn = () => {
      try {
        if (sidebar.isExpanded()) sidebar.toggleExpanded()
      } catch (error) {
        actions.reportError(error, 'right-sidebar')
      }
    }
    const observer = new MutationObserver(() => {
      const next = rightColumnOpen(document)
      const opening = next && !open
      open = next
      const verdict = opening ? columnOpened(ui.getSnapshot().details !== null, switchWindow.pending) : null
      if (verdict === 'close-drawer') actions.closePanel()
      else if (verdict === 'collapse-column') collapseColumn()
    })
    observer.observe(document.documentElement, {
      subtree: true, attributes: true, attributeFilter: RIGHTBAR_ATTRIBUTES,
    })
    const offMounted = sidebar.mounted.subscribe(() => switchWindow.moved())
    let drawer = ui.getSnapshot().details !== null
    const offUi = ui.subscribe(() => {
      const next = ui.getSnapshot().details !== null
      if (next && !drawer && drawerOpened(rightColumnOpen(document)) === 'collapse-column') collapseColumn()
      drawer = next
    })
    return () => { observer.disconnect(); offMounted(); offUi() }
  }, 'anbot: one right panel')

  // The diff review and the task list are DSH's. Their close either sits in the
  // caption drag band or on a float that inherits pointer-events:none, so a
  // click never lands. Arm a close the user can reach, and close the review
  // through the column's own service.
  ctx.effect(() => {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function' || document.documentElement === null) return undefined
    const closeReview = () => {
      const sidebar = ctx.get('sidebarRight')
      try {
        closeReviewTab(sidebar, reviewTabId(document))
      } catch (error) {
        actions.reportError(error, 'right-sidebar')
      }
    }
    let frame = 0
    let timer = 0
    const run = () => armClosablePanels(document, {
      closeReview,
      labels: { review: t('Close the review'), todo: t('Close task list'), panel: t('Close panel') },
    })
    const schedule = () => {
      if (frame !== 0 || timer !== 0) return
      if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(() => { frame = 0; run() })
      else timer = setTimeout(() => { timer = 0; run() }, 0)
    }
    run()
    if (typeof MutationObserver !== 'function') return undefined
    const observer = new MutationObserver(schedule)
    observer.observe(document.documentElement, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      if (frame !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      if (timer !== 0) clearTimeout(timer)
    }
  }, 'anbot: closable panels')

  // A Bot surface owns the cells it shadows. It starts far below the -10 that plugins
  // commonly use and goes below whatever already holds the cell, so a plugin that
  // shadows the same cell neither breaks the install nor shows through.
  const BOT_PRIORITY = -100
  const shadow = (name, options, component) => ctx.slots.inject(name, () => ctx.slots.register({
    name, ...options, ...(options.priority === undefined ? {} : { priority: freePriority(ctx.slots.entries(name), options) }),
  }, component))
  const installHeader = () => ctx.slots.inject('conversation.session.header', () => installHeaderNavigation(ctx.slots, () => ({ ...face(), PendingLearning }), HeaderPill, BOT_PRIORITY))

  // The "@" menu's Bot group and the chats "+" references. The composer's controller
  // for a Session is the shell's own, so the chats open at its caret.
  let atMenu = null
  const installAtMenu = () => {
    const fiber = ctx.inject(['inputTriggers'], (scope) => {
      scope.effect(() => {
        const triggers = scope.inputTriggers
        const controllerOf = (sessionId) => {
          const binding = ctx.sessions.binding(sessionId)
          return binding === undefined ? undefined : triggers.sessionOf(binding.ctx)
        }
        const launched = sessionId => controllerOf(sessionId)?.launcher.getSnapshot() === CHATS_SOURCE
        const offs = [
          ...atSources({ roster, sessions: ctx.sessions, launched, iconFor: menuIcons(roster) }).map(source => triggers.registerSource(source)),
          triggers.registerSource(sideSource({ roster, actions })),
        ]
        atMenu = { controllerOf }
        return () => {
          atMenu = null
          for (const off of offs) off()
        }
      }, 'anbot: @ menu')
    })
    return () => fiber.dispose()
  }
  actions.canReferenceChat = () => atMenu !== null
  actions.referenceChat = (sessionId, span) => {
    const controller = atMenu?.controllerOf(sessionId)
    if (controller === undefined || span === undefined) return
    controller.toggleSource(CHATS_SOURCE, { trigger: '@', query: '', quoted: false, position: 'inline', span })
  }

  // The panel's yield flag and the drawer's flag follow the frame: opening (or
  // re-aiming) a panel that does not fit yields the column to the rail; a panel
  // that fits again, or is closed, and a drawer that no longer applies drop
  // their flags.
  const installFrameSync = () => {
    let lastDetails = ui.getSnapshot().details
    const sync = () => {
      const s = ui.getSnapshot()
      const f = frame.getSnapshot()
      // Only a fresh open counts: a folded panel that just follows the chat to
      // another subject is not the user asking to see it — the openers in
      // team-actions carry the yield themselves.
      const opened = s.details !== null && lastDetails === null
      lastDetails = s.details
      const layout = frameLayout({ viewport: f.viewport, sidebarWidth: f.sidebarWidth, pref: sidebarPref.getSnapshot(), drawer: s.leftDrawer === true, panel: s.details === null ? null : { view: s.view, yielded: false } })
      if (s.details === null) {
        if (s.panelYield) actions.setPanelYield(false)
      } else if (!s.panelYield && opened && layout.panel === 'folded') actions.setPanelYield(true)
      else if (s.panelYield && layout.panel === 'shown') actions.setPanelYield(false)
      if (s.leftDrawer === true && layout.left !== 'drawer') actions.setLeftDrawer(false)
    }
    const offs = [ui.subscribe(sync), frame.subscribe(sync), sidebarPref.subscribe(sync)]
    return () => { for (const off of offs) off() }
  }

  // The shell group paints the team surface around the session; the conversation
  // group re-skins the session itself. Each step returns a disposer from slots.inject,
  // so a surface change withdraws the whole group and the outlets re-render.
  // The shell group's sheets. Strip and panel styles also serve the side-chat tabs, which need no bridge.
  const SHELL_SHEETS = [
    [SHELL_CSS, 'shell'],
    [SIDEBAR_CSS, 'sidebar'],
    [ACCOUNT_MENU_CSS, 'account-menu'],
    [PHONE_PANEL_CSS, 'phone-panel'],
    [DEX_CSS, 'dex'],
    [WORKBENCH_CSS, 'workbench'],
    [MATTERS_CSS, 'matters'],
    [RIGHT_MATTERS_CSS, 'right-matters'],
    [KNOWLEDGE_CSS, 'knowledge'],
    [FILES_CSS, 'files'],
    [DESK_CSS, 'desk'],
    [MEMORY_LIBRARY_CSS, 'memory-library'],
    [PLAN_PANEL_CSS, 'plan-panel'],
    [SECRET_CSS + CONNECTOR_CSS + CONNECTORS_PAGE_CSS + PROVIDERS_CSS, 'secrets'],
    [LEARNING_CSS, 'learning'],
    [ADVISOR_CSS, 'advisor'],
    [MODEL_CSS + FOLDER_CSS + BOT_SETTINGS_CSS + WORKFLOW_SETTINGS_CSS + BOT_CONTRACT_CSS + BOT_MODELS_CSS + AGENT_CARDS_CSS + GROUP_SETTINGS_CSS + AVATAR_LIBRARY_CSS, 'models'],
    [USAGE_CSS, 'usage'],
    [SCHEDULE_CSS, 'schedules'],
    [SKILL_LEDGER_CSS, 'skill-ledger'],
    [FEEDBACK_CSS, 'feedback'],
    [ABOUT_CSS, 'about'],
    [MEMBER_CSS, 'members'],
    [TASK_CSS, 'tasks'],
    [PASTE_CSS, 'paste'],
    [OPENING_CSS, 'opening'],
    [IM_CSS, 'im'],
    [GOAL_CSS, 'goal'],
    [RUN_CSS, 'workflow-run'],
    [RUN_PANEL_CSS, 'workflow-panel'],
    [TASKS_CSS, 'tasks'],
    [WORK_ORDERS_CSS, 'work-orders'],
    [USER_MESSAGE_CSS, 'user-messages'],
    [WIDGET_CSS, 'widgets'],
    [CHANGES_CSS, 'changes'],
    [PROPOSE_CSS, 'proposal'],
    [HANDOFF_CSS, 'handoff'],
    [SIDE_CSS, 'side'],
    [BROWSER_CSS, 'browser'],
    [TEAM_OVERVIEW_CSS, 'team-overview'],
    [TEAM_BOARD_CSS, 'team-board'],
    [TEAM_BOARD_HOST_CSS, 'team-board-host'],
    [STAR_CSS, 'star-map'],
    [LEAD_CSS, 'lead-page'],
    [BOT_CARD_CSS, 'bot-card'],
    [BOT_CHAT_CSS, 'bot-chat'],
    [BOT_PANELS_CSS, 'bot-panels'],
    [GREETING_CSS + ENTRANCE_CSS, 'greeting'],
  ]
  // Settings outside Bot mode (Agent mode) brings Anbot's own rules and colors while it
  // shows; the shell overrides and DSH's tokens stay as Agent mode has them.
  let shellSheets = 0
  actions.holdSettingsLook = () => {
    if (shellSheets > 0) return () => {}
    const syncEffects = () => {
      const current = roster.getSnapshot()
      document.body.dataset.btEffects = effectsOf(current.ready ? current.prefs ?? {} : savedPrefs)
      if (WINDOWS) document.body.dataset.btOs = 'windows'
    }
    syncEffects()
    const snapshot = roster.getSnapshot()
    const prefs = snapshot.ready ? snapshot.prefs ?? {} : savedPrefs
    const themes = allThemes()
    const theme = themes[prefs.theme] ?? themes.deepseek
    const offs = [
      roster.subscribe(syncEffects),
      ...SHELL_SHEETS.map(([text, tag]) => installCompiledStyles(botOwnCss(text), `settings-${tag}`)),
      installCompiledStyles(botOwnCss(themeCss(theme, isHex(prefs.accent) ? prefs.accent : undefined)), 'settings-theme'),
    ]
    return () => {
      delete document.body.dataset.btEffects
      delete document.body.dataset.btOs
      for (const off of offs) off()
    }
  }
  // A lead's page gets one main-panel key per lead, `lead:<id>`, so the column's
  // lead row opens it the way the phone's foot opens `phone`. The roster decides
  // which keys are live; a lead that leaves the roster takes its key with it.
  const installLeadPanels = () => {
    const held = new Map()
    const sync = () => {
      const ids = (Array.isArray(roster.getSnapshot()?.mainBotIds) ? roster.getSnapshot().mainBotIds.slice(1) : [])
        .filter(id => typeof id === 'string' && id !== '')
      for (const [id, dispose] of held) if (!ids.includes(id)) { dispose(); held.delete(id) }
      for (const id of ids) if (!held.has(id)) {
        held.set(id, ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: `lead:${id}`, inject: () => ({ ...face(), leadId: id }),
        }, LeadPage)))
      }
    }
    const off = roster.subscribe(sync)
    sync()
    return () => { off(); for (const dispose of held.values()) dispose(); held.clear() }
  }
  // Every Bot gets two main-panel keys: `bot:<id>` opens its chat, and `botcard:<id>`
  // keeps the card one click away. A Main Bot keeps its `lead:<id>` page too. The roster
  // decides which keys are live; a Bot that leaves the roster takes its keys with it.
  const installBotPanels = () => installBotPages(ctx.slots, roster, face)
  // With the native-sidebar switch on, the Bots take DSH's own panel list and Session
  // rows and Anbot's left column stays out; with it off, the old column mounts and the
  // new rows and marks wait with it. The native rows also report the first state to the
  // desktop app, which the column's own hook would otherwise do.
  const installShell = () => {
    const nativeSidebar = featureOn('anbot:native-sidebar')
    return [
      // The shell's own sidebar chrome is ours to reshape only while our column
      // stands in for it; with the Bots on the native sidebar the shell keeps it.
      () => {
        if (!nativeSidebar) return () => {}
        document.documentElement.setAttribute('data-anbot-native', '')
        return () => document.documentElement.removeAttribute('data-anbot-native')
      },
      () => { shellSheets += 1; return () => { shellSheets -= 1 } },
      ...SHELL_SHEETS.map(([text, tag]) => () => installCompiledStyles(text, tag)),
      () => installFrameWatch(frame),
      () => installMattersLock(document, () => { const sidebar = ctx.get('sidebarRight'); if (sidebar && !sidebar.isExpanded()) { actions.closePanel(); sidebar.toggleExpanded() } }),
      () => installFrameSync(),
      () => installCompiledStyles(ANBOT_BUILTIN_CSS, 'anbot-builtin'),
      () => installCompiledStyles(ANBOT_FEATURES_CSS, 'anbot-features'),
      () => {
        const offs = [...registerAnbotBuiltin(ctx), registerAnbotFeatures(ctx, { face, actions })]
        const stop = installBuiltinGroup(document)
        return () => { stop(); for (const off of offs) off?.() }
      },
      () => installTheme(),
      () => (nativeSidebar ? () => {} : shadow('sidebar.workspaces', { priority: BOT_PRIORITY, inject: () => ({ actions, hooks: { ...face().hooks, botCompletions } }) }, TeamSidebar)),
      () => shadow('main', { key: 'star-map', inject: face }, StarPage),
      () => installLeadPanels(),
      () => installBotPanels(),
      () => (nativeSidebar ? installBotPanelRows(ctx.slots, roster) : () => {}),
      () => (nativeSidebar ? installAnbotPageRows(ctx.slots) : () => {}),
      () => (nativeSidebar ? installBotSessionMarks(ctx.slots, roster) : () => {}),
      () => (nativeSidebar ? installNativeReady(roster) : () => {}),
      () => installSkillLedgerPanels({ ctx, roster, face }),
      // 「我的事项」 is a tab type of DSH's own right column (t212): the guide page stays DSH's,
      // and the panel opens as a tab beside the files it references.
      () => installMattersTab(ctx, { face }),
      () => shadow('sidebar.brand.mark', { priority: BOT_PRIORITY }, BrandMark),
      () => shadow('sidebar.brand.name', { priority: BOT_PRIORITY }, BrandName),
      () => shadow('sidebar.footer.action', { id: 'bot-account', order: -200, inject: face }, FooterAccount),
      // The phone and the plans are pages of the main area, as the column's foot and
      // the account menu open them.
      () => shadow('main', { key: 'phone', inject: face }, PhonePanel),
      // The workbench and each module's page: fixed entries in the column, never new rows.
      () => shadow('main', { key: 'workbench', inject: face }, WorkbenchPanel),
      ...MODULE_PAGE_IDS.map(id => () => shadow('main', { key: `module:${id}`, inject: face }, modulePage(id))),
      // Anbot's own record of how its turns went: a page of the main area, opened from the
      // workbench's 运行 card.
      () => shadow('main', { key: 'insights', inject: face }, InsightsPanel),
      // The dex is a page of the main area too; the column's fixed entry opens it.
      () => shadow('main', { key: 'dex', inject: face }, DexView),
      // The plans are a page of the main area, opened from the account menu.
      () => shadow('main', { key: 'plan', inject: face }, PlanPanel),
      () => shadow('shell.overlay', { id: 'bot-computer', order: 40, inject: face }, ComputerIndicator),
      () => shadow('shell.overlay', { id: 'bot', order: 50, inject: face }, Overlays),
      () => shadow('shell.overlay', { id: 'bot-signin', order: 55, inject: face }, DeepSeekSignIn),
      () => shadow('shell.overlay', { id: 'bot-toast', order: 60, inject: face }, ErrorToast),
      () => shadow('shell.overlay', { id: 'bot-team-board', order: 45, inject: face }, TeamBoardHost),
  ]
  }
  const installConversation = () => [
    () => installCompiledStyles(CONVERSATION_CSS + STATUS_BAR_CSS, 'conversation'),
    () => installCompiledStyles(TURN_ERROR_CSS, 'turn-errors'),
    () => installCompiledStyles(QUEUE_CSS, 'queue'),
    () => installCompiledStyles(ANNOTATION_CSS, 'text-annotation'),
    () => installCompiledStyles(LAYERED_REPLY_CSS, 'layered-reply'),
    // A dsh-ui fence in a reply: the card where the renderer draws it, its text elsewhere (layered-reply.js).
    () => ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({ name: 'conversation.chat.markdown.fence', id: 'bot-fence-dsh-ui', key: 'dsh-ui' }, DshUiFence)),
    () => installMentions(),
    () => installAtMenu(),
    installHeader,
    () => shadow('conversation.chat.text-interaction', { key: 'quote', priority: BOT_PRIORITY, locale: 'messageQuotes', inject: face }, TextSelectionAction),
    () => shadow('conversation.chat.node', { key: 'assistant-step', priority: BOT_PRIORITY, locale: 'chat', inject: assistantFace }, AssistantCell),
    () => shadow('conversation.chat.node', { key: 'turn-trigger', priority: BOT_PRIORITY, locale: 'chat', inject: face }, TriggerCell),
    () => shadow('conversation.chat.node', { key: 'tool-call', priority: BOT_PRIORITY, locale: 'chat', inject: face }, ToolCell),
    // A Bot's workflow run takes DSH's own run node: the same log events, drawn as lanes.
    () => shadow('conversation.chat.node', { key: 'workflow-run', priority: BOT_PRIORITY, locale: 'chat', inject: face }, WorkflowRunCell),
    () => shadow('conversation.chat.node', { key: 'turn-process', priority: BOT_PRIORITY, locale: 'chat', inject: face }, TurnProcessCell),
    // A failed turn shows what the user can do about it instead of the provider's raw text.
    () => shadow('conversation.chat.node', { key: 'turn-error', priority: BOT_PRIORITY, locale: 'chat', inject: face }, FailureCell),
    // DSH's own turn tail stays, so what other plugins add there shows, such as the
    // cards of the files a turn delivered; its copy and branch row is hidden.
    () => shadow('conversation.chat.turnTail', { id: 'bot-turn-separators', order: 1000, inject: face }, TurnTailCell),
    // A side question is not a transcript row. After its snapshot turn closes it
    // sits on that turn's tail, ahead of the time separator.
    () => shadow('conversation.chat.turnTail', { id: 'bot-btw', order: 800, priority: BOT_PRIORITY, inject: face }, BtwTurnTail),
    () => shadow('conversation.chat.turnTail', { id: 'bot-learning', order: 850, priority: BOT_PRIORITY, inject: face }, LearningTurnTail),
    // A look at a turn sits on that turn's tail once it closes, and above the composer
    // while it is still open.
    () => shadow('conversation.chat.turnTail', { id: 'bot-advisor', order: 840, priority: BOT_PRIORITY, inject: face }, AdvisorTurnTail),
    // The cards of the files a turn delivered get a Save action beside DSH's own
    // actions, so a phone browser can put the file on the device.
    () => ctx.slots.inject('deliverables.file.actions', () => ctx.slots.register({ name: 'deliverables.file.actions', id: 'bot-file-save', locale: 'chat' }, SaveFileAction)),
    // A Bot condenses its conversation without telling anyone; the chat keeps showing
    // every message.
    () => shadow('conversation.chat.node', { key: 'question-reply', priority: BOT_PRIORITY, locale: 'chat' }, AnsweredReply),
    () => shadow('conversation.chat.node', { key: 'compaction', priority: BOT_PRIORITY, locale: 'chat' }, CellEmpty),
    // A Bot chat leaves DSH's context lines (tool updates, injected context) out; a Bot
    // message spliced in mid-turn gets an event line from the step that reads it instead.
    () => shadow('conversation.chat.node', { key: 'context', priority: BOT_PRIORITY, locale: 'chat' }, CellEmpty),
    ...(canDrawUserMessages(hostDrawsUserText) ? [() => installUserBubble(ctx.slots, () => {
      const offs = ['user', 'steering'].map(key => shadow('conversation.chat.node', { key, priority: BOT_PRIORITY, locale: 'chat', inject: face }, UserMessageCell))
      return () => { for (const off of offs) off() }
    })] : []),
    // DSH 0.2.2-rc.1 draws user text by rules, and its file rule cuts "@新 Bot" at the
    // space. A rule of ours claims a whole Bot name first; releases that still have the
    // text projection (above) have no such registry.
    ...(typeof ctx.uiConversation.userText?.register === 'function' ? [
      () => installBotMentionRule(ctx.uiConversation.userText, roster),
      () => shadow('conversation.user.text.node', { key: BOT_MENTION_ID, inject: face }, BotMention),
    ] : []),
    () => shadow('conversation.input.permission', { priority: BOT_PRIORITY }, Nothing),
    () => shadow('conversation.input.plan', { priority: BOT_PRIORITY }, Nothing),
    // The composer carries no model picker or run statistics; a Bot's model lives
    // in its details panel.
    () => shadow('conversation.input.model', { priority: BOT_PRIORITY }, Nothing),
    () => shadow('conversation.composer.dock', { id: 'activity', order: 0, priority: BOT_PRIORITY }, Nothing),
    () => shadow('conversation.composer.dock', { id: 'usage', order: 1, priority: BOT_PRIORITY }, Nothing),
    () => shadow('conversation.composer.dock', { id: 'btw', order: 2, priority: BOT_PRIORITY, inject: face }, BtwDock),
    () => shadow('conversation.input.left', { id: 'bot-draft', order: -120, inject: face }, DraftKeeper),
    () => shadow('conversation.input.left', { id: 'bot-paste', order: -110, inject: face }, PasteGuard),
    () => shadow('conversation.input.left', { id: 'bot-plus', order: -100, inject: face }, ComposerPlus),
    () => shadow('conversation.input.right', { id: 'bot-voice', order: 100, inject: face }, ComposerVoice),
    () => shadow('conversation.composer', {
      priority: BOT_PRIORITY,
      inject: face,
      select: owner => (owner.pendingInteraction?.kind === 'question' ? owner.pendingInteraction : null),
    }, QuestionCard),
    () => shadow('conversation.input.dock', { id: 'bot-paste', order: -130, inject: face }, PasteDock),
    () => shadow('conversation.input.dock', { id: 'bot-members', order: -120, inject: face }, MemberDock),
    () => shadow('conversation.input.dock', { id: 'bot-model', order: -110, inject: face }, ModelChoiceDock),
    () => shadow('conversation.input.dock', { id: 'bot-question', order: -100, inject: face }, QuestionDock),
    () => shadow('conversation.input.dock', { id: 'bot-view', order: -95, inject: face }, WidgetDock),
    () => shadow('conversation.input.dock', { id: 'bot-secret', order: -90, inject: face }, SecretDock),
    () => shadow('conversation.input.dock', { id: 'bot-connector', order: -89, inject: face }, ConnectorDock),
    () => shadow('conversation.input.dock', { id: 'bot-mail', order: -88, inject: face }, MailDock),
    () => shadow('conversation.input.dock', { id: 'bot-work-pause', order: -86, inject: face }, WorkPauseDock),
    () => shadow('conversation.input.dock', { id: 'bot-handoff', order: -85, inject: face }, HandoffDock),
    () => shadow('conversation.input.dock', { id: 'bot-computer-handoff', order: -84, inject: face }, ComputerHandoffDock),
    () => shadow('conversation.input.dock', { id: 'bot-computer-app', order: -83, inject: face }, AppAccessDock),
    () => shadow('conversation.input.dock', { id: 'bot-learning', order: 850, priority: BOT_PRIORITY, inject: face }, LearningDock),
    () => shadow('conversation.input.dock', { id: 'bot-advisor', order: 840, priority: BOT_PRIORITY, inject: face }, AdvisorDock),
    // The shell's own queue dock lists every queued inbox row as the user's
    // drafts — including the team's relayed mail. Reusing its id puts ours in
    // its cell; it lists only the sends the user authored (#663).
    () => shadow('conversation.input.dock', { id: 'queue', order: 20, priority: BOT_PRIORITY, inject: queueFace }, QueueDock),
  ]
  // The return button belongs to neither group: it renders only in Agent mode.
  ctx.effect(() => installCompiledStyles(RETURN_TOKENS + RETURN_CSS, 'return'), 'anbot: return styles')
  ctx.effect(() => installCompiledStyles(COMPUTER_CSS, 'computer'), 'anbot: computer styles')
  shadow('sidebar.footer.action', { id: 'bot-return', order: -300, inject: face }, BotReturn)

  ctx.effect(() => {
    let stopped = false
    let timer = 0
    let forks = null
    const syncTimer = () => {
      if (stopped) return
      const active = forks?.hasPending() === true
      if (active && !timer) timer = setInterval(reconcile, 5000)
      else if (!active && timer) { clearInterval(timer); timer = 0 }
    }
    const reconcile = () => {
      if (stopped || !forks) return
      void forks.reconcile()
        .catch(error => actions.reportError(error, 'agent-fork-reconcile'))
        .finally(syncTimer)
    }
    forks = installAgentForks({
      sessions: ctx.sessions,
      ownerOf: id => roster.getSnapshot().agentOf[id],
      hasAgent: id => roster.getSnapshot().agentsById[id] !== undefined,
      pending: pendingAdopt,
      ready: async () => { if (!roster.getSnapshot().ready) await pull() },
      adopt: (agentId, sessionId) => call('agent-adopt', { agentId, sessionId }),
      refresh: pull,
      report: (error, source) => actions.reportError(error, source),
      storage: globalThis.localStorage,
      onPendingChange: syncTimer,
    })
    const onChange = () => {
      if (stopped) return
      if (forks.hasPending()) reconcile()
      else syncTimer()
    }
    const onStorage = (event) => {
      if (!stopped && (event.key === null || event.key === STORAGE.agentForks)) reconcile()
    }
    const offRoster = roster.subscribe(onChange)
    const offList = ctx.sessions.list.subscribe(onChange)
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', onStorage)
    }
    reconcile()
    return () => {
      stopped = true
      offRoster()
      offList()
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('storage', onStorage)
      }
      if (timer) { clearInterval(timer); timer = 0 }
      return forks.dispose()
    }
  }, 'anbot: Agent forks')

  // The main view decides `plain`: a DSH Agent Session keeps the Bot shell but
  // withdraws the conversation replacements, so the native dsh page shows. The
  // hero's workspace picker creates a blank Session, adopted into the same Agent;
  // forks are captured at creation above, without depending on list metadata.
  ctx.effect(() => {
    let previous
    const sync = () => {
      const list = ctx.sessions.list.getSnapshot()
      const main = Object.values(list.byId ?? {}).find(session => (session?.retainedBy?.mainView ?? 0) > 0)?.id
      const plain = isAgentSessionId(main)
      setPlain(plain)
      if (plain) dropPanels()
      if (main === previous) return
      const before = previous
      previous = main
      const ours = expected !== null && main === expected
      expected = null
      if (ours || main === undefined) return
      // Adoption is a Bot-mode affair: in Agent mode the native sidebar owns
      // navigation, and opening an existing Session there must not pull it in.
      if (surface.getSnapshot().mode !== 'bot') return
      const agentId = before !== undefined ? agentOfSession(before) : undefined
      if (agentId === undefined) return
      const snapshot = roster.getSnapshot()
      if (snapshot.byId[main] !== undefined || snapshot.roomsById[main] !== undefined || agentOfSession(main) !== undefined) return
      // Only a blank Session from the workspace picker joins here. Existing
      // Sessions opened from the native sidebar keep their tools and stay out.
      const row = list.byId[main]
      // A subagent child reports the Agent Session as its parent, but adopting it
      // would steal it from subagent routing — the Host refuses anyway, so skip.
      if (row?.origin === 'subagent') return
      if (row?.blank !== true) return
      pendingAdopt.set(main, agentId)
      setPlain(true)
      void call('agent-adopt', { agentId, sessionId: main }).then(() => pull()).catch((error) => {
        pendingAdopt.delete(main)
        console.warn('[anbot] agent-adopt', error)
        // The Session never joined the Agent: the sync puts the team surface
        // back (a Map delete fires no subscription), and the user hears why.
        sync()
        actions.reportError(error, 'agent-adopt')
      })
      // The hero's workspace picker leaves the blank Session it switched away from
      // behind; in another workspace it stays empty forever, so it is archived.
      const next = workspaceOf(main)
      if (list.byId[before]?.blank === true && next !== undefined && workspaceOf(before) !== next) {
        void call('agent-archive', { agentId, sessionId: before }).then(() => pull()).catch(() => {})
      }
    }
    const offList = ctx.sessions.list.subscribe(sync)
    const offRoster = roster.subscribe(sync)
    sync()
    return () => { offList(); offRoster() }
  }, 'anbot: agent surface')

  ctx.effect(() => watchBotCompletions({
    roster, sessions: ctx.sessions.list, statuses: ctx.get('uiSession')?.sessionStatus, unread: botCompletions,
  }), 'anbot: sidebar completions')

  ctx.effect(() => {
    const groups = surfaceGroups({ shell: installShell, conversation: installConversation }, {
      onError: (_group, error) => actions.reportError(new Error(t('Bot mode could not be set up here: {error}', { error: error?.message ?? String(error) })), 'surface'),
    })
    // A shadow step can mount "successfully" with nothing registered: when a
    // slot's inject callback throws inside the host, the host cancels the
    // declaration's subscription but the step's disposer still counts the group
    // as mounted. After the shell goes on, check that its sidebar entry really
    // landed; remount a few times when it did not (cold start race).
    let verifyTimer = 0
    let verifyAttempts = 0
    const verifySidebar = () => {
      if (!groupsFor(surface.getSnapshot()).shell) return
      // With the native sidebar switch on there is no TeamSidebar to land, so nothing
      // to verify and nothing to remount.
      if (featureOn('anbot:native-sidebar')) return
      let landed = false
      let declared = true
      try {
        landed = ctx.slots.entries('sidebar.workspaces').some(entry => entry.component === TeamSidebar)
        declared = ctx.slots.spec?.('sidebar.workspaces') !== undefined
      } catch {
        declared = false
      }
      if (landed) return
      if (!declared) {
        // The slot itself is not declared yet; keep watching for a while.
        if (verifyAttempts < 20) {
          verifyAttempts += 1
          verifyTimer = setTimeout(verifySidebar, 250)
        }
        return
      }
      if (verifyAttempts >= 3) return
      verifyAttempts += 1
      console.warn('[anbot] sidebar entry missing after shell mount; remounting')
      groups.remount('shell')
      verifyTimer = setTimeout(verifySidebar, 250)
    }
    const reconcile = () => {
      const mode = surface.getSnapshot().mode
      if (document.documentElement.dataset.anbotSurface !== mode) document.documentElement.dataset.anbotSurface = mode
      groups.reconcile(groupsFor(surface.getSnapshot()))
      clearTimeout(verifyTimer)
      verifyAttempts = 0
      verifyTimer = setTimeout(verifySidebar, 250)
    }
    reconcile()
    if (surface.getSnapshot().mode === 'bot') ensureBotHome()
    const unsub = surface.subscribe(reconcile)
    // The native-sidebar switch decides whether the shell mounts Anbot's column or
    // DSH's own panel list, so a flip remounts the shell group in place.
    let nativeSidebar = featureOn('anbot:native-sidebar')
    const offSwitches = roster.subscribe(() => {
      const next = featureOn('anbot:native-sidebar')
      if (next === nativeSidebar) return
      nativeSidebar = next
      clearTimeout(verifyTimer)
      verifyAttempts = 0
      groups.remount('shell')
      verifyTimer = setTimeout(verifySidebar, 250)
    })
    return () => {
      unsub()
      offSwitches()
      clearTimeout(verifyTimer)
      groups.dispose()
      delete document.documentElement.dataset.anbotSurface
    }
  }, 'anbot: surface')

  // The shell's own panel list is Anbot's in either mode while the native sidebar
  // is on, so its fixed 「插件」 launcher is not drawn there (it stays under 「更多」).
  // Like the shell group, this follows the switch when it flips.
  ctx.effect(() => {
    let stop = featureOn('anbot:native-sidebar') ? installPluginsUnderMore(ctx) : null
    const off = roster.subscribe(() => {
      const want = featureOn('anbot:native-sidebar')
      if (want === (stop !== null)) return
      stop?.()
      stop = want ? installPluginsUnderMore(ctx) : null
    })
    return () => { off(); stop?.() }
  }, 'anbot: plugins under More')
}
