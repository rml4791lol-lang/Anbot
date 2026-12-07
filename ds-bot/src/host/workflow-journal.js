// The Workflow engine's journal and resume, on the host side (#68). ds-bot/workflow-engine
// writes each run's journal itself, into the directory handed to it here. This module says
// whether a run may be resumed, registers the resume for the Session whose next start carries
// it, keeps on the index row what a run says about resuming (which run it continues, which
// subagents it took from it), and offers the resume to the user and to the Bot.
import { defineTool } from '@deepseek-ai/dsh-tools'
import { readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { isRunId, readJournal, reusePlan, sha256 } from '../workflow-engine/journal.js'
import { WORKFLOW_RESUME_TOOL } from './workflow-runs.js'

export { WORKFLOW_RESUME_TOOL }
// A journal whose run left the index (the index keeps 200 runs) stays this long longer.
export const JOURNAL_KEPT_DAYS = 14
// A registration no start comes to take releases its Session by itself.
export const RESUME_REGISTER_MS = 60_000
const IN_GROUP = 'Start workflows in your own chat, not in a group chat.'
const NESTED = 'A subagent cannot start a workflow.'
const HELD = 'A resumed workflow is starting in this chat. Try again in a moment.'
const LOCAL_AGENT = 'This Bot runs on a local agent, which has no workflow tool.'
const STALE = 'This workflow run is no longer kept'
// Why a run cannot be resumed, in the words the interface and the Bot get.
export const RESUME_REFUSALS = Object.freeze({
  'engine-off': 'This team\'s workflow engine does not record runs, so they cannot be resumed. Ask the user to turn the journal and the resume on in the engine settings.',
  running: 'This workflow run is still going.',
  resumed: 'This workflow run was already resumed.',
  'local-agent': LOCAL_AGENT,
  limit: 'The journal of this workflow run grew past its size limit, so the run cannot be resumed.',
  corrupt: 'The journal of this workflow run does not verify, so the run cannot be resumed from where it stopped.',
  missing: 'This workflow run left no journal, so it cannot be resumed.',
  completed: 'This workflow run ran to its end; run it again instead.',
  'script-missing': 'The script of this workflow run is no longer available, so it cannot be resumed.',
  'script-changed': 'The script changed since this workflow ran, so that run cannot be resumed from it. Start it as a new run instead.',
})
const KEPT = ['resumedFrom', 'resumedStep', 'resumedBy', 'resumedTo']
const output = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] }
const text = value => (typeof value === 'string' && value.trim() !== '' ? value : undefined)
const refuse = (message, code = 'bot/invalid') => Object.assign(new Error(message), { code })

