import { createElement as h, Fragment, useEffect, useRef, useState } from 'react'
import { call } from '../../../client/api.js'
import { DEFAULT_SHAPES, defaultColor, defaultShape, lookOf } from '../../avatars/client.characters.js'
import { CheckIcon, ChevronDownIcon, ChevronUpIcon, DiffIcon, ExpandIcon, StopIcon, WorkflowIcon } from '../../../client/icons.js'
import { t } from '../../../client/i18n.js'
import { BotMark } from '../../../client/mark.js'
import { useRosterPick } from '../../../client/memo.js'
import { SPRING_SHAPE, spring } from '../../../client/motion.js'
import { contentText, elapsedLabel, toolArgs } from '../../../client/text.js'

// Workflow run: the card a Bot's DSH workflow run leaves in the chat. DSH writes the run
// into the Session log and folds it into a `workflow-run` node (its name, its status, and
// the phases with the subagents that started). The host adds what the log cannot hold
// while the run goes: the phase it is in, tokens, and the files its subagents changed.

// Past this many phases the lanes stop being readable; the card stays a three-line summary.
const MAX_LANES = 16
// A lane shows this many subagents; the rest sit behind one door.
const SHOWN_MEMBERS = 2
// Below this much room in the chat the lanes become a vertical step flow (#55). It is about
// the room the chat gives the card, not the card's own width: a one-phase card is 264 wide.
const NARROW_WIDTH = 480
// Steps shown at once in the narrow flow, around the one that is going. The rest wait behind
// one button. A phone screen fits about this many rows above the footer.
const STEP_WINDOW = 6
// Two rows are kept above the step that is going, so the reader sees where it came from.
const STEPS_BEFORE = 2
// The review card holds two buttons on one line, so its floor is above the run card's.
const REVIEW_FLOOR = 400
const STOP_ARM_MS = 3000
const RUN_MS = 1200
const RETRY_MS = 2500
// A run the host keeps not answering for is given up on until the window is shown again.
const MAX_MISSES = 4
const START_PLUMBING = 'In Anbot a workflow runs in the background'

// 1.2k / 44.9M / 1.2B: a count short enough that the header stays on one line.
export const fmtCount = count => (count >= 1e9 ? `${(count / 1e9).toFixed(1)}B` : count >= 1e6 ? `${(count / 1e6).toFixed(1)}M` : count >= 1e3 ? `${(count / 1e3).toFixed(1)}k` : String(count))
  .replace(/\.0([kMB])$/, '$1')

// A budget is one bar and two numbers: what the run measured and the ceiling in force.
// Without a budget, or before anything was measured, there is no bar and no estimate.
const whole = value => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
export const budgetOf = (run) => {
  const budget = whole(run?.budget) ? run.budget : undefined
  const used = typeof run?.used === 'number' && Number.isFinite(run.used) && run.used >= 0 ? run.used : undefined
  if (budget === undefined || used === undefined) return null
  const limit = whole(run?.limit) ? run.limit : budget
  const pct = Math.min(100, Math.round(used / limit * 100))
  return { limit, used, pct, tone: pct >= 90 ? 'over' : pct >= 80 ? 'warn' : undefined }
}

// A count the user types into a budget field: nothing, a whole number above zero, or a
// refusal. A field left empty asks for one more budget.
export function readBudget(value) {
  const text = String(value ?? '').trim()
  if (text === '') return undefined
  if (!/^\d+$/.test(text)) return null
  const count = Number(text)
  return Number.isSafeInteger(count) && count > 0 ? count : null
}

export function BudgetBar({ run, className }) {
  const budget = budgetOf(run)
  if (budget === null) return null
  return h('div', { className: className === undefined ? 'bt-run-budget' : `bt-run-budget ${className}`, 'data-tone': budget.tone },
    h('div', { className: 'bt-run-budget-bar', 'aria-hidden': true }, h('i', { style: { width: `${budget.pct}%` } })),
    h('div', { className: 'bt-run-budget-line' },
      h('span', null, t('Used {count}', { count: fmtCount(budget.used) })),
      h('span', null, t('Budget {count}', { count: fmtCount(budget.limit) }))))
}

// A definition's scope, in the one set of words the interface uses for it.
const SOURCE_LABEL = { product: 'Product', project: 'Project', global: 'Global' }
export const sourceLabel = source => t(SOURCE_LABEL[source] ?? String(source ?? ''))
// Record stores the whole sha256; the interface shows its first twelve characters.
export const hashPrefix = hash => (typeof hash === 'string' ? hash.slice(0, 12) : '')
// A parameter value as the card and the run detail write it; strings stay plain.
export const argText = (value) => {
  if (typeof value === 'string') return value
  if (value === undefined) return ''
  return JSON.stringify(value)
}

export function runLabel(run) {
  // A run held at its budget is not going anywhere until the user answers.
  if (run?.asking !== undefined && run?.status === 'running') return t('Workflow waiting for you')
  // A run from the live list says how far it is as a number and a count.
  const phase = run?.phase ? run.phase : run?.number !== undefined && run?.count > 0 ? { index: run.number - 1, total: run.count } : undefined
  if (run?.status === 'running') return phase && phase.total > 0 ? t('Workflow running {n}/{total}', { n: phase.index + 1, total: phase.total }) : t('Workflow running')
  if (run?.status === 'completed') return t('Workflow completed')
  if (run?.status === 'failed') return t('Workflow needs a look')
  if (run?.status === 'interrupted') return t('Workflow interrupted')
  if (run?.status === 'cancelled') return t('Workflow stopped')
  return t('Workflow')
}

// Only the dot is colored: the words beside it name the state, so color repeats it. A run
// waiting at its budget wears the one color that means it waits for the user.
export const runTone = (input) => {
  const run = typeof input === 'string' ? { status: input } : input
  if (run?.asking !== undefined && run?.status === 'running') return 'star'
  return run?.status === 'running' || run?.status === 'completed' ? 'green' : run?.status === 'failed' ? 'red' : ''
}

const PHASE_LABEL = { pending: 'Not started', active: 'In progress', done: 'Done', failed: 'Failed', interrupted: 'Interrupted' }
export const phaseLabel = state => t(PHASE_LABEL[state] ?? 'Unknown status')

export function reasonLabel(run) {
  if (run?.reason === 'budget') return t('Stopped at the budget')
  if (run?.reason === 'restarted') return t('Anbot restarted while it ran')
  if (run?.reason === 'part-moved') return t('The conversation moved on to a new part while it ran')
  if (run?.reason === 'stopped' || run?.status === 'cancelled') return t('Stopped by the user')
  return ''
}

// A run that continues an earlier one says from which step; the run it continued says
// where it went. Anbot's own note, not something DSH's log holds (#68).
export function resumeNote(run) {
  if (Number.isSafeInteger(run?.resumedStep) && run.resumedStep > 0) return t('Resumed from step {n}', { n: run.resumedStep })
  if (typeof run?.resumedFrom === 'string' && run.resumedFrom !== '') return t('Resumed from an earlier run')
  if (typeof run?.resumedTo === 'string' && run.resumedTo !== '') return t('Continued as a new run')
  return ''
}

// What a run that goes waits on: a hole in the script, or a question its Bot has to
// answer before a subagent can go on (#69). The card says it in the line that says where
// the run is, so a look tells why it has not moved.
export function waitNote(run) {
  const hole = (run?.holes ?? []).find(entry => entry.state === 'waiting')
  if (hole !== undefined) return t('Waiting at hole “{name}”', { name: hole.name })
  const question = (run?.questions ?? []).find(entry => entry.state === 'waiting')
  if (question !== undefined) {
    return typeof question.label === 'string' && question.label !== ''
      ? t('Waiting for the Bot: question from {label}', { label: question.label })
      : t('Waiting for the Bot: a question')
  }
  return ''
}

// What a subagent's row says after its name: how long it took, that it is going, or why it ended.
export function memberNote(member) {
  // A member a resumed run took from the journal did not run again; it has no duration.
  if (member.reused === true) return t('Reused')
  // Under a second did take time; "0s" would read as no measurement.
  if (member.state === 'completed') return member.ms > 0 && member.ms < 1000 ? t('<1s') : elapsedLabel(member.ms ?? 0)
  if (member.state === 'running') return t('Now')
  return t(member.state === 'failed' ? 'Failed' : member.state === 'cancelled' ? 'Cancelled' : 'Interrupted')
}

