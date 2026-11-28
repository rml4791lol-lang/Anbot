// A read-only team activity surface: the task rows and activity records already owned
// by DS Bot, with no second task state and no client-side completion rules.
import { createElement as h, useEffect, useRef, useState } from 'react'
import { call as apiCall } from './api.js'
import { hostText, localText, t } from './i18n.js'
import { BotAvatar } from './mark.js'
import { SPRING_SHAPE } from './motion.js'
import { useEscape } from './overlay-hooks.js'
import { isLiveDataMode, resolveDataMode } from '../shared/data-mode.js'

const copyText = () => ({
  title: t('Team activity'),
  subtitle: t('Real tasks, handoffs, and recent activity'),
  live: localText('Live data'),
  preview: localText('Preview data (not live)'),
  demo: localText('Demo data'),
  dataUnavailable: localText('Activity data is unavailable'),
  readOnly: localText('This activity view is read-only'),
  readOnlyHost: localText('Read-only host'),
  close: t('Close'),
  active: t('Active'),
  waiting: t('Waiting'),
  attention: t('Needs attention'),
  activity: t('Activity'),
  empty: t('No team activity yet. Real records appear here once Bots start working.'),
  error: t('Team activity could not be read.'),
  loading: t('Loading team activity…'),
  all: t('All'),
  role: t('Role'),
  source: t('Source'),
  status: t('Status'),
  waitingAttention: t('Waiting + attention'),
  task: t('Task'),
  recent: t('Recent activity'),
  goal: t('Goal'),
  goalTask: t('Goal task'),
  handoff: t('Handoff'),
  board: t('Team board'),
  ledger: t('Task ledger'),
  detail: t('Source and next step'),
  parent: t('Parent'),
  children: t('Children'),
  room: t('Group chat'),
  owner: t('Owner'),
  acceptance: t('Acceptance'),
  note: t('Note'),
  evidence: t('Evidence'),
  noDetail: t('Select a task to see its source and context.'),
  roster: t('Team roster'),
  member: t('Member'),
  mainBot: t('Main Bot'),
  partial: t('Partial data'),
  stale: t('Could not refresh. Showing the last good result.'),
  noMatch: t('No tasks match these filters.'),
  noCurrentTasks: t('No current tasks.'),
  sevenDay: t('Seven-day activity'),
  activityOnly: t('Activity records, not task completion.'),
  sourceId: t('Source ID'),
  stage: t('Stage'),
  warning: t('Warning'),
  noOwner: t('No owner'),
  attempt: t('Attempt'),
  handoffRoute: t('Handoff route'),
  recovery: t('Recovery'),
  latestCheckpoint: t('Latest checkpoint'),
  nextAction: t('Next action'),
  blockers: t('Blockers'),
  artifacts: t('Artifacts'),
  traceExplorer: t('Trace Explorer'),
  timeline: t('Timeline'),
  relationships: t('Relationships'),
  records: t('Records'),
  reported: t('Reported'),
  executed: t('Executed'),
  verified: t('Verified'),
  requested: t('Requested'),
  pending: t('Pending'),
  taskRequest: t('Task request'),
  botReport: t('Bot report'),
  toolCall: t('Tool call'),
  toolResult: t('Tool result'),
  toolResultNamed: t('{name} result'),
  artifactsPresented: t('Artifacts presented'),
  completed: t('Completed'),
  failed: t('Failed'),
  session: t('Session'),
  command: t('Command'),
  exitCode: t('Exit code'),
  diffDigest: t('Diff digest'),
  staleEvidence: t('Stale'),
  needsReview: t('Needs review'),
  noBlockers: t('No known blockers.'),
  noEvidence: t('No evidence is attached yet.'),
  noArtifacts: t('No artifacts are attached yet.'),
  noTrace: t('No Session records are linked to this task yet.'),
  tracePartial: t('The trace may be incomplete.'),
  traceTruncated: t('Older Session records are not shown.'),
  none: t('None'),
  detailLoading: t('Loading task detail…'),
  detailStale: t('Could not refresh this task. Showing the last good detail.'),
  detailUnavailable: t('This task is no longer available.'),
  detailError: t('Task detail could not be read.'),
  detailModeMismatch: t('Task detail data mode does not match the team activity data.'),
  verification: t('Verification'),
  botStatus: t('Bot status'),
  botStatusHint: t('What each Bot is doing now'),
  working: t('Working'),
  idle: t('Idle'),
  needsAttention: t('Needs attention'),
  inProgress: t('In progress'),
  notStarted: t('Not started'),
  paused: t('Paused'),
  blocked: t('Blocked'),
  cancelled: t('Cancelled'),
  unknown: t('Unknown status'),
  noCurrentTask: t('No current task'),
  oneTask: t('1 task'),
  taskCount: t('{count} tasks'),
  usingTool: t('Using {tool}'),
  movingSession: t('Moving to a fresh Session'),
  movingFolder: t('Moving this chat to its new folder'),
  noCurrentFor: t('No current tasks for {name}.'),
  taskFlow: t('Task flow'),
  stepRequested: t('Requested'),
  stepAssigned: t('Assigned'),
  stepRunning: t('Running'),
  stepResult: t('Result'),
  stepVerifying: t('Verifying'),
  attemptNumber: t('Attempt {number}'),
  stepCompleted: t('Completed'),
  stepDone: t('Done'),
  stepNotReached: t('Not reached'),
  unassigned: t('Unassigned'),
  stageOf: t('Stage {index} of {count}'),
  completion: t('Completion'),
  completionHint: t('Only verified acceptance counts as completed.'),
})

const sourceLabel = (source, copy) => source === 'goal' ? copy.goalTask
  : source === 'handoff' ? copy.handoff
    : source === 'board' ? copy.board
      : source === 'ledger' ? copy.ledger : source
const permissionOf = (role, copy) => !role ? '' : role.main ? copy.mainBot : copy.member

// Task statuses stay the owner's own values in the data; people see the same
// state in plain words. An unrecognised status is shown as it is, not guessed.
export const statusLabel = (status, copy) => status === 'working' || status === 'active' ? copy.inProgress
  : status === 'waiting' ? copy.waiting
    : status === 'pending' ? copy.notStarted
      : status === 'paused' ? copy.paused
        : status === 'done' ? copy.stepDone
          : status === 'reported' ? copy.reported
            : status === 'blocked' ? copy.blocked
              : status === 'failed' ? copy.failed
                : status === 'cancelled' ? copy.cancelled
                  : status === 'unknown' ? copy.unknown : status

const stateLabel = (state, copy) => state === 'alert' ? copy.needsAttention
  : state === 'working' ? copy.working
    : state === 'waiting' ? copy.waiting : copy.idle

// One bucket per task, so the completion bar adds up to the task count. A
// task is completed only when its owner says done and its acceptance is verified.
export function flowBreakdown(tasks = []) {
  const counts = { total: 0, completed: 0, reported: 0, attention: 0, waiting: 0, working: 0, idle: 0 }
  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (!task) continue
    counts.total += 1
    const status = String(task.sourceStatus ?? '')
    const risky = task.evidenceState === 'stale' || task.evidenceState === 'needs-review'
    if (status === 'done' && task.evidenceState === 'verified') counts.completed += 1
    else if (!risky && (status === 'done' || status === 'reported')) counts.reported += 1
    else if (task.displayState === 'alert' || risky) counts.attention += 1
    else if (task.displayState === 'waiting') counts.waiting += 1
    else if (task.displayState === 'working') counts.working += 1
    else counts.idle += 1
  }
  return counts
}

const doingFor = (work, botId) => {
  if (!work) return undefined
  const direct = work.bots?.[botId]
  if (direct && typeof direct === 'object') return direct
  for (const [roomId, members] of Object.entries(work.rooms ?? {})) {
    const entry = (Array.isArray(members) ? members : []).find(member => member?.botId === botId)
    if (entry) return { ...entry, roomId }
  }
  return undefined
}

const doingText = doing => {
  if (!doing) return ''
  if (doing.switching) return doing.folder ? t('Moving this chat to its new folder') : t('Moving to a fresh Session')
  const said = String(doing.said || doing.note || '').trim()
  if (said) return said
  if (doing.tool) return [t('Using {tool}', { tool: doing.tool }), doing.target].filter(Boolean).join(' · ')
  return doing.target ? String(doing.target) : t('Working')
}

// The roster plus its task-derived state. Live work, when the caller has it,
// wins over a task's recorded status: it is what the Bot is doing now.
export function botStatusModel(data, work = null) {
  const roles = Array.isArray(data?.roles) ? data.roles : []
  const tasks = Array.isArray(data?.tasks) ? data.tasks : []
  const activity = Array.isArray(data?.activity) ? data.activity : []
  const names = new Map(roles.map(role => [role.id, role.name]))
  const stateWords = { needsAttention: t('Needs attention'), working: t('Working'), waiting: t('Waiting'), idle: t('Idle') }
  const approvalsByBot = new Map()
  for (const approval of (work?.approvals ?? [])) {
    if (approval?.botId) approvalsByBot.set(approval.botId, [...(approvalsByBot.get(approval.botId) ?? []), approval])
  }
  return roles.map(role => {
    const own = tasks.filter(task => task.ownerId === role.id)
    const newest = [...own].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    const alerts = own.filter(task => task.displayState === 'alert')
    const waitingTasks = own.filter(task => task.displayState === 'waiting')
    const workingTasks = own.filter(task => task.displayState === 'working')
    const doing = doingFor(work, role.id)
    const approvals = approvalsByBot.get(role.id) ?? []
    const waitsOn = work?.waiting?.[role.id]
    const waitNames = [...(waitsOn?.bots ?? []), ...(waitsOn?.rooms ?? [])].map(id => names.get(id) ?? id)
    let state = 'idle'
    if (approvals.length > 0 || alerts.length > 0) state = 'alert'
    else if (doing) state = 'working'
    else if (waitNames.length > 0 || waitingTasks.length > 0) state = 'waiting'
    else if (workingTasks.length > 0) state = 'working'
    // An idle Bot has no current task; its finished work stays in counts and filters.
    const liveTask = newest.find(task => !['done', 'reported', 'cancelled', 'failed'].includes(task.sourceStatus)) ?? null
    const current = state === 'alert' ? alerts[0] ?? liveTask
      : state === 'waiting' ? waitingTasks[0] ?? liveTask
        : state === 'working' ? workingTasks[0] ?? liveTask
          : null
    const lastAt = [
      ...activity.filter(item => item.botId === role.id || item.botName === role.name).map(item => item.at),
      ...own.map(task => task.updatedAt),
    ].filter(Number.isFinite).sort((a, b) => b - a)[0]
    return {
      ...role,
      state,
      stateText: stateLabel(state, stateWords),
      liveText: approvals.length > 0 ? t('Waiting for approval')
        : doing ? doingText(doing)
          : waitNames.length > 0 ? t('Waiting for {names}', { names: waitNames.join(', ') }) : '',
      current: current ?? null,
      counts: {
        total: own.length,
        done: own.filter(task => task.sourceStatus === 'done').length,
        verified: own.filter(task => task.evidenceState === 'verified').length,
        working: workingTasks.length,
        waiting: waitingTasks.length,
        attention: alerts.length,
      },
      lastAt: lastAt ?? null,
    }
  })
}

