// A lead's own Goal (#112): one Goal on its roster entry (`bot.goal`), written and
// run in its own chat with the same rules as a group Goal (docs/plans/2026-01-01
// group-goal.md): align, start, pass a stage with evidence, rework, complete, stop.
// The engine is goals.js; this tool only supplies the target and the ledger.
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { output } from '../../../host/tools.js'
import {
  completeGoal, draftGoal, goalPlan, passGoal, pauseGoal, resumeGoal, reworkGoal, reviseGoal,
  startGoal, stopGoal, taskGoal,
} from '../../goals/host/goals.js'
import { headOf } from '../../../host/text.js'

const TASK_LABEL = { pending: 'not started', working: 'working', reported: 'reported', done: 'done', 'needs-review': 'needs review' }
const ITEMS = 'takeGoal, split, assign, watch, review, report'
const CHECK_DESCRIPTION = 'Typed check: id, kind command|artifact|diff, label, required, command or path, expect.exitCode|digest'

export function install(rt) {
  const { state } = rt

  const isProfessional = id => rt.botOf(id) !== undefined && !rt.isMain(id)

  function managedBots(leadId) {
    return Object.values(state.bots ?? {}).filter(bot =>
      bot !== undefined && !rt.isMain(bot.id) && Array.isArray(bot.managers) && bot.managers.includes(leadId))
  }

  // The Goal engine reads and writes `room.goal`; this target makes that field the
  // lead's roster entry. Terminal Goals are archived before a new draft or start.
  function ownTarget(bot, managed) {
    const target = {
      name: bot.name,
      members: managed.map(member => member.id),
    }
    Object.defineProperty(target, 'goal', {
      enumerable: true,
      get: () => bot.goal,
      set: (value) => { if (value === undefined) delete bot.goal; else bot.goal = value },
    })
    Object.defineProperty(target, 'pastGoals', {
      enumerable: true,
      get: () => bot.pastGoals,
      set: (value) => { bot.pastGoals = value },
    })
    return target
  }

  function archiveTerminal(bot) {
    const goal = bot.goal
    if (goal === undefined || !['complete', 'stopped', 'needs-review'].includes(goal.status)) return
    bot.pastGoals = [...(bot.pastGoals ?? []), goal].slice(-5)
    delete bot.goal
  }

  // A work order from the lead to a professional Bot is the dispatch a show can
  // observe. Its time comes before the read that counts as watching.
  function dispatchTime(leadId) {
    let earliest
    for (const work of [...Object.values(state.works ?? {}), ...Object.values(state.closedWorks ?? {})]) {
      if (work?.from !== leadId || !isProfessional(work?.to)) continue
      const at = Number.isFinite(work.at) ? work.at : 0
      if (earliest === undefined || at < earliest) earliest = at
    }
    return earliest
  }

  function nameOf(id) {
    return rt.botOf(id)?.name ?? 'a Bot'
  }

  function ledger(bot) {
    const goal = bot.goal
    const managed = managedBots(bot.id)
    const team = managed.length === 0 ? 'You manage no professional Bots yet.' : `Your professional Bots: ${managed.map(member => member.name).join(', ')}.`
    if (goal === undefined) return `You have no Goal now. ${team}\nStart one with lead_goal action "start": objective, acceptance, and at least two stages with tasks for those Bots.`
    if (goal.status === 'complete') return `Goal "${goal.title}" is complete. Summary: ${goal.summary ?? ''}\n${team}`
    if (goal.status === 'stopped') return `Goal "${goal.title}" was stopped${goal.reason ? `: ${goal.reason}` : ''}.\n${team}`
    if (goal.status === 'drafting') return `Goal "${goal.title}" is drafting. Brief: ${goal.brief ?? ''}\nCall "start" with the objective, acceptance and stages when it is clear.\n${team}`
    const lines = [`Goal: ${goal.title}`, `Objective: ${goal.objective}`, `Done when: ${goal.acceptance}`]
    if (facts(goal.constraints).length > 0) lines.push('Rules:', ...goal.constraints.map(rule => `- ${rule}`))
    lines.push('Stages:')
    goal.stages.forEach((stage, index) => {
      const n = index + 1
      if (stage.status === 'passed') {
        lines.push(`[passed] ${n}. ${stage.title}${stage.evidence ? ` — evidence: ${headOf(stage.evidence, 160)}` : ''}`)
        return
      }
      if (index !== goal.current) {
        lines.push(`[next] ${n}. ${stage.title}: ${[...new Set(stage.tasks.map(task => nameOf(task.botId)))].join(', ')}`)
        return
      }
      lines.push(`[current] ${n}. ${stage.title} — done when: ${stage.acceptance}`)
      for (const task of stage.tasks) {
        lines.push(`  - ${nameOf(task.botId)}${task.id ? ` (${task.id})` : ''}: ${task.task} [${TASK_LABEL[task.status] ?? task.status}]${task.note ? ` — ${task.note}` : ''}`)
      }
      if (stage.reworks > 0) lines.push(`  Sent back ${stage.reworks} ${stage.reworks === 1 ? 'time' : 'times'}. Latest feedback: ${stage.feedback ?? ''}`)
    })
    const corrections = (goal.events ?? []).filter(event => event.kind === 'revise' && event.text).slice(-3).map(event => event.text)
    if (corrections.length > 0) lines.push(`Latest corrections: ${corrections.join(' / ')}`)
    if (goal.status === 'paused') lines.push('The Goal is paused. The user resumes it; their corrections go in with revise.')
    lines.push(team)
    return lines.join('\n')
  }

  function recordWatch(leadId, goal) {
    if (goal === undefined || (goal.status !== 'active' && goal.status !== 'paused' && goal.status !== 'needs-review')) return false
    if (dispatchTime(leadId) === undefined) return false
    goal.events = [...(goal.events ?? []), { id: `watch-${randomUUID().replace(/-/g, '').slice(0, 8)}`, kind: 'watch', by: leadId, at: Date.now() }].slice(-50)
    goal.revision += 1
    goal.updatedAt = Date.now()
    return true
  }

  const facts = value => (Array.isArray(value) ? value : [])

  rt.teamTools.push(defineTool({
    name: 'lead_goal',
    description: `Run your own Goal as a lead: one outcome, how it is checked, and stages whose tasks go to the professional Bots you manage. Actions: show; draft; start; revise (reason required); task; pass (evidence required); rework (reason required); complete (evidence and summary required); pause; resume; stop (reason required). Your acceptance facts (${ITEMS}) come from these records.`,
    parameters: {
      action: { type: 'string', required: true, enum: ['show', 'draft', 'start', 'revise', 'task', 'pass', 'rework', 'complete', 'pause', 'resume', 'stop'], description: 'What to do' },
      title: { type: 'string', description: 'Short title, up to 80 characters' },
      brief: { type: 'string', description: 'draft: the outcome in the user\'s words' },
      objective: { type: 'string', description: 'start, revise: the one outcome' },
      acceptance: { type: 'string', description: 'start, revise: how to check the whole Goal is done' },
      constraints: { type: 'array', items: { type: 'string' }, description: 'start, revise: rules to keep; replaces the list' },
      checks: { type: 'array', items: { type: 'object', additionalProperties: true }, description: `start, revise: overall ${CHECK_DESCRIPTION}` },
      stages: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: true,
          properties: {
            title: { type: 'string' },
            acceptance: { type: 'string', description: 'How this stage is checked' },
            checks: { type: 'array', items: { type: 'object', additionalProperties: true }, description: CHECK_DESCRIPTION },
            tasks: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: true,
                properties: {
                  bot: { type: 'string', description: 'Exact name of a professional Bot you manage' },
                  task: { type: 'string' },
                  checks: { type: 'array', items: { type: 'object', additionalProperties: true }, description: CHECK_DESCRIPTION },
                },
              },
            },
          },
        },
        description: 'start: every stage in order, at least two, each with its acceptance and at least one task. revise replaces the current stage and the ones after it.',
      },
      stage: { type: 'integer', description: 'task: stage number, 1 for the first; the current stage when left out' },
      task_id: { type: 'string', description: 'task: optional task id (e.g. t1) when one Bot has several tasks in a stage' },
      bot: { type: 'string', description: 'task: the professional Bot whose task changes; rework: only its task goes back' },
      status: { type: 'string', enum: ['pending', 'working', 'reported', 'done'], description: 'task: the task\'s new status' },
      note: { type: 'string', description: 'task: where the task stands, in a few words' },
      evidence: { type: 'string', description: 'pass, complete: what you checked: output, files, result' },
      reason: { type: 'string', description: 'revise, rework, stop: why' },
      summary: { type: 'string', description: 'complete: what was delivered, for the user' },
    },
    output,
    async execute(args, exec) {
      await rt.load()
      const self = rt.selfOf(exec.agent?.id)
      const bot = rt.botOf(self)
      if (bot === undefined || !rt.isLead(self)) return 'Only a lead uses lead_goal, in its own chat. A professional Bot works on the tasks a lead assigns.'
      if (rt.groupOwners?.has(exec.agent?.id)) return 'lead_goal is for your own chat. Inside a group, use group_goal for that group\'s Goal.'
      if (rt.taskOwners?.has(exec.agent?.id)) return 'lead_goal is for your own chat. Report the result back to your own chat first.'
      const action = String(args.action ?? '')
      const managed = managedBots(self)
      const of = (ref) => {
        const found = rt.findBot(ref)
        return found !== undefined && managed.some(member => member.id === found.id) ? found : undefined
      }
      const names = managed.map(member => member.name)
      const target = ownTarget(bot, managed)
      if (action === 'show') {
        if (bot.goal !== undefined && recordWatch(self, bot.goal)) await rt.save()
        return ledger(bot)
      }
      if (['start', 'revise', 'task'].includes(action) && managed.length === 0) {
        return 'You manage no professional Bots yet, so no Bot can take a task. Ask Anbot to give you one with update_bot managers.'
      }
      if (action === 'draft' || action === 'start') archiveTerminal(bot)
      let result
      let next = ''
      switch (action) {
        case 'draft':
          result = draftGoal(target, { brief: args.brief, title: args.title, by: self })
          next = 'Aligning. Ask the user only what is still open, then call lead_goal start.'
          break
        case 'start':
          result = startGoal(target, args, self, of, names)
          next = 'Started. Assign the tasks of stage 1 with delegate_work, then read the ledger with lead_goal show.'
          break
        case 'revise':
          result = reviseGoal(target, args, self, of, names)
          next = 'Changed. Tell the user what changed and go on with the current stage.'
          break
        case 'task':
          result = taskGoal(target, args, self, of, names)
          break
        case 'pass':
          result = passGoal(target, args, self)
          next = result.goal === undefined ? ''
            : result.goal.stages[result.goal.current] !== undefined
              ? `Stage ${result.goal.current} passed. Stage ${result.goal.current + 1} "${result.goal.stages[result.goal.current].title}" is current: assign its tasks with delegate_work.`
              : 'Every stage passed. Check the overall acceptance, then call lead_goal complete with the evidence and a summary.'
          break
        case 'rework':
          result = reworkGoal(target, args, self, of, names)
          next = 'Sent back. Assign the tasks again with delegate_work and say what is missing.'
          break
        case 'complete':
          result = completeGoal(target, args, self)
          next = 'Complete. Report the outcome to Anbot with delegate_work.'
          break
        case 'pause':
          result = pauseGoal(target, self)
          next = 'Paused. Assign no stage work until the user resumes it.'
          break
        case 'resume':
          result = resumeGoal(target, self)
          next = 'Resumed. Take the next step now.'
          break
        case 'stop':
          result = stopGoal(target, args.reason, self)
          next = 'Stopped.'
          break
        default:
          return `Unknown action ${action}.`
      }
      if (result.error !== undefined) return result.error
      await rt.save()
      // The same two moments as a group Goal: the lead's own Goal that starts, and a stage
      // it came through. The look never holds the tool up.
      if (action === 'start' || action === 'pass') {
        const sessionId = exec.agent?.id
        void rt.advisorNotice?.(action === 'start' ? 'plan' : 'stage', {
          botId: self, sessionId, turn: rt.live?.get(sessionId)?.turn,
          detail: action === 'start' ? goalPlan(result.goal, nameOf)
            : `Stage "${result.goal.stages[Math.max(0, result.goal.current - 1)]?.title ?? 'a stage'}" of Goal "${result.goal.title}" passed with the evidence: ${String(args.evidence ?? '').trim()}`,
        })
      }
      return `${ledger(bot)}${next === '' ? '' : `\n${next}`}`
    },
  }))
}