// A subagent is not a Bot: it has no roster entry. Its mark comes from its own label, the
// same on every surface, and is never the character of the Bot that started the run.
const looks = new Map()
export function memberLook(label, parent) {
  const key = String(label ?? '').trim() || 'subagent'
  const own = parent ? lookOf(parent).shape : undefined
  const id = `${key}\n${own ?? ''}`
  let look = looks.get(id)
  if (look === undefined) {
    const shape = defaultShape(key)
    look = { shape: shape === own ? DEFAULT_SHAPES[(DEFAULT_SHAPES.indexOf(shape) + 1) % DEFAULT_SHAPES.length] : shape, color: defaultColor(key) }
    looks.set(id, look)
  }
  return look
}

// DSH's own fold of the run, for the moment before the host's view arrives and for a run
// the host has no record of. It has no tokens and no files, and names no phase as current
// beyond the one whose subagents are going.
export function fromNode(data) {
  const status = data?.status ?? 'running'
  const phases = (data?.phases ?? []).map((phase) => {
    const members = (phase.members ?? []).map(member => ({ seq: member.seq, label: member.label, childId: member.childId, state: member.status }))
    const going = members.some(member => member.state === 'running')
    return { title: phase.phase ?? data?.name ?? '', members, going, started: members.length, settled: members.filter(member => member.state !== 'running').length, failed: members.filter(member => member.state === 'failed').length }
  })
  const current = phases.findLastIndex(phase => phase.going)
  phases.forEach((phase, index) => {
    phase.state = phase.failed > 0 ? 'failed'
      : status === 'running' ? (phase.going ? 'active' : 'done')
        : (status === 'interrupted' || status === 'cancelled') && index === phases.length - 1 ? 'interrupted'
          : status === 'failed' && phase.going ? 'failed' : 'done'
  })
  return {
    name: data?.name ?? '', status, phases,
    phase: status === 'running' && phases.length > 0 ? { index: current === -1 ? phases.length - 1 : current, total: phases.length } : null,
    agents: { started: phases.reduce((sum, phase) => sum + phase.started, 0), settled: 0, failed: phases.reduce((sum, phase) => sum + phase.failed, 0) },
    log: [], artifacts: [],
  }
}

// The last view the host gave for a run, so a card that comes back into view shows it at
// once, and whether a run was still going when the window stopped looking.
const views = new Map()
const openness = new Map()

// The slot takes the room the chat gives; one threshold, one shape at a time. A cell that
// first renders nothing (a start still waiting for its approval) calls this again once it
// has a slot.
function useNarrowSlot(ref, shown = true) {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    if (!shown) return undefined
    const box = ref.current
    if (box === null || typeof ResizeObserver !== 'function') return undefined
    const measure = () => setNarrow(box.clientWidth > 0 && box.clientWidth < NARROW_WIDTH)
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    measure()
    return () => observer.disconnect()
  }, [ref, shown])
  return narrow
}

// Reads a run from the host: at once, then again while it goes, and once more whenever
// `version` moves (after a stop, for instance). One request at a time, and none while the
// window is hidden: the chain ends there and the window being shown starts it again. A run
// the host does not answer for is asked for a few times only.
export function useRun(runId, sessionId, { enabled = true, version = 0 } = {}) {
  const [run, setRun] = useState(() => views.get(runId) ?? null)
  useEffect(() => {
    if (!enabled || typeof runId !== 'string') return undefined
    const controller = new AbortController()
    let timer
    let misses = 0
    let inFlight = false
    const load = async () => {
      clearTimeout(timer)
      if (document.hidden || inFlight || controller.signal.aborted) return
      inFlight = true
      let next
      try {
        next = await call('workflow-run', { runId, sessionId }, controller.signal)
      } catch {
        next = undefined
      } finally {
        inFlight = false
      }
      if (controller.signal.aborted) return
      misses = next === undefined || next === null ? misses + 1 : 0
      // A failed read leaves what was shown; a run the host does not have clears it.
      if (next !== undefined) {
        if (next !== null) views.set(runId, next)
        setRun(next)
      }
      // Whether to ask again follows what the host just said, not what was shown before.
      if (document.hidden) return
      if (next?.status === 'running') timer = setTimeout(load, RUN_MS)
      else if (misses > 0 && misses < MAX_MISSES) timer = setTimeout(load, RETRY_MS)
    }
    const wake = () => { if (!document.hidden) void load() }
    if (!document.hidden) void load()
    document.addEventListener('visibilitychange', wake)
    return () => { controller.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', wake) }
  }, [runId, sessionId, enabled, version])
  // A view of another run, kept from before this surface moved on, is not shown.
  return run !== null && run.id !== runId ? views.get(runId) ?? null : run
}

const Dot = ({ tone }) => h('i', { className: 'bt-run-dot', 'data-tone': tone || undefined, 'aria-hidden': true })

// The one line under the title: where the run is, or how it ended.
export function runNote(run) {
  const phases = run.phases ?? []
  if (run.status === 'running' && run.asking !== undefined) return t('The budget is used up. Waiting for you')
  if (run.status === 'running') {
    const wait = waitNote(run)
    if (wait !== '') return wait
    const current = run.phase && run.phase.total > 0 ? phases[run.phase.index] : undefined
    return current ? `${current.title} · ${t('Phase {n} of {total}', { n: run.phase.index + 1, total: run.phase.total })}` : t('Workflow running')
  }
  if (run.status === 'interrupted' || run.status === 'cancelled') {
    if (typeof run.resumedTo === 'string' && run.resumedTo !== '') return t('Continued as a new run')
    const brokeOff = phases.find(phase => phase.state === 'interrupted')
    return [brokeOff ? t('Interrupted in “{title}”', { title: brokeOff.title }) : '', reasonLabel(run)].filter(Boolean).join(' · ')
  }
  if (run.status === 'failed') {
    const failed = phases.find(phase => phase.state === 'failed')
    return failed ? t('Failed in “{title}”', { title: failed.title }) : t('Workflow needs a look')
  }
  return [t('{done}/{total} phases', { done: phases.filter(phase => phase.state === 'done').length, total: phases.length }), t('{count} subagents', { count: run.agents?.started ?? 0 }),
    ...(run.tokens === undefined ? [] : [t('{count} tokens', { count: fmtCount(run.tokens) })])].join(' · ')
}

// What the run amounts to, in the header of every surface that shows it.
export const runMeta = (run) => {
  const phases = run.phases ?? []
  return [...(phases.length > 0 ? [t('{count} phases', { count: phases.length })] : []), t('{count} subagents', { count: run.agents?.started ?? 0 }),
    ...(run.tokens === undefined ? [] : [t('{count} tokens', { count: fmtCount(run.tokens) })])].join(' · ')
}

// A question or a hole of a running workflow, in the chat of the Bot that answers or fills
// it (#69). The message delivery left carries what the subagent asked; the Bot's reply is
// its own tool call below, and the run's card keeps the state.
export function WorkflowAskCard({ ask, sessionId, actions = {} }) {
  const data = ask !== null && typeof ask === 'object' ? ask : {}
  if (Object.keys(data).length === 0) return h('div', { className: 'bt-event' }, t('A workflow needs its Bot'))
  const hole = data.kind === 'hole'
  const runName = typeof data.runName === 'string' && data.runName !== '' ? data.runName : t('Workflow')
  const label = typeof data.label === 'string' && data.label !== '' ? data.label : undefined
  const title = hole
    ? t('Hole “{name}” in {run}', { name: typeof data.name === 'string' && data.name !== '' ? data.name : t('a step'), run: runName })
    : label !== undefined ? t('{label} asks in {run}', { label, run: runName }) : t('A subagent asks in {run}', { run: runName })
  const body = hole ? data.prompt : data.question
  const evidence = hole ? undefined : data.evidence
  return h('div', { className: 'bt-wask', 'data-kind': hole ? 'hole' : 'question' },
    h('div', { className: 'bt-wask-h' },
      h('span', { className: 'bt-wask-ico' }, h(WorkflowIcon)),
      h('span', { className: 'bt-wask-title', title }, title),
      hole || label === undefined ? null : h('span', { className: 'bt-wask-mark' }, h(BotMark, { look: memberLook(label, undefined), size: 16 }))),
    typeof body === 'string' && body !== '' ? h('p', { className: 'bt-wask-q' }, body) : null,
    typeof evidence === 'string' && evidence !== '' ? h('p', { className: 'bt-wask-e' }, evidence) : null,
    h('div', { className: 'bt-wask-f' },
      h('span', { className: 'bt-wask-s' }, t('Waiting for the Bot')),
      actions.openRun !== undefined && typeof data.runId === 'string'
        ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => actions.openRun(data.runId, sessionId) }, t('Open run details'))
        : null))
}