const latestEvidence = items => [...items].sort((a, b) => (b?.at ?? 0) - (a?.at ?? 0))[0]

// A readable trajectory for one task, built only from records the detail
// already carries. Reported is not completed: the last step stays open until
// acceptance is verified and the owner has marked the task done.
export function taskFlowModel(detail) {
  if (!detail || typeof detail !== 'object' || !detail.task || detail.empty === true) return null
  const task = detail.task
  const evidence = Array.isArray(detail.evidence) ? detail.evidence : []
  const verification = detail.verification && typeof detail.verification === 'object' ? detail.verification : null
  const verified = verification?.status === 'verified'
  const needsReview = verification?.status === 'stale' || verification?.status === 'needs-review'
  const status = String(task.sourceStatus ?? '')
  const reported = status === 'done' || status === 'reported'
  const failed = status === 'failed'
  const blocked = status === 'blocked'
  const unknown = status === 'unknown'
  const cancelled = status === 'cancelled'
  const waiting = status === 'waiting' || status === 'paused'
  const startedAt = Number.isFinite(detail.attempt?.startedAt) ? detail.attempt.startedAt
    : Number.isFinite(detail.checkpoint?.at) ? detail.checkpoint.at : undefined
  const latest = latestEvidence(evidence)
  const running = failed ? 'failed'
    : blocked ? 'blocked'
      : unknown ? 'unknown'
        : cancelled ? 'cancelled'
          : waiting ? 'waiting'
            : status === 'working' || status === 'active' ? 'current'
              : detail.attempt || evidence.length > 0 || reported ? 'done' : 'pending'
  const verifying = verified ? 'done'
    : needsReview ? 'attention'
      : reported && !failed && !blocked && !unknown && !cancelled ? 'current' : 'pending'
  const completed = verified && status === 'done'
  const step = (id, state, at, item) => ({ id, state, at: Number.isFinite(at) ? at : undefined, item })
  return {
    status,
    verified,
    completed,
    steps: [
      step('requested', 'done', undefined, {
        source: task.source, stageTitle: task.stageTitle, roomName: task.roomName, subtitle: task.subtitle,
      }),
      step('assigned', task.ownerId != null || detail.handoff ? 'done' : 'pending', undefined, {
        ownerName: task.ownerName, ownerRole: task.ownerRole, handoff: detail.handoff ?? null,
      }),
      step('running', running, startedAt, {
        attemptNumber: detail.attempt?.number, sessionId: detail.attempt?.sessionId,
        checkpoint: detail.checkpoint?.text ?? '',
        blockers: (Array.isArray(detail.blockers) ? detail.blockers : []).map(item => item?.text).filter(Boolean),
      }),
      step('result', latest ? 'done' : 'pending', latest?.at, { evidence: latest ?? null }),
      step('verifying', verifying, verification?.verifiedAt, { verification }),
      step('completed', completed ? 'done' : verified ? 'current' : 'pending', verification?.verifiedAt, { completed }),
    ],
  }
}

const flowLabel = (id, copy) => id === 'requested' ? copy.stepRequested
  : id === 'assigned' ? copy.stepAssigned
    : id === 'running' ? copy.stepRunning
      : id === 'result' ? copy.stepResult
        : id === 'verifying' ? copy.stepVerifying : copy.stepCompleted

const flowStateLabel = (state, copy) => state === 'done' ? copy.stepDone
  : state === 'pending' ? copy.stepNotReached
    : state === 'waiting' ? copy.waiting
      : state === 'blocked' ? copy.blocked
        : state === 'failed' ? copy.failed
          : state === 'unknown' ? copy.unknown
            : state === 'cancelled' ? copy.cancelled
              : state === 'attention' ? copy.needsReview : copy.inProgress

export function filterActivityModel(data, filters = {}) {
  const role = filters.role ?? 'all'
  const source = filters.source ?? 'all'
  const status = filters.status ?? 'all'
  const attention = filters.attention === true
  const attentionStatuses = new Set(data?.filters?.attentionStatuses ?? [])
  const tasks = (data?.tasks ?? []).filter(task => (role === 'all' || task.ownerId === role)
    && (source === 'all' || task.source === source)
    && (status === 'all' || task.sourceStatus === status)
    && (!attention || attentionStatuses.has(task.sourceStatus)))
  return data ? { ...data, tasks } : { tasks }
}

const botFor = (roster, task, role) => ({
  ...roster?.byId?.[task.ownerId],
  id: task.ownerId,
  name: task.ownerName || roster?.byId?.[task.ownerId]?.name || role?.name,
  role: task.ownerRole || roster?.byId?.[task.ownerId]?.role || role?.role,
  main: role?.main === true,
})

