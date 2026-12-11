// Scheduled tasks. DSH's schedule service stores each task with the Session it belongs
// to and, when it is due, sends its prompt to that Session as a new message. This
// module lists the team's tasks for Settings, creates and removes them there, and moves
// a Bot's tasks along when its chat goes on in a fresh part, so the Bot keeps seeing
// them. A group chat's task lives on the group's own Session, so the reminder reaches
// the group like a message from the user (see reminderText). DSH 0.2.0 mounts the service only with its Automation tasks bundle on, so
// the service is optional and every endpoint reports whether it is there.

import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { threadCurrentOfPart, threadOfPart } from '../../../host/threads.js'

const MAX_TITLE = 120
// A time input reports HH:mm, or HH:mm:ss when the browser's picker shows seconds.
const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/
const withSeconds = time => (time.length === 5 ? `${time}:00` : time)
// A workflow started by a scheduled reminder runs without the model, so these three
// tools are refused when the model does get a scheduled reminder turn.
const SCHEDULED_WORKFLOW_TOOLS = ['workflow', 'workflow_run', 'workflow_resume']
const SCHEDULED_WORKFLOW_REFUSAL = 'A scheduled reminder cannot start a workflow. A scheduled task starts its workflow itself; tell the user what happened instead.'
// A task bound in Settings belongs to the user: a Bot's own schedule tools may read it
// but not change or remove it.
const BOUND_TASK_REFUSAL = 'This scheduled task is tied to a workflow set in Settings. Only the user can change or delete it.'
const WORKFLOW_IN_ROOM = 'A workflow runs in a Bot’s own chat, not in a group chat.'
const SCHEDULE_REMINDER_HEAD = 'This is a scheduled message from the user'

const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })

const scheduleMessageOf = message => message?.source?.kind === 'schedule'
const messageText = (message) => {
  const content = Array.isArray(message?.content) ? message.content : []
  return content.filter(block => block?.type === 'text').map(block => block.text).join('\n')
}
const scheduleIdOf = (text) => {
  const raw = /(?:^|\n)schedule_id_json: (.*)$/m.exec(text)?.[1]
  try {
    const id = raw === undefined ? undefined : JSON.parse(raw)
    return typeof id === 'string' ? id : undefined
  } catch {
    return undefined
  }
}

// The tasks a due reminder names: DSH frames one reminder or a batch of recurring ones,
// and every dynamic field is a single line of JSON.
function remindersOf(message) {
  if (!scheduleMessageOf(message)) return null
  const text = messageText(message)
  const entries = []
  try {
    const one = /^reminder_prompt_json: (.*)$/m.exec(text)
    const batch = /^reminders_json: (.*)$/m.exec(text)
    if (one !== null) {
      const prompt = JSON.parse(one[1])
      const id = scheduleIdOf(text)
      const occurrenceAt = /^occurrence_at: (.+)$/m.exec(text)?.[1]
      if (id === undefined || typeof prompt !== 'string') return null
      entries.push({ id, prompt, occurrenceAt })
    }
    if (batch !== null) {
      const list = JSON.parse(batch[1])
      if (!Array.isArray(list)) return null
      for (const item of list) {
        if (typeof item?.schedule_id !== 'string' || typeof item?.reminder_prompt !== 'string') return null
        entries.push({ id: item.schedule_id, prompt: item.reminder_prompt, occurrenceAt: item.occurrence_at })
      }
    }
  } catch {
    return null
  }
  return entries.length > 0 ? entries : null
}

function reminderTextOf(entries) {
  if (entries.length === 1) {
    const [entry] = entries
    return [
      '[SCHEDULE REMINDER]',
      SCHEDULE_REMINDER_HEAD,
      `schedule_id_json: ${JSON.stringify(entry.id)}`,
      ...(entry.occurrenceAt === undefined ? [] : [`occurrence_at: ${entry.occurrenceAt}`]),
      `reminder_prompt_json: ${JSON.stringify(entry.prompt)}`,
    ].join('\n')
  }
  return [
    '[SCHEDULE REMINDER BATCH]',
    SCHEDULE_REMINDER_HEAD,
    `reminders_json: ${JSON.stringify(entries.map(entry => ({
      schedule_id: entry.id,
      ...(entry.occurrenceAt === undefined ? {} : { occurrence_at: entry.occurrenceAt }),
      reminder_prompt: entry.prompt,
    })))}`,
  ].join('\n')
}