export function install(rt) {
  const { ctx } = rt
  const directory = () => (typeof rt.home === 'string' && rt.home !== '' ? join(rt.home, 'workflow-journal') : undefined)
  const ttl = Number.isFinite(rt.workflowResumeTtlMs) ? rt.workflowResumeTtlMs : RESUME_REGISTER_MS
  // The resume on its way, by the Session whose next start carries it.
  const registrations = new Map()
  // What the engine reported of a run before the index had a row for it.
  const notes = new Map()

  const capable = name => rt.workflowEngineView?.().engine?.capabilities?.[name] === true
  const recording = () => capable('journal') && capable('resume')

  const register = (sessionId, body) => {
    const fromRunId = text(body?.fromRunId)
    if (typeof sessionId !== 'string' || sessionId === '' || !isRunId(fromRunId)) throw refuse('Name the run to resume, by its id.')
    const held = registrations.get(sessionId)
    if (held !== undefined && held.until > Date.now()) throw refuse(HELD, 'bot/busy')
    registrations.set(sessionId, {
      until: Date.now() + ttl,
      body: { fromRunId, mode: body.mode === 'rerun' ? 'rerun' : 'resume', by: body.by === 'model' ? 'model' : 'user' },
    })
  }
  const release = (sessionId, fromRunId) => {
    if (registrations.get(sessionId)?.body.fromRunId === fromRunId) registrations.delete(sessionId)
  }
  const pending = (sessionId) => {
    const held = registrations.get(sessionId)
    if (held === undefined) return false
    if (held.until <= Date.now()) {
      registrations.delete(sessionId)
      return false
    }
    return true
  }
  const takeResume = (sessionId) => {
    if (!pending(sessionId)) return undefined
    const { body } = registrations.get(sessionId)
    registrations.delete(sessionId)
    return body
  }
  if (typeof ctx.provide === 'function') ctx.provide('dsBotWorkflowJournal', { get dir() { return directory() }, takeResume })

  // Whether a run may be resumed, and at which subagent it would pick up. The reasons a
  // user should hear about (a journal past its limit, one that does not verify) come before
  // the ones that need no words (the run ended, or was never recorded).
  const resumableOf = (entry, script) => {
    if (!recording()) return { ok: false, reason: 'engine-off' }
    if (entry.status === 'running') return { ok: false, reason: 'running' }
    if (text(entry.resumedTo) !== undefined) return { ok: false, reason: 'resumed' }
    const bot = rt.botOf(entry.botId)
    if (rt.isLocalAgentSession?.(entry.sessionId) === true || rt.localAgentOf?.(bot) !== undefined) return { ok: false, reason: 'local-agent' }
    const read = readJournal(directory(), entry.id)
    if (read.exists && !read.ok) return { ok: false, reason: read.reason }
    if (!read.exists) return { ok: false, reason: entry.status === 'completed' ? 'completed' : 'missing' }
    if (entry.status === 'completed') return { ok: false, reason: 'completed' }
    if (typeof script !== 'string' || script.trim() === '') return { ok: false, reason: 'script-missing' }
    const plan = reusePlan(read, { fromRunId: entry.id, mode: 'resume', scriptHash: sha256(script) })
    if (!plan.ok) return { ok: false, reason: plan.problem.code === 'RESUME_MISMATCH' ? 'script-changed' : 'corrupt' }
    return { ok: true, step: plan.step, reused: plan.step - 1, ...(plan.stopped === undefined ? {} : { stopped: plan.stopped }) }
  }

  // The run to resume as the host sees it, and whether it may be.
  async function resumable(runId) {
    const run = await rt.workflowRunView(runId)
    if (run === null) throw refuse(STALE, 'bot/stale')
    // The view keeps a run the index dropped in memory; the entry lookup follows it there.
    const entry = rt.workflowRunEntry(run.id)
    if (entry === undefined) throw refuse(STALE, 'bot/stale')
    return { run, entry, why: resumableOf(entry, rt.workflowRunRecord(run.id)?.script) }
  }

  // What the engine said of a run, put on its row once the index has one. The resume event
  // comes before DSH writes the run's start, so it usually waits here for the row.
  const apply = (runId) => {
    const entry = rt.workflowRunEntry(runId)
    const note = notes.get(runId)
    if (entry === undefined || note === undefined) return
    const fields = {}
    for (const key of KEPT) if (note[key] !== undefined) fields[key] = note[key]
    if (note.reused?.size > 0) {
      fields.reusedSeqs = [...note.reused].sort((a, b) => a - b)
      // The live half of the run marks those members as reused as they start.
      const record = rt.workflowRunRecord(runId)
      if (record !== undefined) {
        record.reused ??= new Set()
        for (const seq of note.reused) record.reused.add(seq)
      }
    }
    // The run that was continued keeps its record, and says where it went.
    const source = note.resumedFrom === undefined ? undefined : rt.workflowRunEntry(note.resumedFrom)
    if (source !== undefined) source.resumedTo = runId
    if (Object.keys(fields).length === 0) return
    Object.assign(entry, fields)
    rt.workflowRunPersist()
  }
  const noteOf = (runId) => {
    let note = notes.get(runId)
    if (note === undefined) notes.set(runId, note = {})
    return note
  }
  ctx.on?.('anbot-workflow/resume', (info, payload) => {
    if (typeof info?.id !== 'string' || typeof payload?.resumedFrom !== 'string') return
    Object.assign(noteOf(info.id), {
      resumedFrom: payload.resumedFrom,
      resumedStep: Number.isSafeInteger(payload.step) ? payload.step : 1,
      resumedBy: payload.by === 'model' ? 'model' : 'user',
    })
    apply(info.id)
  })
  ctx.on?.('anbot-workflow/reuse', (info, payload) => {
    if (typeof info?.id !== 'string' || !Number.isSafeInteger(payload?.seq)) return
    const note = noteOf(info.id)
    note.reused ??= new Set()
    note.reused.add(payload.seq)
    const record = rt.workflowRunRecord(info.id)
    if (record !== undefined) (record.reused ??= new Set()).add(payload.seq)
    apply(info.id)
  })
  // DSH's record of the run's start is what gives the run its row (workflow-runs.js).
  ctx.on?.('session/event', (_session, event) => {
    if (event?.type === 'tool-workflow/run-start') apply(text(event.data?.runId))
  })

  // What a run's views say about resuming. Only the full view reads the journal.
  const extras = (entry, record, full) => {
    // Whatever the engine said and the row was not there to take yet lands now.
    apply(entry.id)
    const out = {}
    for (const key of KEPT) if (entry[key] !== undefined) out[key] = entry[key]
    if (entry.reusedSeqs?.length > 0) out.reusedSeqs = entry.reusedSeqs
    if (full && entry.status !== 'running') out.resumable = resumableOf(entry, record?.script)
    return out
  }

  // Resume as the user asks for it from the interface: without a confirmation, by the Bot
  // that ran it, in that Bot's own chat, with the script and the input the run had. The
  // recorded input is used, never one a caller sends to change it.
  async function resume({ runId, by = 'user' } = {}) {
    const { run, why } = await resumable(runId)
    if (!why.ok) throw refuse(RESUME_REFUSALS[why.reason])
    return rt.workflowRunStartFrom(run.id, { intent: { by, resume: { fromRunId: run.id, mode: 'resume', by } } })
  }

  const resumeTool = defineTool({
    name: WORKFLOW_RESUME_TOOL,
    description: 'Resume one of your own workflow runs from where it stopped. Subagents that finished are not run again. The user confirms every resume.',
    parameters: { runId: { type: 'string', required: true, description: 'The id of the run to resume' } },
    output,
    async execute(args, exec) {
      const sessionId = exec.agent?.session?.id ?? exec.agent?.id
      const botId = rt.workflowOwnerOf?.(sessionId)
      const bot = botId === undefined ? undefined : rt.botOf(botId)
      if (bot === undefined) return 'Only Bots on the team resume workflows.'
      if (rt.isLocalAgentSession?.(sessionId) === true || rt.localAgentOf?.(bot) !== undefined) return LOCAL_AGENT
      const runId = text(args?.runId)
      const entry = runId === undefined ? undefined : rt.workflowRunEntry(runId)
      if (runId === undefined || entry === undefined) return `${STALE}. Name the run to resume, by its id.`
      if (entry.botId !== botId) return 'Only the Bot that ran a workflow can resume it.'
      try {
        const started = await resume({ runId, by: 'model' })
        return `Resumed the workflow "${started.name}" from step ${started.resumedStep}; run ${started.id}. Subagents that finished are not run again. Its result comes back to this chat when it finishes.`
      } catch (error) {
        return error?.message ?? 'The workflow could not be resumed.'
      }
    },
  })

  // A model's resume waits for the user, like a model's start. It is offered only for a run
  // of the calling Bot that can be resumed; the card gets the run and where it picks up.
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.name !== WORKFLOW_RESUME_TOOL) return next()
    const sessionId = exec.agent?.session?.id ?? exec.agent?.id
    if (await rt.workflowUnderBot?.(exec.agent) === true) return { kind: 'deny', reason: NESTED }
    if (rt.workflowOwned?.(sessionId) !== true) return next()
    const decision = await next()
    if (decision !== undefined && decision?.kind !== 'allow') return decision
    if (rt.workflowStartable?.(sessionId) !== true) return { kind: 'deny', reason: IN_GROUP }
    const botId = rt.workflowOwnerOf?.(sessionId)
    if (botId === undefined || rt.botOf(botId) === undefined) return { kind: 'deny', reason: 'Only Bots on the team resume workflows.' }
    const runId = text(exec.arguments?.runId)
    const entry = runId === undefined ? undefined : rt.workflowRunEntry(runId)
    if (entry === undefined) return { kind: 'deny', reason: runId === undefined ? 'Name the run to resume, by its id.' : `${STALE}.` }
    if (entry.botId !== botId) return { kind: 'deny', reason: 'Only the Bot that ran a workflow can resume it.' }
    const { run, why } = await resumable(runId)
    if (!why.ok) return { kind: 'deny', reason: RESUME_REFUSALS[why.reason] }
    if (typeof exec.callId === 'string') {
      rt.workflowRunCallDetail(sessionId, exec.callId, {
        text: run.description ?? run.name,
        workflow: {
          name: run.name,
          ...(run.description === undefined ? {} : { description: run.description }),
          ...(run.args === undefined ? {} : { args: run.args }),
          resumedFrom: run.id,
          step: why.step,
          reused: why.reused,
        },
      })
    }
    return { kind: 'ask', reason: `Resume the workflow "${run.name}" from step ${why.step}` }
  })

  // The tool exists only while the engine records and resumes: a registered schema costs
  // context tokens and invites the model to call it (as read_document does).
  const syncTool = () => {
    const tools = (rt.teamTools ??= [])
    const have = tools.some(tool => tool.name === WORKFLOW_RESUME_TOOL)
    if (recording() && !have) {
      if (typeof rt.addTeamTool === 'function') rt.addTeamTool(resumeTool)
      else tools.push(resumeTool)
    } else if (!recording() && have) {
      if (typeof rt.removeTeamTool === 'function') rt.removeTeamTool(WORKFLOW_RESUME_TOOL)
      else tools.splice(tools.findIndex(tool => tool.name === WORKFLOW_RESUME_TOOL), 1)
    }
  }
  syncTool()
  rt.workflowEngineWatch?.(syncTool)

  // Journals of runs the index no longer keeps go once their retention is over; those of
  // kept runs stay, whatever their age. A host that only reads the team deletes nothing.
  const prune = () => {
    const dir = directory()
    if (dir === undefined || rt.readOnly?.() !== undefined) return
    let names
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    const cutoff = Date.now() - JOURNAL_KEPT_DAYS * 24 * 60 * 60 * 1000
    const kept = new Set((rt.state?.workflow?.runs ?? []).map(entry => entry.id))
    for (const name of names) {
      const runId = name.slice(0, -6)
      if (!name.endsWith('.jsonl') || !isRunId(runId) || kept.has(runId)) continue
      try {
        if (statSync(join(dir, name)).mtimeMs < cutoff) unlinkSync(join(dir, name))
      } catch {
        // A file another process is writing, or already removed, is left alone.
      }
    }
  }
  ctx.effect(() => {
    const timer = setTimeout(() => prune(), 0)
    timer.unref?.()
    return () => clearTimeout(timer)
  }, 'ds-bot: workflow journals')

  Object.assign(rt, {
    workflowJournalRegister: register,
    workflowJournalRelease: release,
    workflowJournalPending: pending,
    workflowRunResume: resume,
    workflowResumeTool: (args, exec) => resumeTool.execute(args, exec),
    workflowRunExtras: extras,
  })
}