// What a run left behind: the files its subagents wrote or changed.
function Artifacts({ run }) {
  const files = run.artifacts ?? []
  if (files.length === 0) return h('span', { className: 'bt-run-empty' }, run.status === 'running' ? t('Files show once the run ends') : t('No files were produced'))
  return files.map(path => h('span', { key: path, className: 'bt-run-art', title: path }, h(DiffIcon), h('span', null, path.split(/[\\/]/).pop() || path)))
}

// Stop cannot be taken back, so it asks once in place.
export function StopButton({ run, actions }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return undefined
    const timer = setTimeout(() => setArmed(false), STOP_ARM_MS)
    return () => clearTimeout(timer)
  }, [armed])
  return h('button', {
    type: 'button', className: 'bt-soft bt-soft-sm bt-run-danger', 'data-armed': armed || undefined,
    onClick: (event) => {
      event.stopPropagation()
      if (!armed) { setArmed(true); return }
      setArmed(false)
      void actions.stopWorkflow(run.id)
    },
  }, armed ? t('Confirm stop') : h(Fragment, null, h(StopIcon), t('Stop')))
}

// Continue a run the engine stopped at its budget. A surface with no field sends nothing,
// which asks for one more budget; an answer that is not a whole count is refused in place.
export function ContinueButton({ run, actions, release }) {
  return h('button', {
    type: 'button', className: 'bt-send bt-soft-sm',
    onClick: (event) => { event.stopPropagation(); void actions.continueWorkflow(run.id, release) },
  }, t('Continue'))
}

export function BudgetQuestion({ run, actions, className = 'bt-run-ask-in' }) {
  const budget = budgetOf(run)
  const [draft, setDraft] = useState(() => String(budget?.limit ?? ''))
  const [bad, setBad] = useState(false)
  const send = () => {
    const release = readBudget(draft)
    if (release === null) { setBad(true); return }
    setBad(false)
    void actions.continueWorkflow?.(run.id, release)
  }
  return h('div', { className },
    h('span', { className: 'bt-run-ask-q' }, t('The budget is used up. Continue?')),
    h('span', { className: 'bt-run-ask-f' }, t('No new subagent starts until you decide.')),
    h('div', { className: 'bt-run-ask-acts' },
      h('label', { className: 'bt-run-add', 'data-bad': bad || undefined },
        // The number inside a field is not its text content; this keeps the row readable to
        // anything that reads the label as text.
        h('span', { className: 'bt-run-add-v', 'aria-hidden': true }, draft),
        h('input', {
          type: 'text', inputMode: 'numeric', value: draft, 'aria-label': t('Add tokens'),
          'aria-invalid': bad ? 'true' : undefined,
          onChange: (event) => { setDraft(event.target.value); setBad(false) },
          onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); send() } },
        }),
        h('span', null, t('Token'))),
      h('span', { className: 'bt-run-ask-go' },
        actions.stopWorkflow === undefined ? null : h(StopButton, { run, actions }),
        actions.continueWorkflow === undefined ? null : h('button', { type: 'button', className: 'bt-send bt-soft-sm', onClick: send }, t('Continue')))))
}

// The question folds under the bar while the run waits at its budget, and folds away once
// it is answered. It stays in reach for transitions only when the run was continued.
function BudgetAsk({ run, actions }) {
  const asking = run.asking !== undefined && run.status === 'running'
  const shown = asking || run.reached > 0
  if (budgetOf(run) === null || !shown) return null
  return h('div', { className: 'bt-run-ask', 'aria-hidden': asking ? undefined : true, ref: node => { if (node !== null) node.inert = !asking } },
    h('div', null, h(BudgetQuestion, { run, actions })))
}

// The other actions come with their surfaces: a run can be kept as a workflow and run
// again, and one that ended badly can be put aside.
export function RunActions({ run, actions }) {
  // A run that left a journal can be continued from the step it stopped at; a model
  // start asks the user first, the user's own click here does not (#68).
  const resume = run.resumable?.ok === true && actions.workflowResume !== undefined
    ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => void actions.workflowResume(run.id, run.sessionId) }, t('Resume'))
    : null
  const again = actions.workflowAgain === undefined ? null : h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => void actions.workflowAgain(run.id, run.sessionId) }, t('Run again'))
  if (run.status === 'completed') {
    return h(Fragment, null, actions.workflowSave === undefined ? null : h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => void actions.workflowSave(run.id, run.sessionId) }, t('Save as workflow')), again)
  }
  if (run.status === 'failed' || run.status === 'interrupted' || run.status === 'cancelled') {
    return h(Fragment, null, resume, again, actions.dismissWorkflow === undefined ? null : h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => void actions.dismissWorkflow(run.id) }, t('Dismiss run')))
  }
  return null
}

const badgeOf = (state) => {
  if (state === 'completed') return h('span', { className: 'bt-sw-badge', 'aria-hidden': true }, h(CheckIcon))
  if (state === 'running') return h('span', { className: 'bt-sw-badge', 'data-s': 'live', role: 'img', 'aria-label': t('Running') })
  if (state === 'failed') return h('span', { className: 'bt-sw-badge', 'data-s': 'failed', role: 'img', 'aria-label': t('Failed') })
  return null
}

function MemberMark({ member, bot, size }) {
  return h('span', { className: 'bt-sw-av' }, h(BotMark, { look: memberLook(member.label, bot), size }), badgeOf(member.state))
}

// What needs the eye comes first in a lane: a subagent that failed, one still going, then
// one that was cut off.
const URGENCY = { failed: 0, running: 1, interrupted: 2 }
const byUrgency = (a, b) => (URGENCY[a.state] ?? 3) - (URGENCY[b.state] ?? 3)

// One column per phase: its lamp, its name, how many of its subagents are done, two of
// them, and one door for the rest.
function Lane({ phase, run, bot, actions }) {
  const shown = [...phase.members].sort(byUrgency).slice(0, SHOWN_MEMBERS)
  const rest = phase.members.length - shown.length
  // A phase nothing reached says so under its name; a count here would crowd the name out
  // of a narrow lane.
  const count = phase.state === 'pending' ? '' : phase.members.length === 0 ? phaseLabel(phase.state) : `${phase.settled}/${phase.started}`
  const empty = phase.state === 'pending' || phase.state === 'active' ? t('No subagent yet') : t('Script only')
  return h('div', { className: 'bt-sw-col', 'data-s': phase.state },
    h('div', { className: 'bt-sw-ph' },
      h('i', { className: 'bt-sw-lamp', 'data-s': phase.state, 'aria-hidden': true }),
      h('span', { className: 'bt-sw-pn', title: phase.title }, phase.title),
      h('span', { className: 'bt-sw-pc' }, count)),
    h('div', { className: 'bt-sw-list' },
      shown.map(member => h('div', { key: member.seq, className: 'bt-sw-row', 'data-s': member.state === 'completed' ? 'done' : member.state === 'running' ? 'live' : member.state, title: `${member.label} · ${memberNote(member)}` },
        h(MemberMark, { member, bot, size: 24 }), h('span', { className: 'bt-sw-rn' }, member.label || t('Subagent')))),
      phase.members.length === 0 ? h('div', { className: 'bt-sw-inline' }, empty) : null,
      rest > 0 ? h('button', { type: 'button', className: 'bt-sw-more', onClick: (event) => { event.stopPropagation(); actions.openRun?.(run.id, run.sessionId) } }, t('{count} more', { count: rest })) : null))
}