// DSH's own change notice (`change: created|updated|deleted`). A task the user manages
// with a workflow binding needs no model turn when that task changes.
function changeNoticeId(message) {
  if (!scheduleMessageOf(message)) return undefined
  const text = messageText(message)
  if (!/^\[SCHEDULE CHANGE\]$/m.test(text) || !/(?:^|\n)change: (?:created|updated|deleted)$/m.test(text)) return undefined
  return scheduleIdOf(text)
}

// A reminder whose bound workflow did not start: the model reads why and tells the user.
function workflowFailureText({ entry, workflow, problem }) {
  return [
    '[SCHEDULE REMINDER]',
    SCHEDULE_REMINDER_HEAD,
    `schedule_id_json: ${JSON.stringify(entry.id)}`,
    ...(entry.occurrenceAt === undefined ? [] : [`occurrence_at: ${entry.occurrenceAt}`]),
    `workflow_notice_json: ${JSON.stringify({ name: workflow, problem })}`,
    'The scheduled workflow did not start. Tell the user why in one short message; do not start it yourself.',
  ].join('\n')
}

// What a group sees of a due reminder: DSH frames it for one Session's model
// ("[SCHEDULE REMINDER]" with JSON fields); the group gets each prompt as one line.
export function reminderText(text) {
  const prompts = []
  const one = /^reminder_prompt_json: (.*)$/m.exec(text)
  const batch = /^reminders_json: (.*)$/m.exec(text)
  try {
    if (one) prompts.push(JSON.parse(one[1]))
    if (batch) for (const entry of JSON.parse(batch[1])) prompts.push(entry.reminder_prompt)
  } catch {
    // A framing this module cannot read goes to the group as it came.
    return text
  }
  const lines = prompts.filter(prompt => typeof prompt === 'string' && prompt.trim() !== '')
  return lines.length === 0 ? text : lines.map(prompt => `[Scheduled task] ${prompt}`).join('\n')
}

// The create request that gives a stored record its timing again, for a move.
function requestOf(record) {
  const base = { title: record.title, prompt: record.prompt }
  if (record.kind === 'after' || record.kind === 'at') return { ...base, at: record.scheduledAt }
  if (record.kind === 'every') return { ...base, every_seconds: record.everySeconds }
  if (record.kind === 'daily') return { ...base, daily: { time: record.time, time_zone: record.timeZone } }
  if (record.kind === 'weekly') return { ...base, weekly: { time: record.time, time_zone: record.timeZone, weekdays: record.weekdays } }
  if (record.kind === 'cron') return { ...base, cron: { expression: record.expression, time_zone: record.timeZone } }
  return null
}

// DSH 0.2.2 keeps tasks Host-wide, each with a delivery target, and changes them through
// edit(); DSH 0.2.1 keeps them by Session. Both are served.
const hostWide = service => typeof service.edit === 'function'
// The existing Session a task delivers to; a task that opens new Sessions has none.
const sessionOf = entry => entry.target === undefined ? entry.sessionId : entry.target.kind === 'session' ? entry.target.sessionId : undefined
const TIMING_KINDS = { at: 'at', every_seconds: 'every', daily: 'daily', weekly: 'weekly' }
const OWN_TASK_TOOLS = ['schedule_edit', 'schedule_view']
// DSH 0.2.2's list page: 100 by default, at most 500.
const LIST_PAGE = 100
const LIST_READ_LIMIT = 500
const OTHER_TASK_REFUSAL = 'This task belongs to another chat. A Bot reads and changes only the tasks of its own chat.'
const sameOwner = (a, b) => a !== undefined && b !== undefined && a.botId === b.botId && a.roomId === b.roomId
const timingOf = (selector) => {
  const [key] = Object.keys(selector)
  return { kind: TIMING_KINDS[key], [key]: selector[key] }
}

// The settings form's timing as a create request selector.
function selectorOf(when) {
  const zone = typeof when?.timeZone === 'string' && when.timeZone !== '' ? when.timeZone : 'UTC'
  switch (when?.kind) {
    case 'at': {
      const at = new Date(String(when.at ?? ''))
      if (Number.isNaN(at.getTime())) throw invalid('Pick a date and time')
      if (at.getTime() <= Date.now()) throw invalid('Pick a time in the future')
      return { at: at.toISOString() }
    }
    case 'daily':
      if (!TIME.test(String(when.time))) throw invalid('Pick a time of day')
      return { daily: { time: withSeconds(when.time), time_zone: zone } }
    case 'weekly': {
      if (!TIME.test(String(when.time))) throw invalid('Pick a time of day')
      const weekdays = [...new Set((Array.isArray(when.weekdays) ? when.weekdays : []).map(Number))].filter(day => Number.isInteger(day) && day >= 1 && day <= 7).sort()
      if (weekdays.length === 0) throw invalid('Pick at least one day')
      return { weekly: { time: withSeconds(when.time), time_zone: zone, weekdays } }
    }
    case 'every': {
      const minutes = Number(when.minutes)
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 7 * 24 * 60) throw invalid('Repeat every 1 minute to 7 days')
      return { every_seconds: minutes * 60 }
    }
    default:
      throw invalid('Pick when it runs')
  }
}