const when = at => {
  if (!Number.isFinite(at)) return ''
  const date = new Date(at)
  return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function OwnerMark({ task, roster, role, copy, size }) {
  if (task.ownerKind !== 'bot' || !task.ownerId) {
    return h('span', { className: 'bt-activity-owner-mark', style: { width: size, height: size }, 'aria-label': task.ownerName || copy.noOwner }, task.ownerKind === 'group' ? 'G' : '?')
  }
  return h(BotAvatar, { bot: botFor(roster, task, role), size, state: task.displayState ?? 'idle', main: role?.main === true })
}

function DialogHead({ copy, onClose, dataMode, partial, roster }) {
  const lockReason = typeof roster?.readOnly === 'string' ? roster.readOnly.trim() : ''
  const modeLabel = dataMode === 'preview' ? copy.preview
    : dataMode === 'demo' ? copy.demo
      : isLiveDataMode(dataMode) ? copy.live : copy.dataUnavailable
  return h('header', { className: 'bt-activity-head' },
    h('div', null, h('h2', null, copy.title), h('p', null, copy.subtitle)),
    h('div', { className: 'bt-activity-head-meta' },
      dataMode ? h('span', { className: 'bt-activity-mode', 'data-mode': dataMode }, modeLabel) : null,
      partial ? h('span', { className: 'bt-activity-mode', 'data-partial': true }, copy.partial) : null,
      h('span', { className: 'bt-activity-mode', 'data-host-locked': lockReason || undefined, title: lockReason ? hostText(lockReason) : undefined }, lockReason ? copy.readOnlyHost : copy.readOnly),
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm bt-activity-close', onClick: onClose }, copy.close)))
}

function Filter({ label, value, options, allLabel, onChange }) {
  return h('label', { className: 'bt-activity-filter' },
    h('span', null, label),
    h('select', { className: 'bt-select', value, onChange: event => onChange(event.target.value) },
      h('option', { value: 'all' }, allLabel),
      options.map(option => h('option', { key: option.value, value: option.value }, option.label))))
}

function BotStatusStrip({ bots, copy, filterRole, onRole }) {
  if (bots.length === 0) return null
  return h('section', { className: 'bt-activity-bots-wrap' },
    h('div', { className: 'bt-activity-section-head' },
      h('span', null, copy.roster),
      h('small', null, copy.botStatusHint)),
    h('div', { className: 'bt-activity-bots', role: 'group', 'aria-label': copy.botStatus },
      bots.map(bot => {
        const roleText = bot.role || copy.member
        const permission = permissionOf(bot, copy)
        const countText = bot.counts.total === 0 ? '' : bot.counts.total === 1 ? copy.oneTask : copy.taskCount.replace('{count}', String(bot.counts.total))
        const currentTitle = bot.current?.title || copy.noCurrentTask
        const doingLine = [bot.current?.title, bot.liveText].filter(Boolean).join(' · ') || copy.noCurrentTask
        return h('button', {
          key: bot.id,
          type: 'button',
          className: 'bt-activity-bot',
          'data-state': bot.state,
          'data-main': bot.main || undefined,
          'data-selected': filterRole === bot.id || undefined,
          'aria-pressed': filterRole === bot.id,
          title: [bot.name, roleText, permission, bot.stateText, bot.liveText, currentTitle, countText].filter(Boolean).join(' · '),
          onClick: () => onRole(filterRole === bot.id ? 'all' : bot.id),
        },
        h(BotAvatar, { bot, size: 32, state: bot.state, main: bot.main, live: false, badge: false }),
        h('span', { className: 'bt-activity-bot-copy' },
          h('b', null,
            h('span', { className: 'bt-activity-bot-name' }, bot.name),
            roleText ? h('span', { className: 'bt-activity-bot-role' }, `· ${roleText}`) : null),
          h('small', { className: 'bt-activity-bot-state', 'data-state': bot.state },
            h('i', { className: 'bt-activity-bot-dot', 'data-state': bot.state, 'aria-hidden': true }),
            h('span', null, bot.stateText)),
          h('small', { className: 'bt-activity-bot-task', title: doingLine }, doingLine)),
        h('span', { className: 'bt-activity-bot-tail' },
          permission ? h('em', null, permission) : null,
          countText ? h('small', null, countText) : null,
          bot.lastAt ? h('time', null, when(bot.lastAt)) : null,
          bot.counts.verified > 0 ? h('small', { className: 'bt-activity-bot-verified' }, `${copy.verified} ${bot.counts.verified}`) : null))
      })))
}

function CompletionBar({ counts, copy }) {
  if (counts.total === 0) return null
  const buckets = [
    ['completed', counts.completed, copy.completed],
    ['reported', counts.reported, copy.reported],
    ['attention', counts.attention, copy.needsAttention],
    ['waiting', counts.waiting, copy.waiting],
    ['working', counts.working, copy.working],
    ['idle', counts.idle, copy.idle],
  ].filter(([, count]) => count > 0)
  return h('section', { className: 'bt-activity-progress', 'aria-label': copy.completion },
    h('div', { className: 'bt-activity-progress-head' },
      h('span', null, copy.completion),
      h('b', null, `${counts.completed}/${counts.total}`)),
    h('div', { className: 'bt-activity-progress-rail', 'aria-hidden': true },
      buckets.map(([kind, count]) => h('i', { key: kind, 'data-kind': kind, style: { flexGrow: count } }))),
    h('div', { className: 'bt-activity-progress-legend' },
      buckets.map(([kind, count, label]) => h('span', { key: kind, 'data-kind': kind },
        h('i', { 'aria-hidden': true }),
        h('b', null, String(count)),
        label))),
    h('p', null, copy.completionHint))
}

function TaskRow({ task, roster, role, selected, copy, onSelect }) {
  const roleLabel = task.ownerRole || role?.role
  return h('button', { type: 'button', className: 'bt-activity-task', 'data-task-id': task.id, 'data-source': task.source, 'data-status': task.sourceStatus, 'data-owner-kind': task.ownerKind, 'data-selected': selected || undefined, onClick: () => onSelect(task.id) },
    h(OwnerMark, { task, roster, role, copy, size: 30 }),
    h('span', { className: 'bt-activity-task-main' },
      h('span', { className: 'bt-activity-task-title' }, task.title || task.sourceId),
      h('span', { className: 'bt-activity-task-meta' }, `${sourceLabel(task.source, copy)} · ${task.ownerName || copy.noOwner}${roleLabel ? ` · ${roleLabel}` : ''}`),
      h('span', { className: 'bt-activity-task-state', 'data-status': task.sourceStatus, title: task.sourceStatus }, statusLabel(task.sourceStatus, copy)),
      h('span', { className: 'bt-activity-task-evidence', 'data-evidence-state': task.evidenceState ?? 'pending' }, evidenceStateLabel(task.evidenceState, copy))),
    h('time', { className: 'bt-activity-task-time' }, when(task.updatedAt)))
}

const trustLabel = (trust, copy) => trust === 'verified' ? copy.verified
  : trust === 'executed' ? copy.executed
    : trust === 'requested' ? copy.requested
      : trust === 'reported' ? copy.reported : copy.pending

const evidenceStateLabel = (state, copy) => state === 'verified' ? copy.verified
  : state === 'executed' ? copy.executed
    : state === 'reported' ? copy.reported
      : state === 'stale' ? copy.staleEvidence
        : state === 'needs-review' ? copy.needsReview : copy.pending

const traceTitle = (item, copy) => {
  if (item.titleKey === 'trace.request') return copy.taskRequest
  if (item.titleKey === 'trace.report') return copy.botReport
  if (item.titleKey === 'trace.toolCall') return item.toolName || copy.toolCall
  if (item.titleKey === 'trace.toolResult') return item.toolName ? copy.toolResultNamed.replace('{name}', item.toolName) : copy.toolResult
  if (item.titleKey === 'trace.artifacts') return copy.artifactsPresented
  return item.title || item.type
}

const traceResultLabel = (item, copy) => item.resultKey === 'trace.completed' ? copy.completed
  : item.resultKey === 'trace.failed' ? copy.failed : ''

const traceDetail = (item, copy) => [item.requestDetail, traceResultLabel(item, copy), item.detail].filter(Boolean).join(' · ')

const relationLabel = (item, copy) => item.labelKey === 'trace.source' ? copy.source
  : item.labelKey === 'trace.session' ? copy.session
    : item.labelKey === 'trace.task' ? copy.task : item.kind

const evidenceFacts = (item, copy) => [
  ...(item.command ? [`${copy.command}: ${item.command.text}${Number.isInteger(item.command.exitCode) ? ` · ${copy.exitCode} ${item.command.exitCode}` : ''}`] : []),
  ...(item.diff ? [`${copy.diffDigest}: ${item.diff.digest || copy.none}${item.diff.paths?.length ? ` · ${item.diff.paths.join(', ')}` : ''}`] : []),
  ...(item.stale === true ? [copy.staleEvidence] : []),
]

function TraceRow({ item, copy, selected, onSelect }) {
  return h('button', {
    type: 'button',
    className: 'bt-trace-record',
    'data-trace-id': item.id,
    'data-trust': item.trust,
    'data-selected': selected || undefined,
    onClick: () => onSelect(item),
  },
  h('span', { className: 'bt-trace-record-main' },
    h('b', null, traceTitle(item, copy)),
    h('span', null, traceDetail(item, copy)),
    ...evidenceFacts(item, copy).map((fact, index) => h('span', { key: `fact:${index}`, className: 'bt-evidence-fact' }, fact)),
    h('small', null, [item.sessionId, item.seq === null || item.seq === undefined ? '' : `#${item.seq}`].filter(Boolean).join(' · '))),
  h('span', { className: 'bt-trace-trust', 'data-trust': item.trust }, trustLabel(item.trust, copy)),
  h('time', null, when(item.at)))
}

export function TraceExplorer({ trace, copy, view: forcedView, onSelectEvidence = () => {} }) {
  const [localView, setLocalView] = useState('timeline')
  const [selectedRecordId, setSelectedRecordId] = useState(null)
  const view = forcedView ?? localView
  const changeView = next => {
    if (forcedView === undefined) setLocalView(next)
  }
  const selectRecord = (item) => {
    setSelectedRecordId(item.id)
    if (item.relatedEvidenceId) onSelectEvidence(item.relatedEvidenceId)
  }
  const records = Array.isArray(trace?.timeline) ? trace.timeline : []
  const relationships = Array.isArray(trace?.relationships) ? trace.relationships : []
  const recordRows = records.map(item => h(TraceRow, { key: item.id, item, copy, selected: selectedRecordId === item.id, onSelect: selectRecord }))
  const tab = (id, label) => h('button', {
    type: 'button', className: 'bt-trace-tab', 'data-view': id, 'aria-pressed': view === id,
    onClick: () => changeView(id),
  }, label)
  return h('section', { className: 'bt-trace-explorer', 'aria-label': copy.traceExplorer },
    h('div', { className: 'bt-trace-head' }, h('h4', null, copy.traceExplorer), h('small', { className: 'bt-activity-id' }, trace?.sourceId || trace?.sourceTaskId || '')),
    h('div', { className: 'bt-trace-tabs', role: 'tablist' }, tab('timeline', copy.timeline), tab('relationships', copy.relationships), tab('records', copy.records)),
    trace?.status === 'partial' ? h('p', { className: 'bt-trace-note', role: 'status' }, copy.tracePartial) : null,
    view === 'relationships'
      ? relationships.length > 0
        ? h('div', { className: 'bt-trace-relations' }, relationships.map((item, index) => h('div', { key: `${item.kind}:${index}`, className: 'bt-trace-relation', 'data-kind': item.kind },
          h('b', null, relationLabel(item, copy)), h('span', null, `${item.from} → ${item.to}`))))
        : h('p', { className: 'bt-activity-detail-empty' }, copy.noTrace)
      : records.length > 0
        ? h('div', { className: 'bt-trace-list', role: view === 'timeline' ? 'list' : undefined }, recordRows)
        : h('p', { className: 'bt-activity-detail-empty' }, copy.noTrace),
    trace?.truncated ? h('p', { className: 'bt-trace-note' }, copy.traceTruncated) : null)
}

function EvidenceList({ evidence, selectedId, copy, onSelect }) {
  if (evidence.length === 0) return h('p', { className: 'bt-activity-detail-empty' }, copy.noEvidence)
  return h('div', { className: 'bt-task-evidence-list' }, evidence.map(item => h('button', {
    key: item.id, type: 'button', className: 'bt-task-evidence', 'data-trust': item.trust,
    'data-evidence-id': item.id, 'data-selected': selectedId === item.id || undefined,
    onClick: () => onSelect(item.id),
  },
  h('span', null,
    h('b', null, traceTitle(item, copy) || item.text || item.id),
    (item.title || item.titleKey) && item.text ? h('span', null, item.text) : null,
    ...evidenceFacts(item, copy).map((fact, index) => h('span', { key: `fact:${index}`, className: 'bt-evidence-fact' }, fact)),
    h('small', null, `${item.sourceId || ''}${item.at ? ` · ${when(item.at)}` : ''}`)),
  h('em', null, trustLabel(item.trust, copy)))))
}

function verificationLabel(status, copy) {
  return status === 'verified' ? copy.verified
    : status === 'pending' ? copy.pending
      : status === 'stale' ? copy.staleEvidence
        : status === 'needs-review' ? copy.needsReview : status || copy.pending
}

function stageText(location, copy) {
  if (!location || !Number.isInteger(location.stageCount) || location.stageCount < 2) return null
  const index = Math.min(Math.max(0, Number(location.stageIndex) || 0), location.stageCount - 1)
  return {
    label: copy.stageOf.replace('{index}', String(index + 1)).replace('{count}', String(location.stageCount)),
    stage: location.stageTitle || '',
    goal: location.goalTitle || '',
    index,
    count: location.stageCount,
  }
}

function StageRail({ location, copy }) {
  const stage = stageText(location, copy)
  if (stage === null) return null
  return h('div', { className: 'bt-flow-stage' },
    h('div', { className: 'bt-flow-stage-head' },
      h('span', null, stage.label, stage.stage ? ` · ${stage.stage}` : ''),
      stage.goal ? h('small', null, `${copy.goal}: ${stage.goal}`) : null),
    h('div', { className: 'bt-flow-stage-rail', 'aria-hidden': true },
      Array.from({ length: stage.count }, (_, step) => h('i', {
        key: step,
        'data-state': step < stage.index ? 'done' : step === stage.index ? 'current' : 'pending',
      }))))
}

function stepText(step, copy) {
  if (step.id === 'requested') {
    const item = step.item
    return [sourceLabel(item.source, copy), item.stageTitle, item.roomName].filter(Boolean).join(' · ')
  }
  if (step.id === 'assigned') {
    const handoff = step.item.handoff
    if (handoff) {
      const route = [handoff.from?.name || handoff.from?.id, handoff.to?.name || handoff.to?.id].filter(Boolean).join(' → ')
      return [route, handoff.name].filter(Boolean).join(' · ') || copy.unassigned
    }
    return step.item.ownerName
      ? `${step.item.ownerName}${step.item.ownerRole ? ` · ${step.item.ownerRole}` : ''}`
      : copy.unassigned
  }
  if (step.id === 'running') {
    if (step.item.blockers?.length > 0) return step.item.blockers.join(' · ')
    const attempt = Number.isFinite(step.item.attemptNumber) ? copy.attemptNumber.replace('{number}', String(step.item.attemptNumber)) : ''
    return [attempt, step.item.checkpoint].filter(Boolean).join(' · ') || (step.state === 'current' ? copy.inProgress : copy.stepNotReached)
  }
  if (step.id === 'result') {
    const item = step.item.evidence
    if (!item) return copy.stepNotReached
    const command = item.command
      ? `${copy.command}: ${item.command.text}${Number.isInteger(item.command.exitCode) ? ` · ${copy.exitCode} ${item.command.exitCode}` : ''}`
      : ''
    return [traceTitle(item, copy), traceDetail(item, copy), command].filter(Boolean).join(' · ')
  }
  if (step.id === 'verifying') {
    const verification = step.item.verification
    if (!verification) return copy.stepNotReached
    if (verification.status === 'pending') return verification.reason || copy.stepNotReached
    return [verificationLabel(verification.status, copy), verification.reason].filter(Boolean).join(' · ')
  }
  return step.item.completed ? copy.verified : step.state === 'current' ? copy.pending : ''
}

function TaskFlow({ flow, location, copy }) {
  if (!flow) return null
  return h('section', { className: 'bt-flow', 'aria-label': copy.taskFlow },
    h('div', { className: 'bt-flow-head' },
      h('h4', null, copy.taskFlow),
      h('span', { className: 'bt-flow-status', 'data-status': flow.status, title: flow.status }, statusLabel(flow.status, copy))),
    h(StageRail, { location, copy }),
    h('ol', { className: 'bt-flow-steps' },
      flow.steps.map(step => {
        const text = stepText(step, copy)
        return h('li', {
          key: step.id,
          className: 'bt-flow-step',
          'data-step': step.id,
          'data-state': step.state,
          'aria-current': step.state === 'current' ? 'step' : undefined,
        },
        h('span', { className: 'bt-flow-dot', 'aria-hidden': true }),
        h('div', { className: 'bt-flow-step-copy' },
          h('b', null, flowLabel(step.id, copy), h('em', { className: 'bt-flow-state' }, flowStateLabel(step.state, copy))),
          text ? h('span', { title: text }, text) : null,
          step.at ? h('time', null, when(step.at)) : null))
      })))
}

function Detail({ task, detail, detailStatus, detailError, roster, rolesById, allTasks, copy }) {
  const [selectedEvidenceId, setSelectedEvidenceId] = useState(null)
  if (!task) return h('aside', { className: 'bt-activity-detail' }, h('p', { className: 'bt-activity-detail-empty' }, copy.noDetail))
  const shown = detail?.task ?? task
  const role = rolesById.get(shown.ownerId)
  const parent = shown.parentId ? allTasks.find(item => item.id === shown.parentId) : undefined
  const children = allTasks.filter(item => item.parentId === shown.id)
  const linkedHandoffs = Array.isArray(detail?.handoffs) ? detail.handoffs : []
  const childRows = [
    ...children,
    ...linkedHandoffs.filter(item => !children.some(child => child.id === item.id)),
  ]
  const parentText = parent?.title || (shown.source === 'goal' && shown.subtitle ? `${copy.goal}: ${shown.subtitle}` : shown.parentId)
  const warnings = [
    ...(Array.isArray(shown.warnings) ? shown.warnings : []),
    ...(Array.isArray(detail?.warnings) ? detail.warnings.map(item => item.message).filter(Boolean) : []),
  ]
  const stageTitle = detail?.location?.stageTitle || shown.stageTitle
  const blockers = Array.isArray(detail?.blockers) ? detail.blockers : []
  const attempt = detail?.attempt
  const handoff = detail?.handoff
  const recovery = detail?.recovery
  const evidence = Array.isArray(detail?.evidence) ? detail.evidence : []
  const artifacts = Array.isArray(detail?.artifacts) ? detail.artifacts : []
  const detailNotice = detailStatus === 'loading' && detail === null ? h('p', { className: 'bt-task-detail-state', role: 'status' }, copy.detailLoading)
    : detail?.empty === true ? h('p', { className: 'bt-task-detail-state', role: 'status' }, copy.detailUnavailable)
      : detailError ? h('p', { className: 'bt-task-detail-state', role: 'alert' }, detail ? copy.detailStale : (detailError || copy.detailError), detail ? h('span', null, detailError) : null) : null
  const flow = detail && detail.empty !== true ? taskFlowModel(detail) : null
  return h('aside', { className: 'bt-activity-detail', 'aria-label': copy.detail },
    h('div', { className: 'bt-activity-detail-head' },
      h(OwnerMark, { task: shown, roster, role, copy, size: 38 }),
      h('div', null,
        h('b', null, shown.title || shown.sourceId),
        h('span', null, `${sourceLabel(shown.source, copy)} · ${shown.ownerName || copy.noOwner}`),
        h('small', { 'data-main': role?.main || undefined }, shown.ownerKind === 'group' ? copy.room : role ? `${shown.ownerRole || role.role || copy.member} · ${permissionOf(role, copy)}` : copy.noOwner))),
    detailNotice,
    flow ? h(TaskFlow, { flow, location: detail.location, copy }) : null,
    h('dl', null,
      h('div', null, h('dt', null, copy.status), h('dd', null, h('span', { className: 'bt-activity-status', 'data-status': shown.sourceStatus, title: shown.sourceStatus }, statusLabel(shown.sourceStatus, copy)))),
      h('div', null, h('dt', null, copy.evidence), h('dd', null, h('span', { className: 'bt-activity-task-evidence', 'data-evidence-state': shown.evidenceState ?? 'pending' }, evidenceStateLabel(shown.evidenceState, copy)))),
      h('div', null, h('dt', null, copy.sourceId), h('dd', { className: 'bt-activity-id' }, shown.sourceId || shown.id)),
      ...(stageTitle ? [h('div', { key: 'stage' }, h('dt', null, copy.stage), h('dd', null, stageTitle))] : []),
      ...(detail && attempt ? [h('div', { key: 'attempt' }, h('dt', null, copy.attempt), h('dd', null, h('span', { className: 'bt-activity-id' }, `${attempt.id || copy.none}${attempt.number ? ` · ${copy.attemptNumber.replace('{number}', String(attempt.number))}` : ''}${attempt.status ? ` · ${statusLabel(attempt.status, copy)}` : ''}`)))] : []),
      ...(detail && handoff ? [h('div', { key: 'handoff' }, h('dt', null, copy.handoffRoute), h('dd', null, [handoff.from?.name || handoff.from?.id, handoff.to?.name || handoff.to?.id].filter(Boolean).join(' → ') || copy.none, handoff.status ? ` · ${statusLabel(handoff.status, copy)}` : '', handoff.name ? ` · ${handoff.name}` : ''))] : []),
      ...(detail ? [h('div', { key: 'checkpoint' }, h('dt', null, copy.latestCheckpoint), h('dd', null, detail.checkpoint?.text || copy.none))] : []),
      ...(detail && recovery ? [h('div', { key: 'recovery' }, h('dt', null, copy.recovery), h('dd', null, recovery.records?.length > 0 ? recovery.records.map(item => `${item.kind}: ${item.summary}`).join(' · ') : copy.none))] : []),
      ...(detail ? [h('div', { key: 'next' }, h('dt', null, copy.nextAction), h('dd', null, detail.nextAction?.text || copy.none))] : []),
      ...(detail ? [h('div', { key: 'blockers' }, h('dt', null, copy.blockers), h('dd', null, blockers.length > 0
        ? h('ul', { className: 'bt-task-blockers' }, blockers.map(item => h('li', { key: item.id, 'data-kind': item.kind }, item.text)))
        : copy.noBlockers))] : []),
      ...(parentText ? [h('div', { key: 'parent' }, h('dt', null, copy.parent), h('dd', null, parentText))] : []),
      ...(childRows.length > 0 ? [h('div', { key: 'children' }, h('dt', null, copy.children), h('dd', null,
        h('ul', { className: 'bt-activity-children' }, childRows.map(child => h('li', { key: child.id }, child.title || child.sourceId || child.id))))) ] : []),
      ...(shown.roomName ? [h('div', { key: 'room' }, h('dt', null, copy.room), h('dd', null, shown.roomName))] : []),
      ...(shown.acceptance ? [h('div', { key: 'acceptance' }, h('dt', null, copy.acceptance), h('dd', null, shown.acceptance))] : []),
      ...(shown.note ? [h('div', { key: 'note' }, h('dt', null, copy.note), h('dd', null, shown.note))] : []),
      ...(!detail && shown.evidence ? [h('div', { key: 'evidence' }, h('dt', null, copy.evidence), h('dd', null, shown.evidence))] : []),
      ...(detail ? [h('div', { key: 'verification' }, h('dt', null, copy.verification), h('dd', null, `${verificationLabel(detail.verification?.status, copy)}${detail.verification?.reason ? ` · ${detail.verification.reason}` : ''}`))] : []),
      ...(warnings.length > 0 ? [h('div', { key: 'warning', className: 'bt-activity-warning' }, h('dt', null, copy.warning), h('dd', null, warnings.join(' · ')))] : [])),
    detail ? h('section', { className: 'bt-task-section' },
      h('h4', null, copy.evidence),
      h(EvidenceList, { evidence, selectedId: selectedEvidenceId, copy, onSelect: setSelectedEvidenceId })) : null,
    detail ? h('section', { className: 'bt-task-section' },
      h('h4', null, copy.artifacts),
      artifacts.length > 0 ? h('div', { className: 'bt-task-artifacts' }, artifacts.map((item, index) => h('div', {
        key: `${item.path}:${item.digest ?? index}`, className: 'bt-task-artifact', 'data-trust': item.trust,
      }, h('b', null, item.name || item.path), h('span', { className: 'bt-activity-id' }, item.path), h('small', null, item.digest || '')))) : h('p', { className: 'bt-activity-detail-empty' }, copy.noArtifacts)) : null,
    detail && detail.empty !== true ? h(TraceExplorer, { trace: detail.trace, copy, onSelectEvidence: setSelectedEvidenceId }) : null)
}

export function TeamActivityView({ data, roster, status = 'ready', error = '', selectedId = null, filters = {}, work = null, detail = null, detailStatus = 'idle', detailError = '', onSelect = () => {}, onFilter = () => {}, onClose = () => {}, leaving = false }) {
  const copy = copyText()
  const partialData = data
  const partialWarnings = Array.isArray(partialData?.warnings) ? partialData.warnings.map(item => item.message).filter(Boolean) : []
  if (status === 'error' && !data) {
    return h('section', { className: 'bt-team-activity', role: 'dialog', 'aria-modal': true, 'aria-label': copy.title, 'aria-busy': false, 'data-leaving': leaving || undefined },
      h(DialogHead, { copy, onClose, roster }),
      h('p', { className: 'bt-error bt-activity-error', role: 'alert' }, error || copy.error))
  }
  if (status === 'loading' && !data) {
    return h('section', { className: 'bt-team-activity', role: 'dialog', 'aria-modal': true, 'aria-label': copy.title, 'aria-busy': true, 'data-leaving': leaving || undefined },
      h(DialogHead, { copy, onClose, roster }),
      h('div', { className: 'bt-activity-skeleton', role: 'status', 'aria-label': copy.loading }, h('span'), h('span'), h('span')))
  }
  const dataMode = resolveDataMode(data)
  if (dataMode === 'unknown') {
    return h('section', { className: 'bt-team-activity', role: 'dialog', 'aria-modal': true, 'aria-label': copy.title, 'aria-busy': false, 'data-leaving': leaving || undefined },
      h(DialogHead, { copy, onClose, dataMode, roster }),
      h('p', { className: 'bt-error bt-activity-error', role: 'alert' }, copy.dataUnavailable))
  }

  const view = filterActivityModel(data, filters)
  const tasks = view.tasks ?? []
  const allTasks = data?.tasks ?? []
  const activity = data?.activity ?? []
  const roles = data?.roles ?? []
  const rolesById = new Map(roles.map(role => [role.id, role]))
  const selected = tasks.find(task => task.id === selectedId) ?? tasks[0] ?? null
  const matchingDetail = detail?.taskId === selected?.id || detail?.task?.id === selected?.id ? detail : null
  const detailModeMismatch = matchingDetail !== null && resolveDataMode(matchingDetail) !== dataMode
  const selectedDetail = detailModeMismatch ? null : matchingDetail
  const selectedDetailError = detailModeMismatch ? copy.detailModeMismatch : detailError
  const empty = allTasks.length === 0 && activity.length === 0
  const noMatch = allTasks.length > 0 && tasks.length === 0
  const noCurrentTasks = allTasks.length === 0
  const roleFilter = filters.role ?? 'all'
  const roleName = rolesById.get(roleFilter)?.name || roleFilter
  const roleHasNoTasks = roleFilter !== 'all' && rolesById.has(roleFilter) && !allTasks.some(task => task.ownerId === roleFilter)
  const statuses = [...new Set(allTasks.map(task => task.sourceStatus).filter(Boolean))].map(status => ({ value: status, label: statusLabel(status, copy) }))
  const sourceKeys = data?.filters?.sources ?? ['goal', 'handoff']
  const warningMessages = partialWarnings.length > 0 ? partialWarnings : allTasks.flatMap(task => task.warnings ?? [])
  const partial = data?.partial === true || warningMessages.length > 0
  const lockReason = typeof roster?.readOnly === 'string' ? roster.readOnly.trim() : ''
  const breakdown = flowBreakdown(allTasks)
  const doneCount = allTasks.filter(task => task.sourceStatus === 'done').length
  const verifiedCount = Number.isFinite(data?.summary?.verified) ? data.summary.verified : allTasks.filter(task => task.evidenceState === 'verified').length
  const botStatuses = botStatusModel(data, isLiveDataMode(dataMode) ? work : null)
  const heatmap = (data?.heatmap ?? []).map(cell => h('span', {
    key: cell.day,
    className: 'bt-activity-heat-cell',
    'data-day': cell.day,
    'data-count': cell.count,
    style: { '--bt-heat': Math.min(4, cell.count) / 4 },
    title: `${cell.day} · ${cell.count}`,
  }, h('b', null, String(cell.count)), h('small', null, cell.day.slice(5))))
  const taskRows = tasks.map(task => h(TaskRow, {
    key: task.id,
    task,
    roster,
    role: rolesById.get(task.ownerId),
    selected: selected?.id === task.id,
    copy,
    onSelect,
  }))
  const activityRows = activity.slice(0, 12).map(item => h('div', {
    key: item.id,
    className: 'bt-activity-record',
    'data-source': item.source,
    'data-kind': item.kind,
  },
  h('b', null, item.botName || 'DS Bot'),
  h('span', null, `${sourceLabel(item.source, copy)}${item.kind ? ` · ${item.kind}` : ''} · ${item.text}`),
  h('time', null, when(item.at))))
  const taskMessage = noMatch ? (roleHasNoTasks ? copy.noCurrentFor.replace('{name}', roleName) : copy.noMatch) : noCurrentTasks ? copy.noCurrentTasks : ''
  const body = empty
    ? h('div', { className: 'bt-empty bt-activity-empty', role: 'status' }, copy.empty)
    : h('div', { className: 'bt-activity-body' },
      h('div', { className: 'bt-activity-list' }, taskMessage ? h('p', { className: 'bt-empty bt-activity-no-task' }, taskMessage) : taskRows),
      h(Detail, { task: selected, detail: selectedDetail, detailStatus, detailError: selectedDetailError, roster, rolesById, allTasks, copy }),
      h('div', { className: 'bt-activity-recent' },
        h('h3', null, copy.recent),
        activityRows.length > 0 ? activityRows : h('p', { className: 'bt-activity-detail-empty' }, copy.empty)))
  return h('section', { className: 'bt-team-activity', role: 'dialog', 'aria-modal': true, 'aria-label': copy.title, 'data-leaving': leaving || undefined, 'data-partial': partial || undefined },
    h(DialogHead, { copy, onClose, dataMode, partial, roster }),
    error ? h('p', { className: 'bt-activity-stale', role: 'status' }, copy.stale, h('span', null, error)) : null,
    lockReason ? h('p', { className: 'bt-activity-host-read-only', role: 'status' }, copy.readOnlyHost, h('span', null, hostText(lockReason))) : null,
    partial ? h('p', { className: 'bt-activity-partial-note', role: 'status' }, `${copy.partial}: ${warningMessages.join(' · ')}`) : null,
    h('div', { className: 'bt-activity-summary' },
      h('span', null, h('b', null, String(data?.summary?.active ?? 0)), copy.inProgress),
      h('span', null, h('b', null, String(data?.summary?.waiting ?? 0)), copy.waiting),
      h('span', null, h('b', null, String(data?.summary?.attention ?? 0)), copy.needsAttention),
      h('span', null, h('b', null, String(doneCount)), copy.stepDone),
      h('span', null, h('b', null, String(verifiedCount)), copy.verified),
      h('span', null, h('b', null, String(data?.summary?.activity ?? 0)), copy.activity)),
    h('div', { className: 'bt-activity-status-band' },
      h(BotStatusStrip, { bots: botStatuses, copy, filterRole: roleFilter, onRole: id => onFilter({ role: id, source: 'all', status: 'all', attention: false }) }),
      h(CompletionBar, { counts: breakdown, copy })),
    h('div', { className: 'bt-activity-heat-wrap' },
      h('div', { className: 'bt-activity-section-head' }, h('span', null, copy.sevenDay), h('small', null, copy.activityOnly)),
      h('div', { className: 'bt-activity-heatmap', 'aria-label': copy.sevenDay }, heatmap)),
    h('div', { className: 'bt-activity-toolbar' },
      h(Filter, { label: copy.role, value: filters.role ?? 'all', allLabel: copy.all, options: roles.map(role => ({ value: role.id, label: role.role ? `${role.name} · ${role.role}` : role.name })), onChange: value => onFilter({ ...filters, role: value }) }),
      h(Filter, { label: copy.source, value: filters.source ?? 'all', allLabel: copy.all, options: sourceKeys.map(source => ({ value: source, label: sourceLabel(source, copy) })), onChange: value => onFilter({ ...filters, source: value }) }),
      h(Filter, { label: copy.status, value: filters.status ?? 'all', allLabel: copy.all, options: statuses, onChange: value => onFilter({ ...filters, status: value }) }),
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm bt-activity-attention', 'aria-pressed': filters.attention === true, 'data-active': filters.attention || undefined, onClick: () => onFilter({ ...filters, attention: !filters.attention }) }, copy.waitingAttention)),
    body)
}

export async function requestTaskDetail(callImpl, taskId) {
  const value = await callImpl('task-detail', { taskId })
  if (value?.taskId !== taskId) throw new Error('Task detail did not match the selected task')
  if (resolveDataMode(value) === 'unknown') throw new Error('Task detail data mode is missing or invalid')
  return value
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function trapDialogFocus(root) {
  if (!root?.ownerDocument) return () => {}
  const document = root.ownerDocument
  const trigger = document.activeElement
  const focusable = () => [...root.querySelectorAll(FOCUSABLE)]
    .filter(element => element.getAttribute('aria-hidden') !== 'true' && element.closest('[inert]') === null)
  const onKeyDown = (event) => {
    if (event.key !== 'Tab') return
    const items = focusable()
    if (items.length === 0) {
      event.preventDefault()
      if (typeof root.focus === 'function') root.focus()
      return
    }
    const first = items[0]
    const last = items.at(-1)
    const active = document.activeElement
    if (event.shiftKey && (active === first || !root.contains(active))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (active === last || !root.contains(active))) {
      event.preventDefault()
      first.focus()
    }
  }
  document.addEventListener('keydown', onKeyDown)
  const initial = focusable()[0] ?? root
  if (typeof initial.focus === 'function') initial.focus()
  return () => {
    document.removeEventListener('keydown', onKeyDown)
    if (trigger && trigger.isConnected !== false && typeof trigger.focus === 'function') trigger.focus()
  }
}

function TeamActivityShell({ roster, work = null, onClose = () => {}, callImpl = apiCall, leaving = false }) {
  const [data, setData] = useState(null)
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [filters, setFilters] = useState({ role: 'all', source: 'all', status: 'all', attention: false })
  const [detail, setDetail] = useState(null)
  const [detailStatus, setDetailStatus] = useState('idle')
  const [detailError, setDetailError] = useState('')
  const detailRef = useRef(null)
  const layerRef = useRef(null)
  useEscape(onClose)
  useEffect(() => trapDialogFocus(layerRef.current), [])
  useEffect(() => {
    let alive = true
    let loaded = false
    let inFlight = false
    const load = () => {
      if (inFlight) return
      inFlight = true
      Promise.resolve().then(() => callImpl('team-activity')).then(value => {
        if (!alive) return
        if (resolveDataMode(value) === 'unknown') throw new Error('Team activity data mode is missing or invalid')
        loaded = true
        setData(value)
        setStatus('ready')
        setError('')
      }).catch(failure => {
        if (!alive) return
        setError(String(failure?.message ?? failure))
        if (!loaded) setStatus('error')
      }).finally(() => { inFlight = false })
    }
    load()
    const timer = setInterval(load, 15_000)
    window.addEventListener('focus', load)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('focus', load)
    }
  }, [callImpl])
  const visibleTasks = data === null ? [] : filterActivityModel(data, filters).tasks
  const selectedTask = visibleTasks.find(task => task.id === selectedId) ?? visibleTasks[0]
  const selectedTaskId = selectedTask?.id ?? null
  const selectedTaskVersion = selectedTask === undefined ? '' : `${selectedTask.sourceStatus}:${selectedTask.evidenceState ?? ''}:${selectedTask.updatedAt ?? ''}`
  useEffect(() => {
    if (selectedTaskId === null) {
      detailRef.current = null
      setDetail(null)
      setDetailStatus('idle')
      setDetailError('')
      return undefined
    }
    let alive = true
    setDetailStatus('loading')
    setDetailError('')
    Promise.resolve().then(() => requestTaskDetail(callImpl, selectedTaskId)).then(value => {
      if (!alive) return
      detailRef.current = value
      setDetail(value)
      setDetailStatus('ready')
    }).catch(failure => {
      if (!alive) return
      setDetailError(String(failure?.message ?? failure))
      setDetailStatus(detailRef.current?.taskId === selectedTaskId ? 'ready' : 'error')
    })
    return () => { alive = false }
  }, [selectedTaskId, selectedTaskVersion, callImpl])
  return h('div', { ref: layerRef, className: 'bt-activity-layer', 'data-leaving': leaving || undefined },
    h('div', { className: 'bt-scrim', onMouseDown: onClose }),
    h(TeamActivityView, { data, roster, work, status, error, selectedId, filters, detail, detailStatus, detailError, onSelect: setSelectedId, onFilter: setFilters, onClose }))
}

// The live work subscription lives only while this dialog is open: the
// overlay layer must not re-render every other panel on each work tick.
function TeamActivityLive({ useWork, ...props }) {
  const work = useWork(value => value)
  return h(TeamActivityShell, { ...props, work })
}

export function TeamActivity(props) {
  return props.useWork ? h(TeamActivityLive, props) : TeamActivityShell(props)
}

export const TEAM_ACTIVITY_CSS = `
.bt-activity-layer{position:fixed;inset:var(--dsh-frame-chrome-top,0px) 0 0;z-index:60;display:flex;align-items:center;justify-content:center;padding:8px;box-sizing:border-box;font-family:var(--bt-font)}
.bt-activity-layer[data-leaving]{pointer-events:none}
.bt-activity-layer[data-leaving] .bt-scrim{opacity:0;transition:opacity .16s ease-in}
.bt-activity-layer[data-leaving]>[role=dialog]{animation:bt-dialog-sink .16s cubic-bezier(.4,0,1,1) forwards}
.bt-team-activity{position:relative;display:flex;flex-direction:column;width:100%;height:100%;max-width:1600px;min-height:0;border:.5px solid var(--bt-line-2);border-radius:16px;background:var(--bt-main);color:var(--bt-ink);box-shadow:var(--bt-dialog-shadow);overflow:hidden;animation:bt-dialog-rise ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing},bt-veil-in .22s ease-out}
.bt-activity-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:16px 20px 12px;border-bottom:.5px solid var(--bt-line)}
.bt-activity-head h2{margin:0;font-size:15px;line-height:20px;font-weight:600}.bt-activity-head p{margin:4px 0 0;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-activity-head-meta{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px}
.bt-activity-mode{font-size:11px;line-height:16px;color:var(--bt-ink-2);border:1px solid var(--bt-line);border-radius:999px;padding:2px 8px;white-space:nowrap}
.bt-activity-mode[data-mode=live]{border-color:color-mix(in srgb,var(--bt-green) 40%,var(--bt-line));color:var(--bt-green)}
.bt-activity-mode[data-partial]{border-color:color-mix(in srgb,var(--bt-star) 40%,var(--bt-line));color:var(--bt-star)}
.bt-activity-mode[data-host-locked]{border-color:color-mix(in srgb,var(--bt-danger) 40%,var(--bt-line));color:var(--bt-danger)}
.bt-activity-close{flex:none}
.bt-activity-stale,.bt-activity-partial-note,.bt-activity-host-read-only{display:flex;gap:8px;align-items:baseline;margin:0;padding:8px 20px;border-bottom:.5px solid var(--bt-line);font-size:12px;line-height:16px}
.bt-activity-stale{background:var(--bt-danger-soft);color:var(--bt-danger)}.bt-activity-stale span{color:var(--bt-ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-activity-partial-note,.bt-activity-host-read-only{background:var(--bt-tag-bg);color:var(--bt-ink-2)}.bt-activity-host-read-only{color:var(--bt-danger)}
.bt-activity-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:1px;padding:10px 20px;border-bottom:.5px solid var(--bt-line);background:var(--bt-card)}
.bt-activity-summary span{display:flex;align-items:baseline;gap:5px;font-size:11px;line-height:16px;color:var(--bt-ink-2)}.bt-activity-summary b{font-size:22px;line-height:28px;font-weight:600;color:var(--bt-ink);font-variant-numeric:tabular-nums}
.bt-activity-progress{padding:9px 20px 10px;border-bottom:.5px solid var(--bt-line)}
.bt-activity-status-band>.bt-activity-bots-wrap{border-bottom:0;min-width:0}
.bt-activity-status-band>.bt-activity-progress{border-bottom:0;border-left:.5px solid var(--bt-line);min-width:0;justify-content:center}
.bt-activity-progress-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;font-size:11px;line-height:16px;color:var(--bt-ink-2)}
.bt-activity-progress-head b{font-size:13px;line-height:18px;font-weight:600;color:var(--bt-ink);font-variant-numeric:tabular-nums}
.bt-activity-progress-rail{display:flex;height:6px;margin-top:7px;border-radius:999px;background:var(--bt-line);overflow:hidden}
.bt-activity-progress-rail i{flex-basis:0;min-width:3px}
.bt-activity-progress-rail i[data-kind=completed]{background:var(--bt-green)}
.bt-activity-progress-rail i[data-kind=reported]{background:var(--bt-accent)}
.bt-activity-progress-rail i[data-kind=attention]{background:var(--bt-danger)}
.bt-activity-progress-rail i[data-kind=waiting]{background:var(--bt-star)}
.bt-activity-progress-rail i[data-kind=working]{background:color-mix(in srgb,var(--bt-green) 48%,var(--bt-line))}
.bt-activity-progress-rail i[data-kind=idle]{background:var(--bt-ink-3)}
.bt-activity-progress-legend{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:8px;font-size:11px;line-height:16px;color:var(--bt-ink-2)}
.bt-activity-progress-legend span{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.bt-activity-progress-legend i{width:7px;height:7px;border-radius:50%;background:var(--bt-ink-3);corner-shape:round}
.bt-activity-progress-legend i[data-kind=completed]{background:var(--bt-green)}.bt-activity-progress-legend i[data-kind=reported]{background:var(--bt-accent)}.bt-activity-progress-legend i[data-kind=attention]{background:var(--bt-danger)}.bt-activity-progress-legend i[data-kind=waiting]{background:var(--bt-star)}.bt-activity-progress-legend i[data-kind=working]{background:color-mix(in srgb,var(--bt-green) 48%,var(--bt-line))}
.bt-activity-progress-legend b{font-weight:600;color:var(--bt-ink);font-variant-numeric:tabular-nums}
.bt-activity-progress p{margin:6px 0 0;font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.bt-activity-status-band{display:grid;grid-template-columns:minmax(0,1fr) minmax(260px,320px);border-bottom:.5px solid var(--bt-line)}
.bt-activity-bots-wrap,.bt-activity-heat-wrap{border-bottom:.5px solid var(--bt-line);padding:10px 20px}
.bt-activity-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:8px;font-size:11px;line-height:16px;color:var(--bt-ink-2)}
.bt-activity-section-head small{font-size:10px;line-height:12px;color:var(--bt-ink-3)}
.bt-activity-bots{display:flex;gap:8px;overflow-x:auto;padding:2px 2px 6px;scrollbar-width:thin;overscroll-behavior-x:contain}
.bt-activity-bot{display:flex;flex:none;align-items:flex-start;gap:8px;width:clamp(240px,22vw,300px);min-height:78px;padding:8px;border:1px solid var(--bt-line);border-radius:12px;background:var(--bt-card);color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer;scroll-snap-align:start;transition:background-color .12s ease,border-color .12s ease}
.bt-activity-bot:hover{background:var(--bt-hover)}
.bt-activity-bot[data-main]{border-color:color-mix(in srgb,var(--bt-accent) 30%,var(--bt-line))}
.bt-activity-bot[data-selected]{border-color:var(--bt-accent);background:var(--bt-accent-soft)}
.bt-activity-bot:focus-visible{outline:2px solid var(--bt-accent);outline-offset:2px}
.bt-activity-bot-copy{display:flex;min-width:0;flex:1;flex-direction:column;gap:2px}
.bt-activity-bot-copy b{display:flex;min-width:0;align-items:baseline;gap:5px;font-size:12px;line-height:16px;font-weight:600}
.bt-activity-bot-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-activity-bot-role{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:16px;font-weight:400;color:var(--bt-ink-3)}
.bt-activity-bot-tail em{flex:none;font-style:normal;font-size:11px;line-height:16px;font-weight:500;color:var(--bt-accent);border:1px solid color-mix(in srgb,var(--bt-accent) 38%,var(--bt-line));border-radius:999px;padding:0 5px}
.bt-activity-bot-state{display:flex;min-width:0;align-items:center;gap:4px;overflow:hidden;white-space:nowrap;font-size:11px;line-height:16px;color:var(--bt-ink-2)}
.bt-activity-bot-state span{min-width:0;overflow:hidden;text-overflow:ellipsis}
.bt-activity-bot-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--bt-ink-3);corner-shape:round}
.bt-activity-bot-dot[data-state=working]{background:var(--bt-green)}.bt-activity-bot-dot[data-state=waiting]{background:var(--bt-star)}.bt-activity-bot-dot[data-state=alert]{background:var(--bt-danger)}
.bt-activity-bot-task{display:-webkit-box;overflow:hidden;font-size:11px;line-height:16px;color:var(--bt-ink-3);-webkit-line-clamp:2;-webkit-box-orient:vertical}
.bt-activity-bot-tail{display:flex;flex:none;flex-direction:column;align-items:flex-end;gap:2px;font-size:11px;line-height:16px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-activity-bot-verified{color:var(--bt-green)}
.bt-activity-heatmap{display:grid;grid-template-columns:repeat(7,1fr);gap:6px}
.bt-activity-heat-cell{display:flex;flex-direction:column;gap:2px;align-items:center;min-width:0;padding:6px 2px;border-radius:6px;background:color-mix(in srgb,var(--bt-accent) calc(var(--bt-heat,0) * 12%),var(--bt-card));font-size:10px;line-height:12px;color:var(--bt-ink-2)}
.bt-activity-heat-cell b{font-size:13px;line-height:18px;color:var(--bt-ink);font-variant-numeric:tabular-nums}
.bt-activity-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:end;padding:10px 20px;border-bottom:.5px solid var(--bt-line)}
.bt-activity-filter{display:flex;flex-direction:column;gap:4px;font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.bt-activity-filter .bt-select{width:170px;min-width:170px;height:34px}
.bt-activity-attention[data-active]{background:var(--bt-accent-soft);color:var(--bt-accent)}
.bt-activity-body{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(220px,.8fr) minmax(190px,.65fr);min-height:0;flex:1;overflow:hidden;animation:bt-veil-in .22s ease-out}
.bt-activity-list{padding:8px;border-right:.5px solid var(--bt-line);overflow:auto;min-width:0}
.bt-activity-task{display:flex;width:100%;min-height:44px;align-items:center;gap:8px;padding:8px;border:0;border-radius:8px;background:none;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}
.bt-activity-task:hover,.bt-activity-task[data-selected]{background:var(--bt-hover)}
.bt-activity-task:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px}
.bt-activity-task-main{display:flex;min-width:0;flex:1;flex-direction:column;gap:2px}
.bt-activity-task-title{font-size:12px;line-height:16px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-activity-task-meta,.bt-activity-task-time{font-size:11px;line-height:16px;color:var(--bt-ink-3)}.bt-activity-task-meta{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-activity-task-state{width:max-content;max-width:100%;font-size:11px;line-height:16px;color:var(--bt-ink-2);background:var(--bt-tag-bg);border-radius:999px;padding:0 6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bt-activity-task-evidence{width:max-content;max-width:100%;font-size:11px;line-height:16px;color:var(--bt-ink-2);border:1px solid var(--bt-line);border-radius:999px;padding:0 6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bt-activity-task-evidence[data-evidence-state=verified]{color:var(--bt-green);border-color:color-mix(in srgb,var(--bt-green) 42%,var(--bt-line))}.bt-activity-task-evidence[data-evidence-state=executed]{color:var(--bt-accent);border-color:color-mix(in srgb,var(--bt-accent) 42%,var(--bt-line))}.bt-activity-task-evidence[data-evidence-state=stale],.bt-activity-task-evidence[data-evidence-state=needs-review]{color:var(--bt-danger)}
.bt-activity-task-state[data-status=waiting],.bt-activity-task-state[data-status=reported],.bt-activity-status[data-status=waiting],.bt-activity-status[data-status=reported]{color:var(--bt-star)}.bt-activity-task-state[data-status=blocked],.bt-activity-task-state[data-status=failed],.bt-activity-task-state[data-status=unknown],.bt-activity-status[data-status=blocked],.bt-activity-status[data-status=failed],.bt-activity-status[data-status=unknown]{color:var(--bt-danger)}
.bt-activity-task-time{flex:none}
.bt-activity-owner-mark{display:inline-flex;flex:none;align-items:center;justify-content:center;border-radius:999px;background:var(--bt-tag-bg);color:var(--bt-ink-2);font-size:12px;font-weight:600}
.bt-activity-detail{padding:16px;border-right:.5px solid var(--bt-line);overflow:auto;min-width:0}
.bt-activity-detail-head{display:flex;gap:8px;align-items:center;margin-bottom:16px}.bt-activity-detail-head>div{display:flex;min-width:0;flex-direction:column;gap:2px}
.bt-activity-detail-head b{font-size:13px;line-height:18px;overflow-wrap:anywhere}.bt-activity-detail-head span,.bt-activity-detail-head small{font-size:11px;line-height:16px;color:var(--bt-ink-3);overflow-wrap:anywhere}.bt-activity-detail-head small[data-main]{color:var(--bt-accent)}
.bt-activity-detail dl{display:flex;flex-direction:column;gap:10px;margin:0}.bt-activity-detail dl>div{display:flex;flex-direction:column;gap:2px}.bt-activity-detail dt{font-size:11px;line-height:16px;color:var(--bt-ink-3)}.bt-activity-detail dd{margin:0;font-size:12px;line-height:16px;color:var(--bt-ink-2);overflow-wrap:anywhere}
.bt-flow{margin:0 0 16px;padding:10px 12px;border:1px solid var(--bt-line);border-radius:12px;background:var(--bt-card)}
.bt-flow-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.bt-flow-head h4{margin:0;font-size:12px;line-height:16px;font-weight:600}
.bt-flow-status{flex:none;font-size:11px;line-height:16px;color:var(--bt-ink-2);background:var(--bt-tag-bg);border-radius:999px;padding:0 6px}
.bt-flow-status[data-status=done]{color:var(--bt-green)}.bt-flow-status[data-status=waiting],.bt-flow-status[data-status=reported]{color:var(--bt-star)}.bt-flow-status[data-status=blocked],.bt-flow-status[data-status=failed],.bt-flow-status[data-status=unknown]{color:var(--bt-danger)}
.bt-flow-stage{margin-top:10px;padding:8px;border-radius:8px;background:var(--bt-tag-bg)}
.bt-flow-stage-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:11px;line-height:16px;color:var(--bt-ink-2)}
.bt-flow-stage-head span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-flow-stage-head small{flex:none;max-width:46%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.bt-flow-stage-rail{display:flex;gap:4px;margin-top:6px}
.bt-flow-stage-rail i{flex:1;height:4px;border-radius:4px;background:var(--bt-line)}
.bt-flow-stage-rail i[data-state=done]{background:var(--bt-green)}.bt-flow-stage-rail i[data-state=current]{background:var(--bt-accent)}
.bt-flow-steps{display:flex;flex-direction:column;margin:10px 0 0;padding:0;list-style:none}
.bt-flow-step{position:relative;display:grid;grid-template-columns:12px minmax(0,1fr);gap:8px;padding-bottom:10px}
.bt-flow-step:last-child{padding-bottom:0}
.bt-flow-step:not(:last-child)::before{content:"";position:absolute;left:5px;top:12px;bottom:-2px;width:1px;background:var(--bt-line)}
.bt-flow-dot{width:9px;height:9px;margin-top:3px;border-radius:50%;background:var(--bt-ink-3);corner-shape:round}
.bt-flow-step[data-state=done] .bt-flow-dot{background:var(--bt-green)}
.bt-flow-step[data-state=current] .bt-flow-dot{background:var(--bt-accent)}
.bt-flow-step[data-state=waiting] .bt-flow-dot{background:var(--bt-star)}
.bt-flow-step[data-state=attention] .bt-flow-dot{background:var(--bt-star)}
.bt-flow-step[data-state=blocked] .bt-flow-dot,.bt-flow-step[data-state=failed] .bt-flow-dot{background:var(--bt-danger)}
.bt-flow-step[data-state=pending] .bt-flow-dot{background:transparent;box-shadow:inset 0 0 0 1px var(--bt-line)}
.bt-flow-step-copy{display:flex;min-width:0;flex-direction:column;gap:1px}
.bt-flow-step-copy b{display:flex;align-items:baseline;gap:6px;font-size:12px;line-height:16px}
.bt-flow-state{font-style:normal;font-size:11px;line-height:16px;font-weight:400;color:var(--bt-ink-3)}
.bt-flow-step[data-state=done] .bt-flow-state{color:var(--bt-green)}
.bt-flow-step[data-state=current] .bt-flow-state{color:var(--bt-accent)}
.bt-flow-step[data-state=waiting] .bt-flow-state,.bt-flow-step[data-state=attention] .bt-flow-state{color:var(--bt-star)}
.bt-flow-step[data-state=blocked] .bt-flow-state,.bt-flow-step[data-state=failed] .bt-flow-state{color:var(--bt-danger)}
.bt-flow-step-copy span{display:-webkit-box;overflow:hidden;font-size:11px;line-height:16px;color:var(--bt-ink-2);overflow-wrap:anywhere;-webkit-line-clamp:3;-webkit-box-orient:vertical}
.bt-flow-step-copy time{font-size:11px;line-height:16px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-task-detail-state{margin:0 0 12px;padding:8px 10px;border-radius:8px;background:var(--bt-tag-bg);font-size:11px;line-height:16px;color:var(--bt-ink-2);overflow-wrap:anywhere}.bt-task-detail-state[role=alert]{background:var(--bt-danger-soft);color:var(--bt-danger)}.bt-task-detail-state span{display:block;margin-top:2px;color:var(--bt-ink-2)}
.bt-task-blockers{display:flex;flex-direction:column;gap:4px;margin:0;padding-left:16px}.bt-task-blockers li[data-kind=owner],.bt-task-blockers li[data-kind=failed-result],.bt-task-blockers li[data-kind=recovery]{color:var(--bt-danger)}
.bt-task-section{margin-top:16px;padding-top:12px;border-top:.5px solid var(--bt-line)}.bt-task-section h4,.bt-trace-head h4{margin:0;font-size:12px;line-height:16px;font-weight:600}
.bt-task-evidence-list{display:flex;flex-direction:column;gap:6px;margin-top:8px}.bt-task-evidence{display:flex;width:100%;align-items:flex-start;justify-content:space-between;gap:8px;padding:8px;border:.5px solid var(--bt-line-2);border-radius:8px;background:var(--bt-card);color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}.bt-task-evidence:hover,.bt-task-evidence[data-selected]{background:var(--bt-hover)}.bt-task-evidence:focus-visible,.bt-trace-tab:focus-visible,.bt-trace-record:focus-visible,.bt-detail-control:focus-visible{outline:2px solid var(--bt-accent);outline-offset:2px}.bt-task-evidence>span{display:flex;min-width:0;flex-direction:column;gap:2px}.bt-task-evidence b{font-size:12px;line-height:16px;overflow-wrap:anywhere}.bt-task-evidence span span,.bt-task-evidence small{font-size:11px;line-height:16px;color:var(--bt-ink-3);overflow-wrap:anywhere}.bt-evidence-fact{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--bt-ink-2)!important}.bt-task-evidence em,.bt-trace-trust{flex:none;font-style:normal;font-size:11px;line-height:16px;color:var(--bt-ink-2);border:1px solid var(--bt-line);border-radius:999px;padding:0 6px}.bt-task-evidence[data-trust=verified] em,.bt-trace-trust[data-trust=verified]{color:var(--bt-green);border-color:color-mix(in srgb,var(--bt-green) 42%,var(--bt-line))}.bt-task-evidence[data-trust=executed] em,.bt-trace-trust[data-trust=executed]{color:var(--bt-accent);border-color:color-mix(in srgb,var(--bt-accent) 42%,var(--bt-line))}.bt-task-evidence[data-trust=reported] em,.bt-trace-trust[data-trust=reported]{color:var(--bt-star)}
.bt-task-artifacts{display:flex;flex-direction:column;gap:6px;margin-top:8px}.bt-task-artifact{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 8px;padding:8px;border:.5px solid var(--bt-line-2);border-radius:8px;background:var(--bt-card)}.bt-task-artifact b{font-size:12px;line-height:16px}.bt-task-artifact span{grid-column:1/-1}.bt-task-artifact small{grid-column:1/-1;font-size:11px;line-height:16px;color:var(--bt-ink-3);overflow-wrap:anywhere}
.bt-trace-explorer{margin-top:16px;padding-top:12px;border-top:.5px solid var(--bt-line)}.bt-trace-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}.bt-trace-head small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bt-trace-tabs{display:flex;gap:4px;margin-top:8px;padding:2px;border-radius:8px;background:var(--bt-tag-bg)}.bt-trace-tab{flex:1;border:0;border-radius:6px;padding:5px 7px;background:none;color:var(--bt-ink-2);font:inherit;font-size:11px;line-height:16px;cursor:pointer}.bt-trace-tab[aria-pressed=true]{background:var(--bt-card);color:var(--bt-ink);box-shadow:var(--bt-card-shadow)}
.bt-trace-list,.bt-trace-relations{display:flex;flex-direction:column;gap:4px;margin-top:8px}.bt-trace-record{display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:start;gap:4px 8px;width:100%;padding:7px 8px;border:0;border-radius:6px;background:var(--bt-card);color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}.bt-trace-record:hover,.bt-trace-record[data-selected]{background:var(--bt-hover)}.bt-trace-record-main{display:flex;min-width:0;flex-direction:column;gap:2px}.bt-trace-record-main b{font-size:12px;line-height:16px}.bt-trace-record-main span{color:var(--bt-ink-2);font-size:11px;line-height:16px;overflow-wrap:anywhere}.bt-trace-record-main small,.bt-trace-record time{font-size:11px;line-height:16px;color:var(--bt-ink-3)}.bt-trace-record time{white-space:nowrap}.bt-trace-relation{display:flex;gap:8px;padding:6px 8px;border-radius:6px;background:var(--bt-card);font-size:11px;line-height:16px}.bt-trace-relation b{flex:none;color:var(--bt-ink-3)}.bt-trace-relation span{min-width:0;overflow-wrap:anywhere}.bt-trace-note{margin:8px 0 0;font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.bt-activity-status{display:inline-block;font-size:11px;line-height:16px;color:var(--bt-ink-2);background:var(--bt-tag-bg);border-radius:999px;padding:0 6px}
.bt-activity-id{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px!important;line-height:16px!important}
.bt-activity-children{display:flex;flex-direction:column;gap:4px;margin:0;padding-left:16px}.bt-activity-warning dd{color:var(--bt-danger)}
.bt-activity-recent{padding:16px;overflow:auto;min-width:0}.bt-activity-recent h3{margin:0 0 8px;font-size:13px;line-height:18px;font-weight:600}
.bt-activity-record{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 8px;padding:8px 0;border-top:.5px solid var(--bt-line);font-size:12px;line-height:16px}.bt-activity-record b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bt-activity-record span{grid-column:1/-1;color:var(--bt-ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bt-activity-record[data-kind=blocked] span,.bt-activity-record[data-kind=failed] span{color:var(--bt-danger)}.bt-activity-record time{color:var(--bt-ink-3);font-size:11px;line-height:16px}
.bt-activity-skeleton{display:flex;flex-direction:column;gap:8px;padding:20px;animation:bt-veil-in .22s ease-out}.bt-activity-skeleton span{display:block;height:48px;border-radius:8px;background:var(--bt-tag-bg)}
.bt-activity-empty,.bt-activity-no-task{padding:24px 20px}.bt-activity-detail-empty{padding:16px 12px;color:var(--bt-ink-3);font-size:12px;line-height:16px}.bt-activity-error{margin:0;padding:24px 20px}

@media(max-width:1080px) and (min-width:921px){.bt-activity-bot{width:240px}.bt-activity-bot-tail time{display:none}}
@media(max-width:920px){.bt-activity-status-band{grid-template-columns:minmax(0,1fr)}.bt-activity-status-band>.bt-activity-progress{border-left:0;border-top:.5px solid var(--bt-line)}}
@media(max-width:760px){.bt-activity-layer{padding:0}.bt-team-activity{border-width:0;border-radius:0;overflow-y:auto}.bt-activity-body{display:flex;flex:none;flex-direction:column;overflow:visible}.bt-activity-detail,.bt-activity-list{border-right:0;border-bottom:.5px solid var(--bt-line);overflow:visible}.bt-activity-recent{max-height:none;overflow:visible}.bt-activity-head,.bt-activity-bots-wrap,.bt-activity-heat-wrap,.bt-activity-progress,.bt-activity-toolbar,.bt-activity-stale,.bt-activity-partial-note,.bt-activity-host-read-only{padding-inline:14px}.bt-activity-head{position:sticky;top:0;z-index:5;background:var(--bt-main)}.bt-activity-head-meta{justify-content:flex-start}.bt-activity-head{gap:10px;flex-wrap:wrap}.bt-activity-bot{width:min(76vw,300px);min-height:80px}.bt-activity-task{padding:9px 8px}.bt-activity-close{min-height:40px}}
@media(max-width:520px){.bt-activity-summary{grid-template-columns:repeat(2,1fr);gap:6px 1px}.bt-activity-heatmap{gap:4px}.bt-activity-heat-cell{padding:6px 1px}.bt-activity-section-head small{display:none}.bt-activity-filter{flex:1 1 42%}.bt-activity-filter .bt-select{width:100%;min-width:0;height:40px}.bt-activity-bot{width:min(82vw,300px)}.bt-activity-bot-tail time{display:none}.bt-activity-task-time{display:none}.bt-flow{padding:9px 10px}.bt-activity-progress-legend{gap:4px 8px}}
@media(min-width:360px) and (max-width:520px){.bt-activity-summary{grid-template-columns:repeat(3,1fr)}}
@media(pointer:coarse){.bt-activity-close,.bt-activity-attention{min-height:44px}.bt-activity-task{min-height:56px;padding:10px 8px}.bt-activity-bot{min-height:88px}.bt-activity-filter .bt-select{height:44px}.bt-trace-tab,.bt-trace-record,.bt-task-evidence{min-height:44px}.bt-activity-bot-tail small{font-size:12px}}
@media(prefers-reduced-motion:reduce){.bt-team-activity,.bt-activity-layer .bt-scrim,.bt-activity-body,.bt-activity-skeleton{animation:bt-fade .12s ease-out!important}.bt-activity-layer[data-leaving]>[role=dialog],.bt-activity-layer[data-leaving] .bt-scrim{animation:bt-fade .12s ease-out reverse!important;transition:none!important}}
`