const stepState = (state) => (state === 'completed' || state === 'cancelled' ? 'done' : state === 'running' ? 'run' : state === 'failed' ? 'bad' : 'todo')
const stepCount = (phase) => (phase.members?.length ?? phase.started ?? 0)
const stepsText = (count) => (count === 1 ? t('1 step') : t('{count} steps', { count }))

// Narrow card: a step per row, a dot that lights when the step is done, and the
// subagent's mark beside it. It keeps to the step that is going and folds the rest.
function RunStepFlow({ run, bot, all, onAll }) {
  const rows = []
  for (const [phaseIndex, phase] of (run.phases ?? []).entries()) {
    rows.push({ phase, phaseIndex })
    for (const member of phase.members ?? []) rows.push({ phase, phaseIndex, member })
    // A phase nothing reached yet still says it is waiting instead of vanishing.
    if ((phase.members ?? []).length === 0 && phase.state === 'pending') rows.push({ phase, phaseIndex, wait: true })
  }
  const members = rows.filter(row => row.member !== undefined).length
  let shown = rows
  if (!all && members > STEP_WINDOW) {
    const places = rows.map((row, index) => (row.member === undefined ? -1 : index)).filter(index => index !== -1)
    const going = rows.findLastIndex(row => row.member?.state === 'running')
    const place = going === -1 ? 0 : Math.max(0, places.indexOf(going))
    const base = Math.max(0, Math.min(place - STEPS_BEFORE, places.length - STEP_WINDOW))
    const start = places[base]
    const end = base + STEP_WINDOW >= places.length ? rows.length : places[base + STEP_WINDOW]
    shown = rows.slice(start, end)
    // A window that opens inside a phase repeats that phase's heading.
    if (start > 0) shown = [rows[start - 1].member === undefined ? rows[start - 1] : { phase: rows[start].phase, phaseIndex: rows[start].phaseIndex }, ...shown]
  }
  const hidden = members - shown.filter(row => row.member !== undefined).length
  return h('div', { className: 'bt-stp' },
    shown.map((row, index) => {
      if (row.member === undefined && row.wait !== true) {
        const count = stepCount(row.phase)
        return h('div', { key: `p${row.phaseIndex}`, className: 'bt-stp-g' },
          h('span', { className: 'bt-stp-gt' }, count > 0 ? `${row.phase.title || t('Workflow')} · ${stepsText(count)}` : row.phase.title || t('Workflow')))
      }
      if (row.wait === true) {
        return h('div', { key: `w${row.phaseIndex}`, className: 'bt-stp-row', 'data-s': 'todo', 'data-wait': 'true', 'data-first': shown[index - 1]?.member === undefined ? true : undefined, title: row.phase.title },
          h('span', { className: 'bt-stp-node' }), h('span', { className: 'bt-stp-name' }, t('No subagent yet')))
      }
      const state = stepState(row.member.state)
      return h('div', { key: `m${row.member.seq}`, className: 'bt-stp-row', 'data-s': state, 'data-first': shown[index - 1]?.member === undefined ? true : undefined, title: `${row.member.label} · ${row.phase.title}` },
        h('span', { className: 'bt-stp-node' }, h(CheckIcon)),
        h('span', { className: 'bt-stp-av' }, h(BotMark, { look: memberLook(row.member.label, bot), size: 18 })),
        h('span', { className: 'bt-stp-name' }, row.member.label || t('Subagent')),
        state === 'todo' ? null : h('span', { className: 'bt-stp-meta' }, memberNote(row.member)))
    }),
    hidden > 0 ? h('button', { type: 'button', className: 'bt-stp-more', onClick: (event) => { event.stopPropagation(); onAll() } },
      t(hidden === 1 ? '1 more step' : '{count} more steps', { count: hidden }), ' · ', t('Show all steps')) : null,
    all && members > STEP_WINDOW ? h('button', { type: 'button', className: 'bt-stp-more', onClick: (event) => { event.stopPropagation(); onAll() } }, t('Show fewer steps')) : null)
}

// The card is as wide as its phases need and no wider: 118px a lane and 28px of padding,
// never under its floor or over 800. Past that the lanes slide sideways inside the card.
export const cardWidth = (count, floor = 264) => (count > 0
  ? `min(max(${floor}px, calc(${Math.min(count, MAX_LANES)} * 118px + 28px)), min(800px, 100%))`
  : `min(${floor}px, 100%)`)

// The whole card. Open, it is a lane per phase; closed, three lines under one toggle. A
// run with more phases than lanes can hold stays closed, and a narrow card is a step flow.
export function RunCard({ run, open: given, bot, actions = {}, narrow = false, onToggle }) {
  const phases = run.phases ?? []
  const open = given ?? phases.length <= MAX_LANES
  const running = run.status === 'running'
  // The engine holds the run here until the user answers; the card shows the question once.
  const asking = running && run.asking !== undefined
  const canStop = running && actions.stopWorkflow !== undefined
  const canContinue = asking && actions.continueWorkflow !== undefined
  const [allSteps, setAllSteps] = useState(false)
  const width = open && !narrow ? cardWidth(phases.length) : undefined
  const why = running ? '' : reasonLabel(run)
  // A closed card offers the two answers in its footer; an open one keeps them in the
  // question under the bar, where the footer's own Stop steps aside.
  const askedFoot = asking && !open && (canStop || canContinue)
  const overview = h('div', { className: 'bt-run-over' },
    onToggle === undefined ? h('div', { className: 'bt-run-head bt-run-toggle' }, head(run)) : h('button', { type: 'button', className: 'bt-run-head bt-run-toggle', 'aria-expanded': false, onClick: onToggle }, head(run)),
    phases.length > 0 ? h('div', { className: 'bt-run-segs', 'aria-hidden': true }, phases.map((phase, index) => h('i', { key: index, 'data-s': phase.state }))) : null,
    h('div', { className: 'bt-run-meta' }, resumeNote(run) !== '' && typeof run.resumedTo !== 'string' ? h('span', { className: 'bt-run-tag' }, resumeNote(run)) : null,
      h('span', { className: 'bt-run-now', title: runNote(run) }, runNote(run)), run.ms > 0 ? h('span', { className: 'bt-run-count' }, elapsedLabel(run.ms)) : null),
    h(BudgetBar, { run }),
    askedFoot
      ? h('div', { className: 'bt-run-foot' }, h('div', { className: 'bt-run-foot-acts' },
        canStop ? h(StopButton, { run, actions }) : null,
        canContinue ? h(ContinueButton, { run, actions }) : null))
      : asking ? null
        : canStop ? h('div', { className: 'bt-run-foot' }, h('span', { className: 'bt-run-empty' }, t('Workflow running in the background')), h('div', { className: 'bt-run-foot-acts' }, h(StopButton, { run, actions }))) : null)
  const live = phases.reduce((sum, phase) => sum + phase.members.filter(member => member.state === 'running').length, 0)
  const swim = h('div', { className: 'bt-swim' },
    h('div', { className: 'bt-swim-h' },
      h('span', { className: 'bt-run-ico' }, h(WorkflowIcon)),
      h('span', { className: 'bt-swim-state' }, h(Dot, { tone: runTone(run) }), runLabel(run)),
      h('span', { className: 'bt-swim-name', title: run.name }, run.name || t('Workflow')),
      resumeNote(run) !== '' ? h('span', { className: 'bt-run-tag' }, resumeNote(run)) : null,
      h('span', { className: 'bt-swim-meta' }, runMeta(run)),
      h('div', { className: 'bt-swim-acts' },
        actions.openRun === undefined ? null : h('button', { type: 'button', className: 'bt-icon-btn', onClick: (event) => { event.stopPropagation(); actions.openRun(run.id, run.sessionId) }, 'aria-label': t('Open run details'), title: t('Open run details') }, h(ExpandIcon)),
        onToggle === undefined ? null : h('button', { type: 'button', className: 'bt-icon-btn bt-swim-fold', onClick: (event) => { event.stopPropagation(); onToggle() }, 'aria-label': t('Collapse run'), title: t('Collapse run') }, h(ChevronUpIcon)))),
    budgetOf(run) === null ? null : h('div', { className: 'bt-swim-budget' }, h(BudgetBar, { run })),
    h(BudgetAsk, { run, actions }),
    h('div', { className: 'bt-swim-body' }, narrow ? h(RunStepFlow, { run, bot, all: allSteps, onAll: () => setAllSteps(!allSteps) }) : h('div', { className: 'bt-swim-grid', style: { gridTemplateColumns: `repeat(${Math.max(phases.length, 1)},minmax(97px,1fr))` } }, phases.map((phase, index) => h(Lane, { key: `${index}:${phase.title}`, phase, run, bot, actions })))),
    h('footer', { className: 'bt-swim-f' },
      h('div', { className: 'bt-swim-arts' }, h(Artifacts, { run }),
        running ? h('span', { className: 'bt-run-empty bt-run-live' }, t('{count} in progress', { count: live })) : why ? h('span', { className: 'bt-run-empty' }, why) : null),
      h('div', { className: 'bt-swim-foot' }, asking ? null : running && canStop ? h(StopButton, { run, actions }) : h(RunActions, { run, actions }))))
  return h('div', {
    className: 'bt-run', 'data-open': open, 'data-narrow': narrow || undefined, 'data-status': run.status,
    'data-asking': asking ? 'true' : run.reached > 0 ? 'false' : undefined,
    role: 'region', 'aria-label': t('Workflow'), style: width === undefined ? undefined : { width },
  },
    h('div', { className: 'bt-run-part', 'data-part': 'over' }, h('div', { className: 'bt-run-clip' }, overview)),
    h('div', { className: 'bt-run-part', 'data-part': 'swim' }, h('div', { className: 'bt-run-clip' }, open ? swim : null)))
}