export function install(rt) {
  const { ctx, state } = rt
  const SCHEDULE_ATTACH_GRACE_MS = rt.config?.scheduleAttachWaitMs ?? 10_000
  let service = null
  let disposed = false
  let scheduleDeadline = typeof ctx.inject === 'function' ? Date.now() + SCHEDULE_ATTACH_GRACE_MS : 0
  let scheduleGraceTimer

  const clearGraceTimer = () => {
    if (scheduleGraceTimer === undefined) return
    clearTimeout(scheduleGraceTimer)
    scheduleGraceTimer = undefined
  }

  // DSH injects its schedule service after the plugin starts; while inside the attach
  // grace window, parts wait before archiving so unmoved reminders are not destroyed.
  const schedulesPending = () => !disposed && typeof ctx.inject === 'function' && service === null && Date.now() < scheduleDeadline

  const armGraceRetry = () => {
    if (scheduleGraceTimer !== undefined || !schedulesPending()) return
    const wait = Math.max(1, scheduleDeadline - Date.now())
    scheduleGraceTimer = setTimeout(() => {
      scheduleGraceTimer = undefined
      if (disposed) return
      void rt.retireParts?.()
      void rt.retireTasks?.()
      void rt.heldBack?.()?.catch?.(error => rt.warn('anbot: handing on input kept in earlier parts failed: %s', error))
    }, wait)
    scheduleGraceTimer.unref?.()
  }

  const attach = (sub) => {
    if (disposed) return
    const own = sub.schedule
    service = own
    clearGraceTimer()
    sub.effect(() => () => {
      if (service === own) {
        service = null
        if (!disposed) scheduleDeadline = Date.now() + SCHEDULE_ATTACH_GRACE_MS
      }
    }, 'anbot: schedule service')
    void rt.retireParts?.()
    void rt.retireTasks?.()
    void rt.heldBack?.()?.catch?.(error => rt.warn('anbot: handing on input kept in earlier parts failed: %s', error))
    // The deny and prune helpers are defined later in this closure; a service that is
    // already present would otherwise call them before they initialize.
    queueMicrotask(() => requestPrune())
  }
  if (typeof ctx.inject === 'function') {
    ctx.effect(() => () => {
      disposed = true
      clearGraceTimer()
    }, 'anbot: schedule attach grace')
    ctx.inject(['schedule'], attach)
  } else if (ctx.get?.('schedule') !== undefined) attach({ schedule: ctx.get('schedule'), effect: (execute, label) => ctx.effect(execute, label) })

  // The Bot (and group chat) a task's Session speaks for, the group chat for a group's
  // own Session, or nothing for a Session outside the team.
  const ownerOf = (sessionId) => {
    const chat = rt.chatOwners.get(sessionId)
    if (chat !== undefined) return { botId: chat }
    const room = rt.roomOf(sessionId)
    if (room !== undefined) return { roomId: room.id }
    return rt.groupOwners.get(sessionId) ?? rt.pastOwners.get(sessionId)
  }
  // The part that now carries the thread a task's Session belongs to: a Bot's chat and an
  // older chat still open beside it each go on in their own thread. A group member's own
  // part has none here.
  const currentSessionOf = (owner, sessionId) => {
    if (owner === undefined || (owner.botId !== undefined && owner.roomId !== undefined)) return undefined
    if (owner.botId !== undefined) {
      const bot = rt.botOf(owner.botId)
      if (bot === undefined) return undefined
      // A background task's Session holds no schedules: the hand-off moves them to the
      // foreground chat, and a task may not make one. One found there was left by a move
      // that failed, so it goes back to the foreground chat.
      if (threadOfPart(bot, sessionId)?.thread === 'task') return rt.chatOf(owner.botId)
      return threadCurrentOfPart(bot, sessionId)
    }
    const room = rt.roomOf(owner.roomId)
    return room === undefined ? undefined : rt.sessionOfRoom(room)
  }
  const known = owner => owner !== undefined && (owner.botId === undefined ? rt.roomOf(owner.roomId) !== undefined : rt.botOf(owner.botId) !== undefined)

  // The Sessions a task involves: the ones that created or edited it, and the one it
  // delivers to. DSH keeps them in `involvedSessionIds`.
  const involvedOf = entry => (Array.isArray(entry.involvedSessionIds) ? entry.involvedSessionIds : [])
  // The team's Session a task belongs to, and the Bot or group chat speaking for it:
  // the Session it delivers to, or else the first of the Sessions that created or
  // edited it. A task that opens its own Session still belongs to the Bot that asked
  // for it, so the team keeps seeing it.
  const ownerEntryOf = (entry) => {
    const target = sessionOf(entry)
    if (target !== undefined) {
      const owner = ownerOf(target)
      if (owner !== undefined) return { sessionId: target, owner }
    }
    for (const sessionId of involvedOf(entry)) {
      const owner = ownerOf(sessionId)
      if (owner !== undefined) return { sessionId, owner }
    }
    return undefined
  }

  // A workflow binding on one scheduled task, keyed by the DSH task id. Only the
  // settings form writes one; a task a Bot makes with DSH's own tools has none.
  const bindings = () => {
    if (state.scheduleWorkflows === null || typeof state.scheduleWorkflows !== 'object' || Array.isArray(state.scheduleWorkflows)) {
      state.scheduleWorkflows = {}
    }
    return state.scheduleWorkflows
  }
  const bindingOf = (id) => {
    if (typeof id !== 'string' || !Object.hasOwn(bindings(), id)) return undefined
    const record = state.scheduleWorkflows[id]
    if (record === null || typeof record !== 'object' || typeof record.botId !== 'string' || typeof record.workflow?.name !== 'string') return undefined
    return record
  }
  const bindingView = (binding) => ({
    name: binding.workflow.name,
    ...(binding.workflow.args === undefined ? {} : { args: binding.workflow.args }),
  })
  const dropBinding = (id) => {
    if (typeof id !== 'string' || !Object.hasOwn(bindings(), id)) return false
    delete state.scheduleWorkflows[id]
    return true
  }

  // A task the DSH service no longer keeps, or one that has ended, takes its binding
  // with it. A delivery that ends a one-time task commits first, so the binding is
  // removed on the same change the delivery publishes.
  let pruning = Promise.resolve()
  async function pruneBindings() {
    if (service === null || disposed) return
    const live = new Set()
    for (const entry of await service.catalog()) {
      if (entry.status !== 'ended') live.add(entry.id)
    }
    let changed = false
    for (const id of Object.keys(state.scheduleWorkflows ?? {})) {
      if (live.has(id)) continue
      delete state.scheduleWorkflows[id]
      changed = true
    }
    if (changed) await rt.save()
  }
  const requestPrune = () => {
    pruning = pruning.then(pruneBindings, pruneBindings)
      .catch(error => rt.warn('anbot: scheduled workflow bindings were not pruned: %s', error))
  }

  // The turn a reminder opened and each Session's current turn. The tool guard reads
  // both to tell whether a model call belongs to the reminder's turn; which step of its
  // turn a claim lands at is DSH's own count (`step` of agent/pre-step).
  const scheduledTurns = new Map()
  const currentTurns = new Map()
  ctx.on('session/event', (session, event) => {
    const sessionId = session?.id
    if (sessionId === undefined || event === null || typeof event !== 'object') return
    const turn = event.data?.turn
    if (event.type === 'turn/start') {
      currentTurns.set(sessionId, turn)
      return
    }
    if (event.type !== 'turn/end') return
    if (currentTurns.get(sessionId) === turn) currentTurns.delete(sessionId)
    if (scheduledTurns.get(sessionId) === turn) scheduledTurns.delete(sessionId)
  })
  // A Session whose turn is not known here (the plugin loaded while the turn ran) is
  // never treated as a reminder's turn: the guard denies only what it can place.
  const inScheduledTurn = sessionId => scheduledTurns.has(sessionId) && scheduledTurns.get(sessionId) === currentTurns.get(sessionId)

  // The model may not start a workflow from a turn a scheduled reminder opened. The
  // host's own start puts its approved call id in first, so it still goes through.
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (!SCHEDULED_WORKFLOW_TOOLS.includes(exec.name)) return next()
    const sessionId = exec.agent?.id ?? exec.agent?.session?.id
    if (sessionId === undefined || !inScheduledTurn(sessionId)) return next()
    if (rt.workflowStartIsApproved?.(sessionId, exec.callId) === true) return next()
    return { kind: 'deny', reason: SCHEDULED_WORKFLOW_REFUSAL }
  })

  // A note the host writes into the Bot's chat as the schedule's own message.
  const note = (agent, text) => {
    try {
      agent.session?.append?.('user/message', createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'schedule' },
      }), { surfaceOp: 'append' })
    } catch (error) {
      rt.warn('anbot: a scheduled workflow note was not recorded: %s', error)
    }
  }
  const noteChanged = (agent, name) => note(agent, `[Scheduled workflow note] The workflow "${name}" changed since this scheduled task was saved; this run uses its new content.`)
  // The same note does not pile up at every firing of an archived Bot's task: the
  // Session's last message says whether it is already there.
  const saidLast = (agent, text) => {
    try {
      const content = agent.session?.deriveMessages?.().at(-1)?.content
      return Array.isArray(content) && content.length === 1 && content[0]?.text === text
    } catch { return false }
  }
  const noteArchived = (agent, { name, bot }) => {
    const text = `[Scheduled workflow note] The workflow "${name}" did not start: ${bot} is archived, so it takes no new work. Restore it on its card to let this task run again.`
    if (!saidLast(agent, text)) note(agent, text)
  }
  // A due reminder is DSH's user-role message with source `schedule`, claimed for the
  // turn before this waterfall; DSH's own count says which step of the turn claims it.
  // A bound reminder starts its workflow here, without a model step. An unbound reminder,
  // one whose workflow cannot start, and a batch's remaining entries stay for the model.
  ctx.on('agent/pre-step', async ({ agent, messages, turn, step, signal }, next) => {
    const decision = await next()
    if (decision?.kind !== 'enter' || signal?.aborted || !Array.isArray(decision?.messages)) return decision
    const claimed = Array.isArray(messages) ? messages : []
    if (!claimed.some(scheduleMessageOf)) return decision
    // A turn a reminder opened is marked at its first step, and only when the batch holds a
    // reminder. A change notice is not one: claimed with the user's own message, it leaves the
    // turn the user's. A claim at a later step is a notice injected into a turn that was
    // already running, which stays the user's own too.
    if (!(step > 1) && claimed.some(message => remindersOf(message) !== null)) scheduledTurns.set(agent.id, turn)
    await rt.load().catch(() => {})
    let leftovers = false
    const kept = []
    for (const message of decision.messages) {
      if (!scheduleMessageOf(message)) {
        kept.push(message)
        continue
      }
      // A notice about a task the user bound is Settings bookkeeping, not a turn.
      const changedId = changeNoticeId(message)
      if (changedId !== undefined && bindingOf(changedId) !== undefined) continue
      const entries = remindersOf(message)
      if (entries === null) {
        leftovers = true
        kept.push(message)
        continue
      }
      const remaining = []
      const failures = []
      for (const entry of entries) {
        const binding = bindingOf(entry.id)
        if (binding === undefined) {
          remaining.push(entry)
          continue
        }
        if (typeof rt.workflowScheduleStart !== 'function') {
          failures.push({ entry, workflow: binding.workflow.name, problem: 'Workflows are unavailable here.' })
          continue
        }
        const outcome = await rt.workflowScheduleStart({
          botId: binding.botId, sessionId: agent.id, agent, binding,
          beforeStart: name => noteChanged(agent, name),
        })
        if (outcome?.started === undefined) {
          // The host writes this reason into the chat itself, and the reminder is
          // spent: an archived Bot is not woken to repeat it at every tick.
          if (outcome?.archived === true) {
            noteArchived(agent, { name: binding.workflow.name, bot: outcome.bot })
            continue
          }
          failures.push({ entry, workflow: binding.workflow.name, problem: outcome?.problem ?? 'The workflow could not start.' })
        }
      }
      if (remaining.length === 0 && failures.length === 0) continue
      leftovers = true
      kept.push({
        ...message,
        content: [{
          type: 'text',
          text: [
            remaining.length > 0 ? reminderTextOf(remaining) : '',
            failures.length > 0 ? failures.map(workflowFailureText).join('\n\n') : '',
          ].filter(Boolean).join('\n\n'),
        }],
      })
    }
    if (leftovers) return { ...decision, messages: kept }
    // Every claimed message was spent here, so no model call is needed. At the first step
    // of the turn the reminder opened, the step is rejected: DSH records a blocked turn,
    // which its own turn-end handlers read as nothing to settle. At a later step of a turn
    // the user was already in, a reject would mark the user's turn blocked, so the step is
    // only emptied. DSH ends the turn when its last step had already ended it; a turn still
    // open (tool results on their way) runs one more step on what comes in then.
    if (claimed.every(scheduleMessageOf)) {
      return step > 1 ? { ...decision, messages: [] } : { kind: 'reject' }
    }
    return { ...decision, messages: kept }
  })

  // A Host-wide task belonging to this team, or nothing. The task belongs to the
  // same Bot or group chat as the Session named, whether it delivers there or only
  // involves it.
  const teamTask = async (id, sessionId) => {
    const owner = ownerOf(sessionId)
    if (owner === undefined) return undefined
    const entry = (await service.catalog()).find(task => task.id === id)
    if (entry === undefined) return undefined
    const owned = ownerEntryOf(entry)
    return owned === undefined || !sameOwner(owned.owner, owner) ? undefined : entry
  }

  async function schedulesView() {
    if (service === null) return { available: false, tasks: [] }
    const now = Date.now()
    const tasks = []
    for (const entry of await service.catalog()) {
      const owned = ownerEntryOf(entry)
      if (owned === undefined || !known(owned.owner)) continue
      const { sessionId, owner } = owned
      // The state DSH derives for its own view: a task past its next firing reads
      // overdue; a paused one stays paused; any other is finished. catalog() carries
      // the status but not this state, so it is derived the same way here.
      const state = entry.status === 'active' ? (now >= Date.parse(entry.scheduledAt) ? 'overdue' : 'scheduled')
        : entry.status === 'paused' ? 'paused' : 'finished'
      const binding = bindingOf(entry.id)
      tasks.push({
        ...entry, sessionId, ...owner, state,
        ...(binding === undefined ? {} : { workflow: bindingView(binding) }),
      })
    }
    // DSH 0.2.1 keeps tasks by Session and has no pause.
    return { available: true, canPause: hostWide(service), tasks }
  }

  const endpoints = {
    schedules: () => schedulesView(),
    async 'schedule-create'(body) {
      if (service === null) throw invalid('Automation tasks are off in DSH')
      const bot = rt.botOf(body.target)
      const room = rt.roomOf(body.target)
      if (bot === undefined && room === undefined) throw invalid('No such Bot or group chat')
      const title = String(body.title ?? '').trim()
      const prompt = String(body.prompt ?? '').trim()
      if (title === '') throw invalid('Give the task a name')
      if (title.length > MAX_TITLE) throw invalid(`Keep the name under ${MAX_TITLE} characters`)
      if (prompt === '') throw invalid('Say what the Bot should do')
      const sessionId = bot ? rt.chatOf(bot.id) : rt.sessionOfRoom(room)
      const selector = selectorOf(body.when)
      // A workflow can only be bound here, by the settings form, and only for a Bot's
      // own chat; the task's prompt is what the Bot reads if the workflow cannot start.
      let binding
      if (body.workflow !== undefined && body.workflow !== null) {
        if (room !== undefined) throw invalid(WORKFLOW_IN_ROOM)
        if (typeof rt.workflowScheduleBinding !== 'function') throw invalid('Workflows are unavailable here')
        binding = rt.workflowScheduleBinding(bot.id, body.workflow)
      }
      const created = hostWide(service)
        ? await service.create({ title, prompt, timing: timingOf(selector), target: { kind: 'session', sessionId } })
        : await service.create(sessionId, { title, prompt, ...selector })
      const taskId = typeof created?.id === 'string' ? created.id : undefined
      if (binding !== undefined) {
        if (taskId === undefined) throw invalid('The scheduled task could not be read back')
        bindings()[taskId] = { ...binding, botId: bot.id, savedAt: Date.now() }
        try {
          await rt.save()
        } catch (error) {
          delete state.scheduleWorkflows[taskId]
          try {
            if (hostWide(service)) await service.edit({ id: taskId, action: 'delete' })
            else await service.delete({ sessionId, id: taskId })
          } catch {
            // The task is left without a binding; the next prune removes nothing.
          }
          throw error
        }
      }
      return schedulesView()
    },
    async 'schedule-delete'(body) {
      if (service === null) throw invalid('Automation tasks are off in DSH')
      if (ownerOf(body.sessionId) === undefined) throw invalid('No such task')
      if (hostWide(service)) {
        // Ids are Host-wide here, so the task must still deliver to the team Session named.
        if (await teamTask(body.id, body.sessionId) === undefined) throw invalid('No such task')
        await service.edit({ id: body.id, action: 'delete' })
      } else {
        await service.delete({ sessionId: body.sessionId, id: body.id })
      }
      if (dropBinding(body.id)) await rt.save().catch(error => rt.warn('anbot: the workflow binding of task %s was not removed: %s', body.id, error))
      return schedulesView()
    },
    // Pause keeps the task and its timing; resume picks the next time it comes round.
    // The edit names the version it read, so a delivery that ended a one-time task or a
    // Bot's own change in between is not overwritten; a conflict reads the task again.
    async 'schedule-pause'(body) {
      if (service === null) throw invalid('Automation tasks are off in DSH')
      if (!hostWide(service)) throw invalid('No such task')
      const active = body.active === true
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const entry = await teamTask(body.id, body.sessionId)
        if (entry === undefined || entry.status === 'ended') throw invalid('No such task')
        if (entry.status === (active ? 'active' : 'paused')) return schedulesView()
        // A one-time task whose time has come is about to be delivered: paused now, it
        // would never run and could never resume.
        if (!active && (entry.kind === 'at' || entry.kind === 'after') && Date.parse(entry.scheduledAt) <= Date.now()) throw invalid('This task is due now and can’t be paused.')
        const patch = { active }
        // A task that delivers to the chat being resumed follows that chat to its
        // current part: DSH refuses to resume onto an archived Session. A task that
        // only involves that chat (it opens its own Session) keeps its destination.
        const delivers = sessionOf(entry) === body.sessionId
        const current = active && delivers ? currentSessionOf(ownerOf(body.sessionId), body.sessionId) : undefined
        if (current !== undefined && current !== body.sessionId) patch.target = { kind: 'session', sessionId: current }
        let result
        try {
          result = await service.edit({ id: body.id, action: 'update', patch, expectedUpdatedAt: entry.updatedAt ?? null })
        } catch (error) {
          // A one-time task whose time has passed has nothing left to resume to.
          if (error?.code === 'not_future' || error?.details?.code === 'not_future' || /no future occurrence/i.test(error?.message ?? '')) throw invalid('Pick a time in the future')
          if (/is archived/i.test(error?.message ?? '')) throw invalid('This task’s chat has ended. Delete the task and make it again.')
          throw error
        }
        if (result?.code === 'schedule_conflict') continue
        if (result?.code === 'schedule_not_found') throw invalid('No such task')
        return schedulesView()
      }
      throw invalid('The task just changed. Try again.')
    },
  }

  let scheduleMoves = Promise.resolve()
  const movesFrom = fromId => (state.legacyScheduleMoves ?? []).filter(move => move.fromId === fromId)
  const saveMoves = moves => {
    if (moves.length === 0) delete state.legacyScheduleMoves
    else state.legacyScheduleMoves = moves
    return rt.save({ required: true })
  }
  const forgetMoves = moves => saveMoves((state.legacyScheduleMoves ?? []).filter(move => !moves.includes(move)))

  async function moveLegacySchedules(schedule, fromId, toId, canStopActivity) {
    const records = await schedule.list({ sessionId: fromId })
    const active = new Set(records.map(record => record.id))
    const stale = movesFrom(fromId).filter(move => !active.has(move.id))
    if (stale.length > 0) await forgetMoves(stale)
    const toStop = []
    for (const record of records) {
      let move = movesFrom(fromId).find(move => move.id === record.id && typeof move.copyId === 'string')
      if (move === undefined) {
        const request = requestOf(record)
        if (request === null || (request.at !== undefined && Date.parse(request.at) <= Date.now())) continue
        const copy = await schedule.create(toId, request)
        move = { fromId, id: record.id, copyId: copy.id }
        const other = (state.legacyScheduleMoves ?? []).filter(item => item.fromId !== fromId || item.id !== record.id)
        await saveMoves([...other, move])
      } else {
        // The earlier destination may already have moved or forwarded its reminders.
        // Keep the exact copy and ensure its receipt made it to disk before deleting.
        await rt.save({ required: true })
      }
      try {
        await schedule.delete({ sessionId: fromId, id: record.id })
      } catch (error) {
        if (!canStopActivity) throw error
        toStop.push(move)
        rt.warn('anbot: earlier copy of task %s not removed: %s', record.title, error?.message ?? error)
        continue
      }
      await forgetMoves([move])
    }
    if (toStop.length > 0) return () => forgetMoves(toStop)
  }

  async function moveSchedules(fromId, toId, { stopActivity = false } = {}) {
    if (fromId === toId) return
    if (service === null) {
      if (schedulesPending()) {
        armGraceRetry()
        throw Object.assign(new Error('schedule service is still attaching'), { code: 'schedule/pending' })
      }
      return
    }
    const schedule = service
    // A switch must see any reminders moved into its earlier part before it archives it.
    const move = scheduleMoves.then(async () => {
      if (!hostWide(schedule)) return moveLegacySchedules(schedule, fromId, toId, stopActivity)
      // Moving in place keeps the next firing and carries paused tasks forward too.
      for (const entry of await schedule.catalog()) {
        if (entry.status === 'ended' || sessionOf(entry) !== fromId) continue
        await schedule.edit({ id: entry.id, action: 'update', patch: { target: { kind: 'session', sessionId: toId } } })
      }
    })
    scheduleMoves = move.catch(() => {})
    return move
  }

  // DSH 0.2.2's task ids are Host-wide, so a Bot's schedule tools reach only the tasks
  // that deliver to its own chat, or to the same group place, in any of its parts.
  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await next()
    if (decision.kind !== 'allow' || !OWN_TASK_TOOLS.includes(exec.name) || service === null || !hostWide(service)) return decision
    await rt.load()
    const caller = exec.agent?.id
    if (!rt.isBotSession(caller)) return decision
    const entry = (await service.catalog()).find(task => task.id === exec.arguments?.id)
    // An unknown id gets DSH's own not-found result.
    if (entry === undefined) return decision
    if (exec.name === 'schedule_edit' && bindingOf(entry.id) !== undefined) return { kind: 'deny', reason: BOUND_TASK_REFUSAL }
    const owned = ownerEntryOf(entry)
    if (owned !== undefined && sameOwner(ownerOf(caller), owned.owner)) return decision
    return { kind: 'deny', reason: OTHER_TASK_REFUSAL }
  })
  // schedule_list pages over every Host task and cannot filter by Session, and only the
  // tool formats its items. So the tool is asked for the Host range that holds the
  // caller's page (catalog() keeps list()'s order), and the other chats' tasks in that
  // range are dropped. A page whose tasks span more than one Host page comes back
  // short; total still counts all of the caller's tasks, so the next offset goes on.
  ctx.on('tools/execute', async function listOwnSchedules(exec, next) {
    if (exec.name !== 'schedule_list' || service === null || !hostWide(service)) return next()
    await rt.load()
    const own = rt.isBotSession(exec.agent?.id) ? ownerOf(exec.agent.id) : undefined
    if (own === undefined) return next()
    const asked = exec.arguments ?? {}
    const limit = asked.limit ?? LIST_PAGE
    const offset = asked.offset ?? 0
    const mine = entry => {
      const owned = ownerEntryOf(entry)
      return owned !== undefined && sameOwner(own, owned.owner)
    }
    // An invalid page gets DSH's own input error; a page it accepts anyway is still narrowed.
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > LIST_READ_LIMIT || !Number.isSafeInteger(offset) || offset < 0) {
      const result = await next()
      if (result.isError || !Array.isArray(result.value?.items)) return result
      const items = result.value.items.filter(mine)
      const total = (await service.catalog()).filter(entry => mine(entry) && (asked.active === undefined || (entry.status === 'active') === asked.active)).length
      return { ...result, value: { ...result.value, items, shown: items.length, total } }
    }
    const pool = (await service.catalog()).filter(entry => asked.active === undefined || (entry.status === 'active') === asked.active)
    const positions = pool.flatMap((entry, at) => (mine(entry) ? [at] : []))
    const page = positions.slice(offset, offset + limit)
    const from = page[0] ?? pool.length
    exec.arguments = { ...asked, offset: from, limit: page.length === 0 ? 1 : Math.min(LIST_READ_LIMIT, page.at(-1) - from + 1) }
    let result
    try {
      result = await next()
    } finally {
      exec.arguments = asked
    }
    if (result.isError || !Array.isArray(result.value?.items)) return result
    const items = result.value.items.filter(mine).slice(0, limit)
    return { ...result, value: { ...result.value, items, shown: items.length, total: positions.length, limit, offset } }
  })

  // The service publishes every durable task change (a delivery that ended a one-time
  // task, an edit, a delete); the binding follows it.
  ctx.on('schedule/changed', () => requestPrune())

  Object.assign(rt, { scheduleEndpoint: (endpoint, body) => endpoints[endpoint](body ?? {}), moveSchedules, schedulesPending })
}