// Title, state and the chevron that says which way the card folds.
function head(run) {
  return h(Fragment, null,
    h('span', { className: 'bt-run-ico' }, h(WorkflowIcon)),
    h('span', { className: 'bt-run-title', title: run.name }, run.name || t('Workflow')),
    h('span', { className: 'bt-run-state' }, h(Dot, { tone: runTone(run) }), runLabel(run)),
    h('span', { className: 'bt-run-chev', 'aria-hidden': true }, h(ChevronDownIcon)))
}

export const RUN_ROSTER_FIELDS = ['bots', 'byId']

// The chat node DSH makes of a run's log events, drawn as the run's card.
export function WorkflowRunCell({ node, sessionId, useRoster, useWorkflow, actions = {} }) {
  const runId = typeof node.id === 'string' ? node.id : undefined
  const roster = useRosterPick(useRoster, RUN_ROSTER_FIELDS)
  const summary = useWorkflow?.(list => (list ?? []).find(run => run.id === runId))
  const nodeRun = fromNode(node.data)
  const [version, setVersion] = useState(0)
  const run = useRun(runId, sessionId, { version })
  // Folded or open is the user's choice once they made it; until then it follows the phases.
  const [toggled, setToggled] = useState(() => openness.get(runId))
  const slotRef = useRef(null)
  const narrow = useNarrowSlot(slotRef)
  // The view is the host's, with the live list's Bot when the card sits in an earlier part.
  const view = run ?? nodeRun
  const open = toggled ?? view.phases.length <= MAX_LANES
  const bot = roster.byId?.[view.botId ?? summary?.botId] ?? roster.byId?.[sessionId]
  // The card reads the run again once the action has changed it, not while it is on its way.
  const after = action => (action === undefined ? undefined : async (...args) => {
    try { return await action(...args) } finally { setVersion(current => current + 1) }
  })
  return h('div', { className: 'bt-run-slot', ref: slotRef }, h(RunCard, {
    run: { ...view, id: runId, sessionId: view.sessionId ?? summary?.sessionId ?? sessionId },
    open, bot, narrow,
    onToggle: () => { openness.set(runId, !open); setToggled(!open) },
    actions: { ...actions, stopWorkflow: after(actions.stopWorkflow), continueWorkflow: after(actions.continueWorkflow), dismissWorkflow: after(actions.dismissWorkflow) },
  }))
}

// What the user answered to a start in this window, so the call's own result can be worded.
const decided = new Map()

// A workflow start waits for the user's word before there is a run to show. The card
// names the workflow and its phases, shows the script on request, and starts or drops it.
export function WorkflowReviewCell({ call, sessionId, useWork, actions, narrow: givenNarrow }) {
  const done = call.kind === 'tool-result'
  const { text, value } = toolArgs(call)
  const callId = call.callId
  const meta = value('meta')
  const name = typeof meta?.name === 'string' && meta.name.trim() !== '' ? meta.name : t('Workflow')
  const [script, setScript] = useState(false)
  const own = (work) => { for (const entry of work?.approvals ?? []) if (entry.tool === 'workflow' && entry.callId === callId && entry.sessionId === sessionId) return entry }
  const approval = useWork?.(work => own(work)) ?? undefined
  const approvalId = approval?.id ?? ''
  const reviewing = approval?.review?.status === 'reviewing'
  const slotRef = useRef(null)
  const measuredNarrow = useNarrowSlot(slotRef, !done && approvalId !== '')
  const narrow = givenNarrow ?? measuredNarrow
  if (done) {
    if (call.isError !== true) return null
    const reason = contentText(call.content).trim()
    if (decided.get(callId) === 'reject') return h('div', { className: 'bt-event' }, t('Workflow not started: {name}', { name }))
    // The host asks for a background start; the Bot simply calls again.
    if (reason.startsWith(START_PLUMBING)) return null
    const line = reason.split('\n')[0].slice(0, 160)
    return h('div', { className: 'bt-event', title: reason || undefined }, t('Could not start the workflow: {reason}', { reason: line || t('Cancelled') }))
  }
  if (approvalId === '') return null
  const phases = (Array.isArray(meta?.phases) ? meta.phases : []).map(phase => phase?.title).filter(title => typeof title === 'string' && title !== '')
  // The shell's argument view serves objects through `value` and strings through `text`.
  const body = text('script')
  const answer = (choice) => { decided.set(callId, choice); void actions.answerApproval?.(approvalId, choice) }
  return h('div', { className: 'bt-run-slot', ref: slotRef },
    h('div', { className: 'bt-run bt-run-review', 'data-status': 'review', 'data-narrow': narrow || undefined, role: 'region', 'aria-label': t('Workflow waiting for you'), style: narrow ? undefined : { width: cardWidth(phases.length, REVIEW_FLOOR) } },
      h('div', { className: 'bt-run-head' },
        h('span', { className: 'bt-run-ico' }, h(WorkflowIcon)),
        h('span', { className: 'bt-run-title' }, name),
        h('span', { className: 'bt-run-state' }, h(Dot), t('Workflow waiting for you'))),
      typeof meta?.description === 'string' && meta.description.trim() !== '' ? h('p', { className: 'bt-run-desc' }, meta.description) : null,
      phases.length > 0 ? (narrow
        ? h('div', { className: 'bt-stp' }, phases.map((title, index) => h('div', { key: index, className: 'bt-stp-row', 'data-s': 'todo', 'data-wait': 'true', 'data-first': index === 0 ? true : undefined, title },
          h('span', { className: 'bt-stp-node' }), h('span', { className: 'bt-stp-name' }, title))))
        : h('div', { className: 'bt-run-plan' },
          phases.slice(0, 5).map((title, index) => h('span', { key: index, className: 'bt-run-step' }, h('i', { 'aria-hidden': true }, index + 1), title)),
          phases.length > 5 ? h('span', { key: 'more', className: 'bt-run-step' }, h('i', { 'aria-hidden': true }, '+'), t('{count} more', { count: phases.length - 5 })) : null)) : null,
      // The ceiling this start will run under; nothing is used yet.
      h(BudgetBar, { run: { budget: approval?.detail?.workflow?.budget, used: 0 } }),
      script && typeof body === 'string' ? h('pre', { className: 'bt-run-script' }, body) : null,
      h('div', { className: 'bt-run-foot' },
        narrow && phases.length > 0 ? h('span', { className: 'bt-run-empty' }, t('{count} waiting', { count: phases.length })) : null,
        typeof body === 'string' ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm', 'aria-expanded': script, onClick: () => setScript(!script) }, script ? t('Hide script') : t('View script')) : null,
        h('div', { className: 'bt-run-foot-acts' },
          reviewing ? h('span', { className: 'bt-run-empty' }, t('Anbot is reviewing this start')) : null,
          h('button', { type: 'button', className: 'bt-soft bt-soft-sm', disabled: reviewing, onClick: () => answer('reject') }, t('Cancel')),
        h('button', { type: 'button', className: 'bt-send bt-soft-sm', disabled: reviewing, onClick: () => answer('allow') }, t('Start the workflow'))))))
}

// A start by name waits for the same word. Its approval carries the resolved definition
// (`detail.workflow`), so the card shows the name, description, input, source and hash the
// run will start with, not the bare arguments of the call.
export function WorkflowRunReviewCell({ call, sessionId, useWork, actions }) {
  const done = call.kind === 'tool-result'
  const { text, value } = toolArgs(call)
  const callId = call.callId
  const name = text('name') || t('Workflow')
  const own = (work) => { for (const entry of work?.approvals ?? []) if (entry.tool === 'workflow_run' && entry.callId === callId && entry.sessionId === sessionId) return entry }
  const approval = useWork?.(work => own(work)) ?? undefined
  const flow = approval?.detail?.workflow
  const reviewing = approval?.review?.status === 'reviewing'
  if (done) {
    if (call.isError !== true) return null
    const reason = contentText(call.content).trim()
    if (decided.get(callId) === 'reject') return h('div', { className: 'bt-event' }, t('Workflow not started: {name}', { name }))
    if (reason === '') return null
    const line = reason.split('\n')[0].slice(0, 160)
    return h('div', { className: 'bt-event', title: reason }, t('Could not start the workflow: {reason}', { reason: line }))
  }
  if (approval === undefined) return null
  const title = typeof flow?.name === 'string' && flow.name.trim() !== '' ? flow.name : name
  const args = flow?.args !== null && typeof flow?.args === 'object' && !Array.isArray(flow.args) ? flow.args : value('args')
  const entries = args !== null && typeof args === 'object' && !Array.isArray(args) ? Object.entries(args) : []
  const answer = (choice) => { decided.set(callId, choice); void actions.answerApproval?.(approval.id, choice) }
  return h('div', { className: 'bt-run bt-run-review', 'data-status': 'review', role: 'region', 'aria-label': t('Workflow waiting for you'), style: { width: cardWidth(0, REVIEW_FLOOR) } },
    h('div', { className: 'bt-run-head' },
      h('span', { className: 'bt-run-ico' }, h(WorkflowIcon)),
      h('span', { className: 'bt-run-title' }, title),
      h('span', { className: 'bt-run-state' }, h(Dot), t('Workflow waiting for you'))),
    typeof flow?.description === 'string' && flow.description.trim() !== '' ? h('p', { className: 'bt-run-desc' }, flow.description) : null,
    entries.length === 0 ? null : h('div', { className: 'bt-run-args' },
      entries.map(([key, item]) => h('div', { key, className: 'bt-run-arg' },
        h('span', { className: 'bt-run-arg-k' }, key),
        h('span', { className: 'bt-run-arg-v', title: argText(item) }, argText(item))))),
    typeof flow?.source === 'string' || typeof flow?.hash === 'string' ? h('div', { className: 'bt-run-facts' },
      flow.source === undefined ? null : h('span', null, t('Source'), ': ', sourceLabel(flow.source)),
      flow.hash === undefined ? null : h('span', null, t('Content hash'), ': ', h('span', { className: 'bt-run-hash' }, hashPrefix(flow.hash)))) : null,
    h(BudgetBar, { run: { budget: flow?.budget, used: 0 } }),
    h('div', { className: 'bt-run-foot' },
      h('div', { className: 'bt-run-foot-acts' },
        reviewing ? h('span', { className: 'bt-run-empty' }, t('Anbot is reviewing this start')) : null,
        h('button', { type: 'button', className: 'bt-soft bt-soft-sm', disabled: reviewing, onClick: () => answer('reject') }, t('Cancel')),
        h('button', { type: 'button', className: 'bt-send bt-soft-sm', disabled: reviewing, onClick: () => answer('allow') }, t('Start the workflow')))))
}

export const RUN_CSS = `
.bt-run-slot{display:block;width:100%;min-width:0}
.bt-run{position:relative;max-width:100%;container:bt-run / inline-size;background:var(--bt-card);border:.5px solid var(--bt-line-2);border-radius:12px;box-shadow:var(--bt-card-shadow);color:var(--bt-ink);font-family:inherit;font-size:13px;line-height:18px;text-align:left}
.bt-run[data-open=false]{transition:border-color .12s ease}
.bt-run[data-open=false]:hover{border-color:color-mix(in srgb,var(--bt-ink) 24%,transparent)}
.bt-run[data-open=true]{overflow:hidden}
/* One card changes shape between the three lines and the lanes: nothing is swapped out. */
.bt-run-part{display:grid;grid-template-rows:0fr;transition:${spring(SPRING_SHAPE, 'grid-template-rows')},opacity .2s ease}
.bt-run[data-open=false] .bt-run-part[data-part=over],
.bt-run[data-open=true] .bt-run-part[data-part=swim]{grid-template-rows:1fr;opacity:1}
.bt-run[data-open=false] .bt-run-part[data-part=swim],
.bt-run[data-open=true] .bt-run-part[data-part=over]{grid-template-rows:0fr;opacity:0;pointer-events:none}
.bt-run-clip{overflow:hidden;min-height:0}
.bt-run-over{padding:11px 13px 12px}
.bt-run-head{display:flex;align-items:center;gap:8px;width:100%;margin:0;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left}
button.bt-run-toggle{cursor:pointer}
.bt-run-ico{display:inline-flex;flex:none;width:18px;height:18px;color:var(--bt-ink-2)}
.bt-run-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:18px;font-weight:500}
.bt-run-state{display:inline-flex;align-items:center;gap:5px;flex:none;font-size:11px;line-height:16px;color:var(--bt-ink-2)}
.bt-run-dot{flex:none;width:6px;height:6px;border-radius:50%;corner-shape:round;background:var(--bt-ink-3)}
.bt-run-dot[data-tone=green]{background:var(--bt-green)}
.bt-run-dot[data-tone=red]{background:var(--bt-danger)}
.bt-run-dot[data-tone=star]{background:var(--bt-star)}
.bt-run-chev{display:inline-flex;flex:none;color:var(--bt-ink-3)}
.bt-run-chev svg{transform:rotate(180deg)}
.bt-run-segs{display:flex;gap:3px;margin-top:10px}
.bt-run-segs i{display:block;flex:1;min-width:3px;height:4px;border-radius:999px;background:var(--bt-tag-bg)}
.bt-run-segs i[data-s=done]{background:var(--bt-green)}
.bt-run-segs i[data-s=active]{background:color-mix(in srgb,var(--bt-green) 26%,var(--bt-tag-bg))}
.bt-run-segs i[data-s=failed]{background:var(--bt-danger)}
.bt-run-segs i[data-s=interrupted]{background:color-mix(in srgb,var(--bt-ink) 18%,var(--bt-tag-bg))}
.bt-run-meta{display:flex;align-items:center;gap:8px;margin-top:9px;font-size:11px;line-height:16px;color:var(--bt-ink-2);min-width:0}
.bt-run-tag{flex:none;display:inline-flex;align-items:center;max-width:45%;height:18px;padding:0 6px;border-radius:4px;background:var(--bt-tag-bg);color:var(--bt-ink-2);font-size:10px;line-height:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-run-now{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-run-count{flex:none;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
/* A budget: one bar and two numbers, colored from 80% and red from 90%. */
.bt-run-budget{display:flex;flex-direction:column;gap:5px;margin-top:8px;min-width:0}
.bt-run-budget-bar{height:3px;border-radius:999px;background:var(--bt-tag-bg);overflow:hidden}
.bt-run-budget-bar i{display:block;height:100%;border-radius:999px;background:var(--bt-green);transition:${spring(SPRING_SHAPE, 'width')}}
.bt-run-budget[data-tone=warn] .bt-run-budget-bar i{background:var(--bt-star)}
.bt-run-budget[data-tone=over] .bt-run-budget-bar i{background:var(--bt-danger)}
.bt-run-budget-line{display:flex;justify-content:space-between;gap:8px;font-size:10px;line-height:12px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-run-foot{display:flex;align-items:center;gap:8px;margin-top:10px}
.bt-run-foot-acts{display:flex;align-items:center;gap:6px;margin-left:auto}
.bt-run-empty{font-size:11px;line-height:16px;color:var(--bt-ink-3);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-run-danger{color:var(--bt-danger)}
.bt-run-danger[data-armed]{background:color-mix(in srgb,var(--bt-danger) 10%,transparent)}
.bt-run-art{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 9px 0 7px;border-radius:999px;background:var(--bt-hover);color:var(--bt-ink-2);font-size:11px;line-height:16px;flex:none;max-width:100%}
.bt-run-art svg{flex:none;width:13px;height:13px;color:var(--bt-ink-3)}
.bt-run-art span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* Open: a lane per phase, the run's name and count above, its files and actions below. */
.bt-swim{position:relative;display:flex;flex-direction:column}
.bt-swim-h{flex:none;display:flex;align-items:center;gap:8px;height:46px;padding:0 14px;border-bottom:.5px solid var(--bt-line)}
.bt-swim-state{display:flex;align-items:center;gap:6px;flex:none;font-size:14px;line-height:20px;font-weight:600}
.bt-swim-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:16px;color:var(--bt-ink-2)}
.bt-swim-meta{flex:none;margin-left:auto;font-size:11px;line-height:16px;color:var(--bt-ink-3);white-space:nowrap}
.bt-swim-acts{display:flex;gap:2px;flex:none;margin-left:6px}
.bt-swim-budget{padding:8px 14px 0}
/* The question a run leaves at its budget: it unfolds under the bar and folds back once answered. */
.bt-run-ask{display:grid;grid-template-rows:0fr;opacity:0;transition:${spring(SPRING_SHAPE, 'grid-template-rows')},opacity .2s ease}
.bt-run[data-asking=true] .bt-run-ask{grid-template-rows:1fr;opacity:1}
.bt-run-ask>div{overflow:hidden;min-height:0}
.bt-run-ask-in{display:flex;flex-direction:column;gap:2px;margin-top:8px;padding:10px 14px 12px;border-top:.5px solid var(--bt-line)}
.bt-run-ask-q{font-size:13px;line-height:18px;font-weight:500;color:var(--bt-ink)}
.bt-run-ask-f{font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.bt-run-ask-acts{display:flex;align-items:center;gap:6px;margin-top:8px}
.bt-run-ask-acts .bt-run-add{margin-right:auto}
.bt-run-ask-go{display:inline-flex;align-items:center;gap:6px}
/* How many tokens Continue adds: a number with its unit, empty for one more budget. */
.bt-run-add{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px 0 11px;border:.5px solid var(--bt-line-2);border-radius:8px;background:var(--bt-main);color:var(--bt-ink-3);font-size:11px;line-height:16px;white-space:nowrap;transition:border-color .12s ease,box-shadow .12s ease}
.bt-run-add:focus-within{border-color:var(--bt-accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--bt-accent) 22%,transparent)}
.bt-run-add input{width:6ch;padding:0;border:0;background:none;color:var(--bt-ink);font:inherit;font-size:12px;line-height:16px;font-variant-numeric:tabular-nums;text-align:right;outline:none}
.bt-run-add input::placeholder{color:var(--bt-ink-3)}
.bt-run-add[data-bad=true]{border-color:var(--bt-danger)}
.bt-run-add-v{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.bt-swim-body{flex:none;overflow-x:auto;overflow-y:hidden;padding:9px 0 11px;scrollbar-width:none}
.bt-swim-body::-webkit-scrollbar{display:none}
.bt-swim-grid{display:grid;column-gap:10px;padding:0 12px}
.bt-sw-col{position:relative;display:flex;flex-direction:column;min-width:0;padding-top:24px}
.bt-sw-ph{position:absolute;left:0;right:0;top:0;display:flex;align-items:center;gap:5px;height:18px}
.bt-sw-lamp{flex:none;width:8px;height:8px;border-radius:50%;corner-shape:round;background:var(--bt-card);box-shadow:inset 0 0 0 1.5px var(--bt-line-2)}
.bt-sw-lamp[data-s=done]{background:var(--bt-green);box-shadow:none}
.bt-sw-lamp[data-s=active]{background:var(--bt-green);box-shadow:0 0 0 3px color-mix(in srgb,var(--bt-green) 18%,transparent);animation:bt-run-beat 1.6s ease-in-out infinite}
.bt-sw-lamp[data-s=failed]{background:var(--bt-danger);box-shadow:none}
.bt-sw-lamp[data-s=interrupted]{background:var(--bt-star);box-shadow:none}
.bt-sw-pn{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:16px;font-weight:600;background:var(--bt-card);padding-right:4px}
.bt-sw-pc{flex:none;margin-left:auto;font-size:10px;line-height:12px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums;background:var(--bt-card);padding-left:4px}
.bt-sw-list{display:flex;flex-direction:column;gap:5px}
.bt-sw-row{display:flex;align-items:center;gap:7px;height:32px;padding:0 7px 0 3px;border-radius:999px;background:var(--bt-bubble);min-width:0}
.bt-sw-row[data-s=live]{box-shadow:inset 0 0 0 .5px color-mix(in srgb,var(--bt-green) 55%,transparent)}
.bt-sw-row[data-s=failed]{background:color-mix(in srgb,var(--bt-danger) 9%,var(--bt-bubble))}
.bt-sw-av{position:relative;flex:none;width:24px;height:24px}
.bt-sw-badge{position:absolute;right:-4px;bottom:-4px;display:flex;align-items:center;justify-content:center;width:11px;height:11px;border-radius:50%;corner-shape:round;background:var(--bt-green);color:var(--bt-card);box-shadow:0 0 0 1.5px var(--bt-card)}
.bt-sw-badge svg{width:9px;height:9px}
.bt-sw-badge[data-s=live]{width:9px;height:9px;right:-3px;bottom:-3px;animation:bt-run-halo 1.6s ease-in-out infinite}
.bt-sw-badge[data-s=failed]{background:var(--bt-danger)}
.bt-sw-rn{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:16px}
.bt-sw-more{flex:none;height:24px;padding:0 6px;border:.5px solid var(--bt-line-2);border-radius:999px;background:transparent;color:var(--bt-ink-3);font-family:inherit;font-size:10px;line-height:12px;white-space:nowrap;cursor:pointer;text-align:left}
.bt-sw-more:hover{background:var(--bt-bubble)}
.bt-sw-inline{display:flex;align-items:center;gap:6px;height:32px;padding:0 10px;border:1px dashed var(--bt-line-2);border-radius:999px;color:var(--bt-ink-3);font-size:10px;line-height:12px;white-space:nowrap;overflow:hidden}
.bt-swim-f{flex:none;display:flex;align-items:center;gap:8px;height:46px;padding:0 14px;border-top:.5px solid var(--bt-line)}
.bt-swim-arts{display:flex;align-items:center;gap:6px;min-width:0;overflow-x:auto;scrollbar-width:none}
.bt-swim-foot{display:flex;align-items:center;gap:6px;flex:none;margin-left:auto}
/* A card of few phases is narrow: the run's name keeps a line of its own, the facts and the
file names wait for the panel, and below 480 the footer keeps its room for the buttons. */
@container bt-run (max-width:659px){
.bt-swim-h{height:auto;min-height:46px;flex-wrap:wrap;padding:6px 14px}
.bt-swim-name{order:5;flex:1 1 100%;margin-top:1px}
.bt-swim-meta{display:none}
.bt-swim-acts{margin-left:auto}
.bt-sw-pn{font-size:10px;line-height:14px}
.bt-swim-arts .bt-run-art>span:last-child{display:none}
}
@container bt-run (max-width:479px){.bt-swim-arts .bt-run-empty{display:none}}
@container bt-run (max-width:479px){.bt-run-ask-acts{flex-wrap:wrap;row-gap:6px}.bt-run-ask-acts .bt-run-add{flex:1 1 100%;margin-right:0}.bt-run-ask-acts .bt-run-ask-go{margin-left:auto}}
@container bt-run (max-width:479px){.bt-run-review .bt-stp{padding:4px 0 6px}.bt-run-review .bt-run-foot{flex-wrap:wrap;row-gap:6px}}
@keyframes bt-run-beat{0%,100%{box-shadow:0 0 0 3px color-mix(in srgb,var(--bt-green) 18%,transparent)}50%{box-shadow:0 0 0 5.5px color-mix(in srgb,var(--bt-green) 5%,transparent)}}
@keyframes bt-run-halo{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--bt-green) 55%,transparent)}75%,100%{box-shadow:0 0 0 4px transparent}}
/* A narrow card keeps its head to the state, and gives the footer two rows. */
.bt-run[data-narrow=true] .bt-swim-name,
.bt-run[data-narrow=true] .bt-swim-meta,
.bt-run[data-narrow=true] .bt-run-live{display:none}
.bt-run[data-narrow=true] .bt-swim-state{font-size:13px;line-height:18px}
.bt-run[data-narrow=true] .bt-swim-f{flex-wrap:wrap;height:auto;min-height:46px;padding-top:9px;padding-bottom:9px;row-gap:6px}
.bt-run[data-narrow=true] .bt-swim-arts{flex:1 1 100%;overflow:visible}
.bt-run[data-narrow=true] .bt-swim-foot{margin-left:auto}
/* Narrow card: a step per row. The line stops short of each dot, so the track floats. */
.bt-stp{display:flex;flex-direction:column;padding:8px 14px 10px}
.bt-stp-g{display:flex;align-items:center;gap:6px;min-height:24px;font-size:10px;line-height:12px;color:var(--bt-ink-3)}
.bt-stp-gt{min-width:0;overflow-wrap:anywhere}
.bt-stp-g::after{content:"";flex:1;height:.5px;background:var(--bt-line)}
.bt-stp-row{position:relative;display:flex;align-items:center;gap:8px;height:26px}
.bt-stp-row::before{content:"";position:absolute;left:5px;top:0;bottom:0;width:1px;background:linear-gradient(180deg,transparent 0,var(--bt-line-2) 7px,var(--bt-line-2) calc(100% - 7px),transparent 100%);opacity:.55}
.bt-stp-row[data-first=true]::before{display:none}
.bt-stp-node{position:relative;z-index:1;display:flex;align-items:center;justify-content:center;flex:none;width:11px;height:11px;border:1.4px solid color-mix(in srgb,var(--bt-ink-3) 42%,transparent);border-radius:999px;corner-shape:round;background:var(--bt-card)}
.bt-stp-node svg{display:none;width:7px;height:7px;color:var(--bt-card)}
.bt-stp-row[data-s=done] .bt-stp-node{background:var(--bt-green);border-color:var(--bt-green)}
.bt-stp-row[data-s=done] .bt-stp-node svg{display:block}
.bt-stp-row[data-s=run] .bt-stp-node{border-color:var(--bt-accent)}
.bt-stp-row[data-s=run] .bt-stp-node::after{content:"";width:5px;height:5px;border-radius:999px;corner-shape:round;background:var(--bt-accent);animation:bt-run-halo 1.6s ease-in-out infinite}
.bt-stp-row[data-s=bad] .bt-stp-node{border-color:var(--bt-danger)}
.bt-stp-row[data-s=bad] .bt-stp-node::after{content:"";width:5px;height:5px;border-radius:999px;corner-shape:round;background:var(--bt-danger)}
.bt-stp-av{flex:none;width:18px;height:18px;border-radius:999px;overflow:hidden;background:var(--bt-bubble)}
.bt-stp-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:16px;color:var(--bt-ink-3)}
.bt-stp-row[data-wait=true] .bt-stp-name{padding-left:26px}
.bt-stp-row[data-s=done] .bt-stp-name{color:var(--bt-ink-2)}
.bt-stp-row[data-s=run] .bt-stp-name{color:var(--bt-ink);font-weight:600}
.bt-stp-row[data-s=bad] .bt-stp-name{color:var(--bt-danger);font-weight:600}
.bt-stp-meta{flex:none;font-size:10px;line-height:12px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-stp-row[data-s=run] .bt-stp-meta{color:var(--bt-accent)}
.bt-stp-more{display:flex;align-items:center;align-self:flex-start;height:24px;padding:0 0 0 19px;border:0;background:none;color:var(--bt-ink-3);font-family:inherit;font-size:10px;line-height:12px;text-align:left;cursor:pointer}
.bt-stp-more:hover{color:var(--bt-ink-2)}
.bt-stp-more:focus-visible{outline:2px solid var(--bt-accent);outline-offset:2px}
/* A start that waits for the user's word. */
.bt-run-review{padding:11px 13px 12px}
/* The header's chip: how far the run is while it goes, a mark once it needs a look. */
/* The header hands pointer events to the chat below; the island opts back in, and so must
   the chip that sits beside it. */
.bt-head-runs{display:flex;align-items:center;gap:6px;align-self:flex-start;min-width:0;pointer-events:auto}
.bt-island-chip.bt-run-chip{gap:5px}
.bt-run-chip svg{width:13px;height:13px}
.bt-island-chip[data-attention]{background:color-mix(in srgb,var(--bt-star) 16%,transparent);color:var(--bt-warn)}
.bt-run-desc{margin:6px 0 0;font-size:12px;line-height:18px;color:var(--bt-ink-2);overflow-wrap:anywhere}
.bt-run-args{display:flex;flex-direction:column;gap:2px;margin-top:10px}
.bt-run-arg{display:flex;gap:10px;font-size:12px;line-height:18px;color:var(--bt-ink-2);min-width:0}
.bt-run-arg-k{flex:none;max-width:40%;color:var(--bt-ink-3);font-family:var(--bt-mono);overflow:hidden;text-overflow:ellipsis}
.bt-run-arg-v{min-width:0;overflow-wrap:anywhere}
.bt-run-facts{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:10px;font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.bt-run-hash{font-family:var(--bt-mono)}
.bt-run-plan{display:flex;flex-wrap:wrap;gap:5px;margin-top:10px}
.bt-run-step{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 8px 0 6px;border-radius:4px;background:var(--bt-tag-bg);color:var(--bt-ink-2);font-size:11px;line-height:16px}
.bt-run-step i{display:inline-block;width:14px;height:14px;border-radius:50%;background:var(--bt-hover);color:var(--bt-ink-3);font-style:normal;font-size:10px;line-height:14px;text-align:center}
.bt-run-script{margin:10px 0 0;max-height:260px;overflow:auto;padding:9px 10px;border:.5px solid var(--bt-line);border-radius:8px;background:var(--bt-tag-bg);color:var(--bt-ink-2);font:400 11px/18px var(--bt-mono);white-space:pre-wrap;overflow-wrap:anywhere}
/* A workflow's question or hole, in the Bot's own chat. It reads like the run card, at the
   size of a chat block: the run and the asker above, what waits below. */
.bt-wask{max-width:100%;background:var(--bt-card);border:.5px solid var(--bt-line-2);border-radius:12px;box-shadow:var(--bt-card-shadow);padding:11px 13px 12px;color:var(--bt-ink);font-family:inherit;font-size:13px;line-height:18px;text-align:left}
.bt-wask-h{display:flex;align-items:center;gap:8px;min-width:0}
.bt-wask-ico{display:inline-flex;flex:none;width:18px;height:18px;color:var(--bt-ink-2)}
.bt-wask-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:18px;font-weight:500}
.bt-wask-mark{flex:none;display:inline-flex}
.bt-wask-q{margin:8px 0 0;font-size:12px;line-height:18px;color:var(--bt-ink);overflow-wrap:anywhere}
.bt-wask-e{margin:6px 0 0;font-size:11px;line-height:16px;color:var(--bt-ink-3);overflow-wrap:anywhere}
.bt-wask-f{display:flex;align-items:center;gap:8px;margin-top:10px}
.bt-wask-s{flex:1;min-width:0;font-size:11px;line-height:16px;color:var(--bt-ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
body:is([data-bt-effects=reduced],[data-bt-effects=off]) .bt-sw-lamp,
body:is([data-bt-effects=reduced],[data-bt-effects=off]) .bt-sw-badge,
body:is([data-bt-effects=reduced],[data-bt-effects=off]) .bt-stp-node::after{animation:none}
@media (prefers-reduced-motion:reduce){.bt-run-part{transition:none!important}.bt-run-budget-bar i{transition:none!important}.bt-run-ask{transition:none!important}.bt-sw-lamp,.bt-sw-badge,.bt-stp-node::after{animation:none!important}}
`
