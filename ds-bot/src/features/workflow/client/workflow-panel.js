import { createElement as h, Fragment, useEffect, useRef, useState } from 'react'
import { call } from '../../../client/api.js'
import { CheckIcon, ChevronDownIcon, CloseIcon, CopyIcon, DiffIcon, ExpandIcon, MonitorIcon, WorkflowIcon } from '../../../client/icons.js'
import { t } from '../../../client/i18n.js'
import { BotMark } from '../../../client/mark.js'
import { SPRING_LIST, SPRING_SHAPE, reducedMotion, spring } from '../../../client/motion.js'
import { useEscape } from '../../../client/overlay-hooks.js'
import { elapsedLabel } from '../../../client/text.js'
import { trapDialogFocus } from '../../team-board/client/team-activity.js'
import { BudgetBar, BudgetQuestion, RunActions, StopButton, argText, fmtCount, hashPrefix, memberLook, memberNote, phaseLabel, readBudget, reasonLabel, resumeNote, runLabel, runTone, sourceLabel, useRun, waitNote } from './workflow-run.js'

// The larger surfaces of a workflow run, all reading the same run: the right panel
// (L2), the monitor view (L3) and the run detail (L3b). The chat card says what is
// going at a glance; these are where a run is handled, watched and read in full.

const Dot = ({ tone }) => h('i', { className: 'bt-run-dot', 'data-tone': tone || undefined, 'aria-hidden': true })
const Lamp = ({ state }) => h('i', { className: 'bt-rp-lamp', 'data-s': state, 'aria-hidden': true })
const Mark = ({ member, bot, size = 20 }) => h('span', { className: 'bt-rp-mark' }, h(BotMark, { look: memberLook(member.label, bot), size }))
// A phase's count is done over started; a phase no subagent reached says so instead.
const countOf = phase => (phase.members.length === 0 ? phaseLabel(phase.state) : `${phase.settled}/${phase.started}`)
const rowState = member => (member.state === 'completed' ? 'done' : member.state === 'running' ? 'live' : member.state)
const fileLabel = path => String(path).split(/[\\/]/).pop() || String(path)
const copyText = async (text) => {
  if (typeof navigator.clipboard?.writeText !== 'function') return false
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}
const nextFrame = (task) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(task) : setTimeout(task, 0))
// Every action that changes the run makes the surface read it again, once the action has
// done its work rather than while it is on its way.
const rereadAfter = (actions, bump) => Object.fromEntries(Object.entries(actions)
  .map(([name, action]) => [name, typeof action === 'function' && /^(stopWorkflow|continueWorkflow|dismissWorkflow|workflowAgain|workflowResume|workflowSave|workflowRunDefinition)$/.test(name)
    ? async (...args) => { try { return await action(...args) } finally { bump() } } : action]))
const slugPreview = (name) => String(name ?? '').trim().toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 64)
// Saved workflows changed on disk, one saved or one removed: every list of them, and the
// panel of the run it was saved from, read again.
const definitionReaders = new Set()
const definitionsChanged = () => { for (const read of definitionReaders) read() }
const emptyPhase = phase => t(phase.state === 'pending' || phase.state === 'active' ? 'No subagent yet' : 'Script only')
// What the run amounts to on the larger surfaces: phases as done over total, then the rest.
const runFacts = (run) => {
  const phases = run.phases ?? []
  return [...(phases.length > 0 ? [t('{done}/{total} phases', { done: phases.filter(phase => phase.state === 'done').length, total: phases.length })] : []),
    t('{count} subagents', { count: run.agents?.started ?? 0 }), ...(run.tokens === undefined ? [] : [t('{count} tokens', { count: fmtCount(run.tokens) })])].join(' · ')
}
const sect = (title, ...body) => h('section', { className: 'bt-rp-sect' }, h('h3', { className: 'bt-rp-sub' }, title), ...body)

// What the run amounts to, at the top of every surface.
function RunHead({ run, controls, tools, actions }) {
  const files = run.artifacts?.length ?? 0
  const asking = run.status === 'running' && run.asking !== undefined
  return h('div', { className: 'bt-rp-head' },
    h('div', { className: 'bt-rp-row' },
      h('span', { className: 'bt-rp-status' }, h(Dot, { tone: runTone(run) }), runLabel(run)),
      run.ms > 0 ? h('span', { className: 'bt-rp-time' }, elapsedLabel(run.ms)) : null),
    h('h2', { className: 'bt-rp-title', title: run.name }, run.name || t('Workflow')),
    run.description ? h('p', { className: 'bt-rp-desc' }, run.description) : null,
    resumeNote(run) !== '' ? h('p', { className: 'bt-rp-resume' }, resumeNote(run)) : null,
    h('p', { className: 'bt-rp-meta' }, [runFacts(run), files > 0 ? t('{count} files', { count: files }) : ''].filter(Boolean).join(' · ')),
    h(BudgetBar, { run }),
    asking ? h(BudgetQuestion, { run, actions, className: 'bt-rp-ask' }) : null,
    controls || tools ? h('div', { className: 'bt-rp-actions' }, controls, tools ? h('span', { className: 'bt-rp-tools' }, tools) : null) : null)
}

// How the run stands, in a sentence, where a sentence says more than a count.
function RunOutcome({ run }) {
  if (run.status === 'running') {
    const wait = waitNote(run)
    const lines = (run.log ?? []).map(line => line.text).filter(Boolean).slice(-3)
    if (wait === '' && lines.length === 0) return null
    return h(Fragment, null,
      wait === '' ? null : sect(t('Waiting'), h('p', { className: 'bt-rp-text' }, wait)),
      lines.length === 0 ? null : sect(t('Progress'), ...lines.map((line, index) => h('p', { key: index, className: 'bt-rp-text' }, line))))
  }
  if (run.status === 'completed') return sect(t('Result'), h('p', { className: 'bt-rp-text' }, t('The run finished. Its result went back to the conversation.')))
  if (run.status === 'failed') {
    const failed = (run.phases ?? []).flatMap(phase => phase.members.filter(member => member.state === 'failed').map(member => member.label))
    return sect(t('Needs a look'), h('p', { className: 'bt-rp-text bt-rp-bad' },
      failed.length > 0 ? `${t('{count} subagents failed', { count: failed.length })}: ${failed.join(', ')}` : t('The run stopped with an error.')))
  }
  const brokeOff = (run.phases ?? []).find(phase => phase.state === 'interrupted')
  const continued = typeof run.resumedTo === 'string' && run.resumedTo !== ''
  return sect(t('Where it broke off'), h('p', { className: 'bt-rp-text' },
    [continued ? t('Continued as a new run') : '', brokeOff ? t('Interrupted in “{title}”', { title: brokeOff.title }) : '', reasonLabel(run)].filter(Boolean).join(' · ')))
}

// The questions a subagents asked its Bot, and the holes the script waits at, with how
// each ended (#69). A run's card says what waits; this says the whole exchange.
const ASK_WORD = { waiting: 'Waiting', answered: 'Answered', timeout: 'No answer', cancelled: 'Cancelled', filled: 'Filled' }
const askWord = state => t(ASK_WORD[state] ?? 'Unknown status')
function RunAsks({ run }) {
  const holes = run.holes ?? []
  const questions = run.questions ?? []
  if (holes.length === 0 && questions.length === 0) return null
  return sect(t('Questions and holes'),
    holes.map(hole => h('div', { key: `h:${hole.name}`, className: 'bt-rp-ask', 'data-s': hole.state },
      h('div', { className: 'bt-rp-ask-h' },
        h('span', { className: 'bt-rp-ask-k' }, t('Hole “{name}”', { name: hole.name })),
        h('span', { className: 'bt-rp-ask-s' }, askWord(hole.state))),
      hole.prompt ? h('p', { className: 'bt-rp-text' }, hole.prompt) : null)),
    questions.map(question => h('div', { key: `q:${question.questionId}`, className: 'bt-rp-ask', 'data-s': question.state },
      h('div', { className: 'bt-rp-ask-h' },
        h('span', { className: 'bt-rp-ask-k' }, question.label || t('Subagent')),
        h('span', { className: 'bt-rp-ask-s' }, askWord(question.state))),
      h('p', { className: 'bt-rp-text' }, question.question),
      question.evidence ? h('p', { className: 'bt-rp-text bt-rp-quiet' }, question.evidence) : null,
      question.answer ? h('p', { className: 'bt-rp-text bt-rp-answer' }, question.answer) : null)))
}

const URGENCY = { failed: 0, running: 1, interrupted: 2 }
const byUrgency = members => [...members].sort((a, b) => (URGENCY[a.state] ?? 3) - (URGENCY[b.state] ?? 3))
const needsEye = state => state === 'active' || state === 'failed' || state === 'interrupted'

// The phases as rows that open onto their subagents. What needs the eye opens by itself.
function PhaseTimeline({ run, bot }) {
  const phases = run.phases ?? []
  const [open, setOpen] = useState(() => new Set(phases.map((phase, index) => (needsEye(phase.state) ? index : -1)).filter(index => index !== -1)))
  const toggle = (index) => setOpen((current) => { const next = new Set(current); if (next.has(index)) next.delete(index); else next.add(index); return next })
  return h('div', { className: 'bt-rp-timeline' }, phases.length === 0 ? h('div', { className: 'bt-rp-more' }, t('No phase yet')) : null,
    phases.map((phase, index) => {
      const shown = byUrgency(phase.members).slice(0, 5)
      const rest = phase.members.length - shown.length
      const isOpen = open.has(index)
      return h('div', { key: `${index}:${phase.title}`, className: 'bt-rp-phase', 'data-s': phase.state, 'data-open': isOpen },
        h('button', { type: 'button', className: 'bt-rp-phase-row', 'aria-expanded': isOpen, onClick: () => toggle(index) },
          h(Lamp, { state: phase.state }),
          h('span', { className: 'bt-rp-phase-title', title: phase.title }, phase.title || t('Workflow')),
          h('span', { className: 'bt-rp-phase-meta' },
            phase.state === 'done' && shown.length > 0 ? h('span', { className: 'bt-rp-stack' }, shown.slice(0, 3).map(member => h(Mark, { key: member.seq, member, bot, size: 16 }))) : null,
            h('span', { className: 'bt-rp-phase-count', 'data-tone': phase.failed > 0 ? 'bad' : undefined }, countOf(phase)),
            h('span', { className: 'bt-rp-chev' }, h(ChevronDownIcon)))),
        h('div', { className: 'bt-rp-members' }, h('div', null,
          phase.members.length === 0 ? h('div', { className: 'bt-rp-member bt-rp-member-empty' }, emptyPhase(phase)) : null,
          shown.map(member => h('div', { key: member.seq, className: 'bt-rp-member', 'data-s': rowState(member) },
            h(Mark, { member, bot }),
            h('span', { className: 'bt-rp-member-name', title: member.label }, member.label || t('Subagent')),
            h('span', { className: 'bt-rp-member-role' }, phase.detail ?? phase.title),
            h('span', { className: 'bt-rp-member-state', 'data-tone': member.state === 'failed' ? 'bad' : undefined }, memberNote(member)))),
          rest > 0 ? h('div', { className: 'bt-rp-more' }, t('{count} more', { count: rest })) : null)))
    }))
}

function ArtifactChips({ run }) {
  const files = run.artifacts ?? []
  if (files.length === 0) return h('span', { className: 'bt-run-empty' }, run.status === 'running' ? t('Files show once the run ends') : t('No files were produced'))
  return files.map(path => h('span', { key: path, className: 'bt-run-art', title: path }, h(DiffIcon), h('span', null, fileLabel(path))))
}

function RunFiles({ run }) {
  const files = run.artifacts ?? []
  if (files.length === 0) return h('p', { className: 'bt-rp-text' }, run.status === 'running' ? t('Files show once the run ends') : t('No files were produced'))
  return h('div', { className: 'bt-rp-files' }, files.map(path => h('div', { key: path, className: 'bt-rp-file', title: path },
    h('span', { className: 'bt-rp-file-ico' }, h(DiffIcon)),
    h('span', { className: 'bt-rp-file-main' }, h('span', { className: 'bt-rp-file-name' }, fileLabel(path)), h('span', { className: 'bt-rp-file-path' }, path)))))
}

// A definition with a required parameter that has no default cannot start without input,
// and this panel has no fields: its row leaves the start to the Bot.
const takesArguments = def => Object.entries(def?.params ?? {})
  .some(([, spec]) => spec?.required === true && !Object.hasOwn(spec ?? {}, 'default'))

// Saved workflows on disk, runnable again for this Bot or removable with one confirm.
function SavedWorkflows({ botId, actions }) {
  const [list, setList] = useState([])
  const [armed, setArmed] = useState(null)
  const keyOf = def => `${def.source}:${def.preset ?? ''}:${def.id}`
  useEffect(() => {
    let active = true
    // The project scope is this Bot's working folder, so the list is read for this Bot.
    const read = () => void call('workflow-definitions', { botId }).then((items) => {
      if (active && Array.isArray(items)) setList(items)
    }).catch(() => {})
    read()
    definitionReaders.add(read)
    return () => { active = false; definitionReaders.delete(read) }
  }, [botId])
  useEffect(() => {
    if (armed === null) return undefined
    const timer = setTimeout(() => setArmed(null), 3000)
    return () => clearTimeout(timer)
  }, [armed])
  if (list.length === 0) return null
  // Two scopes can hold the same id; the source names the file to remove.
  const remove = async (def) => {
    try {
      await call('workflow-definition-remove', { id: def.id, botId, source: def.source, ...(def.preset === undefined ? {} : { preset: def.preset }) })
      definitionsChanged()
      setArmed(null)
    } catch { setArmed(null) }
  }
  return sect(t('Saved workflows'), h('div', { className: 'bt-rp-saved' }, list.map((def) => {
    const key = keyOf(def)
    return h('div', { key, className: 'bt-rp-saved-row' },
      h('div', { className: 'bt-rp-saved-main' },
        h('span', { className: 'bt-rp-saved-name', title: `${def.id}.wf.js` }, def.name),
        def.description ? h('span', { className: 'bt-rp-saved-desc' }, def.description) : null,
        h('span', { className: 'bt-rp-saved-meta' }, sourceLabel(def.source), ' · ', h('span', { className: 'bt-rp-saved-hash' }, hashPrefix(def.hash))),
        def.phases?.length > 0 ? h('span', { className: 'bt-rp-saved-meta' }, t('{count} phases', { count: def.phases.length })) : null),
      h('div', { className: 'bt-rp-saved-acts' },
        actions.workflowRunDefinition === undefined ? null : takesArguments(def)
          ? h('span', { className: 'bt-rp-saved-hint' }, t('Needs arguments; ask the Bot to run it.'))
          : h('button', {
            type: 'button', className: 'bt-soft bt-soft-sm',
            onClick: () => void actions.workflowRunDefinition(def.id, botId, def.source, def.preset),
          }, t('Run')),
        // A product recipe is read-only: the host refuses to remove it, so no button.
        def.source === 'product' ? null : h('button', {
          type: 'button', className: 'bt-soft bt-soft-sm bt-run-danger', 'data-armed': armed === key || undefined,
          onClick: () => { if (armed !== key) { setArmed(key); return } void remove(def) },
        }, armed === key ? t('Confirm delete') : t('Delete'))))
  })))
}

// What the script declared about itself, and the script itself, read-only.
function RunDefinition({ run, bot, actions }) {
  const [copied, setCopied] = useState(false)
  const phases = (run.phases ?? []).map(phase => phase.title)
  // A run started by name knows its definition's scope and content hash; one saved from
  // a run knows its id; anything else is the run's own script.
  const source = run.definitionSource !== undefined
    ? [sourceLabel(run.definitionSource), run.definitionHash === undefined ? '' : hashPrefix(run.definitionHash)].filter(Boolean).join(' · ')
    : run.definitionId ? `${t('Saved workflow')} (${run.definitionId}.wf.js)` : t('This run')
  const args = run.args !== null && typeof run.args === 'object' && !Array.isArray(run.args)
    ? Object.entries(run.args).map(([name, value]) => `${name}: ${argText(value)}`).join(', ')
    : undefined
  const budget = typeof run.budget === 'number' ? t('{count} tokens', { count: fmtCount(run.budget) }) : undefined
  const facts = [[t('Name'), run.name || t('Workflow')], [t('Phases'), phases.length > 0 ? phases.join(' → ') : t('No phases were declared')],
    ...(budget === undefined ? [] : [[t('Budget'), budget]]),
    [t('Source'), source],
    ...(args === undefined ? [] : [[t('Parameters'), args]])]
  const copy = async () => { setCopied(await copyText(run.script ?? '')); setTimeout(() => setCopied(false), 1500) }
  return h('div', { className: 'bt-rp-def' },
    facts.map(([name, value]) => h('dl', { key: name, className: 'bt-rp-kv' }, h('dt', null, name), h('dd', { title: value }, value))),
    sect(t('Script'),
      run.script === undefined
        ? h('p', { className: 'bt-rp-text' }, t('The script is no longer available'))
        : h(Fragment, null, h('pre', { className: 'bt-rp-code', tabIndex: 0 }, run.script),
          h('div', { className: 'bt-rp-def-foot' },
            h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => void copy() }, h(CopyIcon), copied ? t('Copied') : t('Copy script')),
            actions.workflowSave === undefined ? null : h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => void actions.workflowSave(run.id, run.sessionId) }, t('Save as workflow'))))),
    h(SavedWorkflows, { botId: bot?.id ?? run.botId, actions }))
}

// The right panel: the run, its files and its definition.
export function RunPanelView({ runId, sessionId, bot, actions = {} }) {
  const [tab, setTab] = useState('run')
  const [version, setVersion] = useState(0)
  const run = useRun(runId, sessionId, { version })
  // A workflow saved from this run changes what the Definition tab says of it.
  useEffect(() => {
    const reread = () => setVersion(current => current + 1)
    definitionReaders.add(reread)
    return () => definitionReaders.delete(reread)
  }, [])
  const own = rereadAfter(actions, () => setVersion(current => current + 1))
  if (run === null) return h('div', { className: 'bt-rp bt-rp-empty' }, t('Loading'))
  const running = run.status === 'running'
  const files = run.artifacts?.length ?? 0
  const tabs = [['run', t('Run')], ['files', t('Artifacts')], ['definition', t('Definition')]]
  return h('div', { className: 'bt-rp', role: 'region', 'aria-label': t('Workflow run') },
    h('div', { className: 'bt-rp-tabs', role: 'tablist' },
      tabs.map(([id, label]) => h('button', {
        key: id, type: 'button', role: 'tab', 'aria-selected': tab === id, className: 'bt-rp-tab', onClick: () => setTab(id),
      }, label, id === 'files' && files > 0 ? h('span', { className: 'bt-rp-tab-n' }, files) : null)),
      actions.openRunMonitor === undefined ? null : h('button', {
        type: 'button', className: 'bt-icon-btn', 'aria-label': t('Monitor view'), title: t('Monitor view'),
        onClick: () => actions.openRunMonitor(run.id, run.sessionId ?? sessionId),
      }, h(MonitorIcon))),
    h('div', { className: 'bt-rp-body' },
      h(RunHead, { run, actions: own, controls: running ? h(StopButton, { run, actions: own }) : h(RunActions, { run, actions: own }) }),
      tab === 'run' ? h(Fragment, null, sect(t('Phases'), h(PhaseTimeline, { run, bot })), h(RunOutcome, { run })) : null,
      tab === 'files' ? sect(t('Artifacts'), h(RunFiles, { run })) : null,
      tab === 'definition' ? h(RunDefinition, { run, bot, actions: own }) : null))
}

// The monitor view: every phase side by side, each subagent of the phase in its column.
function PhaseColumns({ run, bot }) {
  const phases = run.phases ?? []
  const columns = phases.map((phase, index) => {
    const body = phase.members.length === 0
      ? h('div', { className: 'bt-rm-wait' }, emptyPhase(phase))
      : phase.members.map(member => h('div', { key: member.seq, className: 'bt-rm-agent', 'data-s': rowState(member), title: `${member.label} · ${memberNote(member)}` },
        h(Mark, { member, bot, size: 18 }),
        h('span', { className: 'bt-rm-name' }, member.label || t('Subagent')),
        h('span', { className: 'bt-rm-state', role: 'img', 'aria-label': memberNote(member) },
          member.state === 'completed' ? h(CheckIcon) : member.state === 'running' ? h('i', { className: 'bt-rm-live' }) : member.state === 'failed' ? h('i', { className: 'bt-rm-fail' }) : null)))
    return h('div', { key: `${index}:${phase.title}`, className: 'bt-rm-col', 'data-s': phase.state },
      h('div', { className: 'bt-rm-col-h' }, h(Lamp, { state: phase.state }), h('span', { className: 'bt-rm-count' }, countOf(phase))),
      h('div', { className: 'bt-rm-col-t', title: phase.title }, phase.title || t('Workflow')),
      h('div', { className: 'bt-rm-col-body' }, body))
  })
  return h('div', { className: 'bt-rm-grid', style: { gridTemplateColumns: `repeat(${Math.max(phases.length, 1)},minmax(128px,1fr))` } }, columns)
}

// How far a run is, from the live list's summary or from the run's own current phase.
const progressOf = (item) => {
  const number = item.number ?? (item.phase && item.phase.total > 0 ? item.phase.index + 1 : undefined)
  const count = item.count ?? item.phase?.total ?? 0
  return number === undefined || count === 0 ? '' : `${number}/${count}`
}

function RunMonitor({ run, bot, runs, actions }) {
  const others = runs.filter(item => item.id !== run.id)
  const files = run.artifacts?.length ?? 0
  return h(Fragment, null,
    h('div', { className: 'bt-rm-head' },
      h('div', { className: 'bt-rm-title' },
        h('div', { className: 'bt-rp-row' },
          h('span', { className: 'bt-rp-status' }, h(Dot, { tone: runTone(run) }), runLabel(run)),
          run.ms > 0 ? h('span', { className: 'bt-rp-time' }, elapsedLabel(run.ms)) : null),
        h('h2', { className: 'bt-rp-title' }, run.name || t('Workflow')),
        h('p', { className: 'bt-rp-meta' }, [runFacts(run), files > 0 ? t('{count} files', { count: files }) : ''].filter(Boolean).join(' · ')),
        h(BudgetBar, { run }),
        run.status === 'running' && run.asking !== undefined ? h(BudgetQuestion, { run, actions, className: 'bt-rp-ask' }) : null),
      h('div', { className: 'bt-rm-acts' },
        run.status === 'running' && actions.stopWorkflow !== undefined ? h(StopButton, { run, actions }) : null,
        actions.openRunDetail === undefined ? null : h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => actions.openRunDetail(run.id, run.sessionId) }, h(ExpandIcon), t('Run detail')),
        h('button', { type: 'button', className: 'bt-icon-btn', 'aria-label': t('Close'), title: t('Close'), onClick: () => actions.closeRunSurface?.() }, h(CloseIcon)))),
    others.length > 0 ? h('div', { className: 'bt-rm-runs', role: 'group', 'aria-label': t('Workflow runs') },
      [run, ...others].map((item) => {
        const progress = progressOf(item)
        return h('button', {
          key: item.id, type: 'button', className: 'bt-rm-run', 'aria-pressed': item.id === run.id,
          onClick: () => { if (item.id !== run.id) actions.openRunMonitor?.(item.id, item.sessionId) },
        }, h(Dot, { tone: runTone(item) }), h('span', null, item.name), progress ? h('span', { className: 'bt-rm-run-p' }, progress) : null)
      })) : null,
    h('div', { className: 'bt-rm-cols' }, h(PhaseColumns, { run, bot })),
    h(RunAsks, { run }),
    h('div', { className: 'bt-rm-foot' },
      h('div', { className: 'bt-swim-arts' }, h(ArtifactChips, { run })),
      h('div', { className: 'bt-rm-foot-acts' }, run.status === 'running' ? null : h(RunActions, { run, actions }))))
}

// The run detail: an index of phases on the left, one card per phase on the right.
function RunDetail({ run, bot, actions }) {
  const phases = run.phases ?? []
  const [open, setOpen] = useState(() => new Set(phases.map((phase, index) => (needsEye(phase.state) ? index : -1)).filter(index => index !== -1)))
  const main = useRef(null)
  const jump = (index) => {
    setOpen(current => new Set([...current, index]))
    nextFrame(() => {
      main.current?.querySelector(`[data-phase="${index}"]`)?.scrollIntoView?.({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
    })
  }
  const all = phases.length > 0 && phases.every((_, index) => open.has(index))
  const largest = Math.max(1, ...phases.map(phase => phase.members.length))
  const stats = [[run.agents?.started ?? 0, t('Subagents')], [phases.filter(phase => phase.state === 'done').length, t('Phases')],
    [run.tokens === undefined ? '—' : fmtCount(run.tokens), t('Tokens')], [run.artifacts?.length ?? 0, t('Artifacts')]]
  return h(Fragment, null,
    h('div', { className: 'bt-rd-bar' },
      h('span', { className: 'bt-rp-status' }, h(Dot, { tone: runTone(run) }), runLabel(run)),
      h('div', { className: 'bt-rd-id' },
        h('div', { className: 'bt-rd-title', title: run.name }, run.name || t('Workflow')),
        resumeNote(run) !== '' ? h('div', { className: 'bt-rp-resume' }, resumeNote(run)) : null,
        h('div', { className: 'bt-rd-meta' }, runFacts(run))),
      h('div', { className: 'bt-rd-bar-acts' },
        phases.length === 0 ? null : h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => setOpen(all ? new Set() : new Set(phases.map((_, index) => index))) }, all ? t('Collapse all') : t('Expand all')),
        h('button', { type: 'button', className: 'bt-icon-btn', 'aria-label': t('Close'), title: t('Close'), onClick: () => actions.closeRunSurface?.() }, h(CloseIcon)))),
    h('div', { className: 'bt-rd-body' },
      h('nav', { className: 'bt-rd-rail', 'aria-label': t('Phases') },
        h('div', { className: 'bt-rd-rail-h' }, t('Phases')),
        phases.map((phase, index) => h('button', {
          key: index, type: 'button', className: 'bt-rd-item', 'data-s': phase.state, 'aria-current': phase.state === 'active' ? 'step' : undefined,
          onClick: () => jump(index),
        }, h(Lamp, { state: phase.state }), h('span', { className: 'bt-rd-n' }, String(index + 1).padStart(2, '0')), h('span', { className: 'bt-rd-t' }, phase.title || t('Workflow')), h('span', { className: 'bt-rd-c' }, countOf(phase))))),
      h('div', { className: 'bt-rd-main', ref: main },
        h('div', { className: 'bt-rd-sum' },
          h('div', { className: 'bt-rd-stats' }, stats.map(([value, label]) => h('div', { key: label, className: 'bt-rd-stat' }, h('b', null, value), h('span', null, label)))),
          h('div', { className: 'bt-rd-hist', role: 'img', 'aria-label': t('Subagents per phase') },
            phases.map((phase, index) => h('i', { key: index, 'data-s': phase.state, style: { height: `${4 + Math.round(phase.members.length / largest * 28)}px` }, title: `${phase.title} · ${phase.members.length}` })))),
          h('div', { className: 'bt-rd-budget' }, h(BudgetBar, { run })),
        h('div', { className: 'bt-rd-cards' }, phases.length === 0 ? h('div', { className: 'bt-rd-none' }, t('No phase yet')) : null,
          phases.map((phase, index) => {
            const isOpen = open.has(index)
            const ticks = phase.members.slice(0, 60).map(member => h('i', {
              key: member.seq, className: 'bt-rd-tick',
              'data-s': member.state === 'completed' ? 'done' : member.state === 'running' ? 'live' : member.state === 'failed' ? 'bad' : 'wait',
            }))
            return h('section', { key: index, className: 'bt-rd-card', 'data-phase': index, 'data-s': phase.state, 'data-open': isOpen },
              h('button', { type: 'button', className: 'bt-rd-card-h', 'aria-expanded': isOpen, onClick: () => setOpen(current => { const next = new Set(current); if (next.has(index)) next.delete(index); else next.add(index); return next }) },
                h('span', { className: 'bt-rd-num' }, String(index + 1).padStart(2, '0')),
                h('span', { className: 'bt-rd-card-t' }, phase.title || t('Workflow')),
                h('span', { className: 'bt-rd-card-s' }, h(Lamp, { state: phase.state }), phaseLabel(phase.state)),
                phase.members.length > 0 ? h('span', { className: 'bt-rd-card-m' }, countOf(phase)) : null,
                h('span', { className: 'bt-rp-chev' }, h(ChevronDownIcon))),
              h('div', { className: 'bt-rd-card-b' },
                h('div', { className: 'bt-rd-ticks' }, ticks),
                h('div', { className: 'bt-rd-grid' },
                  phase.members.length === 0 ? h('div', { className: 'bt-rd-none' }, emptyPhase(phase)) : null,
                  phase.members.map(member => h('div', { key: member.seq, className: 'bt-rd-cell', 'data-s': rowState(member) },
                    h(Mark, { member, bot }),
                    h('span', { className: 'bt-rd-cell-main' }, h('span', { className: 'bt-rd-cell-name', title: member.label }, member.label || t('Subagent')), h('span', { className: 'bt-rd-cell-role' }, phase.detail ?? phase.title)),
                    h('span', { className: 'bt-rd-cell-state', 'data-tone': member.state === 'failed' ? 'bad' : undefined }, memberNote(member)))))))
          })),
        h('div', { className: 'bt-rd-outcome' }, h(RunAsks, { run }), h(RunOutcome, { run })))),
    h('div', { className: 'bt-rd-foot' },
      h('div', { className: 'bt-swim-arts' }, h(ArtifactChips, { run })),
      h('div', { className: 'bt-rm-foot-acts' }, run.status === 'running' ? h(StopButton, { run, actions }) : h(RunActions, { run, actions }))))
}

// One layer for the monitor view and the run detail, over a chat that stays where it is.
export function RunSurface({ surface, runs = [], roster, leaving = false, actions = {} }) {
  const ref = useRef(null)
  const [version, setVersion] = useState(0)
  const run = useRun(surface.runId, surface.sessionId, { version })
  const loaded = run !== null
  // The focus is trapped once there is a dialog that can hold it, and again for another run.
  useEffect(() => (loaded ? trapDialogFocus(ref.current) : undefined), [surface.surface, surface.runId, loaded])
  const close = () => actions.closeRunSurface?.()
  useEscape(close, !leaving)
  const own = rereadAfter(actions, () => setVersion(current => current + 1))
  const bot = roster.byId?.[surface.botId] ?? roster.byId?.[run?.botId] ?? roster.byId?.[surface.sessionId]
  const monitor = surface.surface === 'monitor'
  const dialog = run === null
    ? h('div', { className: 'bt-run-dialog bt-rm bt-rp-empty', role: 'dialog', 'aria-modal': true, 'aria-label': t('Loading'), tabIndex: -1 }, t('Loading'))
    : h('div', { className: `bt-run-dialog ${monitor ? 'bt-rm' : 'bt-rd'}`, role: 'dialog', 'aria-modal': true, 'aria-label': monitor ? t('Monitor view') : t('Run detail') },
      // Keyed by the run: another run starts with its own open phases.
      monitor ? h(RunMonitor, { key: run.id, run, bot, runs, actions: own }) : h(RunDetail, { key: run.id, run, bot, actions: own }))
  return h('div', { ref, className: 'bt-run-layer', 'data-leaving': leaving || undefined },
    h('div', { className: 'bt-scrim', onMouseDown: close }), dialog)
}

// Save one run's script as a reusable workflow file (`workflows/<slug>.wf.js`).
// On a name collision the host returns `{ saved: false, exists: true }` so the dialog
// asks once before overwriting; any write failure leaves the user's draft intact.
export function RunSaveDialog({ target, leaving = false, actions = {} }) {
  const ref = useRef(null)
  const seeded = useRef(null)
  useEffect(() => trapDialogFocus(ref.current), [target.runId])
  const run = useRun(target.runId, target.sessionId)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [budget, setBudget] = useState('')
  const [overwrite, setOverwrite] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (run === null || seeded.current === run.id) return
    seeded.current = run.id
    setName(run.name ?? '')
    setDescription(run.description ?? '')
    setBudget(typeof run.budget === 'number' ? String(run.budget) : '')
    setOverwrite(false)
    setError('')
  }, [run])
  const close = () => { if (!saving) actions.closeWorkflowSave?.() }
  useEscape(close, !leaving)
  const slug = slugPreview(name)
  const canSave = run !== null && run.script !== undefined && slug !== '' && !saving
  const submit = async (event) => {
    event.preventDefault()
    if (!canSave) {
      if (slug === '') setError(t('Give the workflow a name'))
      return
    }
    // Empty is no limit at all; anything else must read as a whole count before it is sent.
    const ceiling = readBudget(budget)
    if (ceiling === null) {
      setError(t('A workflow budget is a whole number of tokens above zero'))
      return
    }
    setSaving(true)
    setError('')
    try {
      const result = await call('workflow-run-save', {
        runId: target.runId, sessionId: target.sessionId,
        name: name.trim(), description: description.trim(), budget: ceiling ?? null, overwrite,
      })
      if (result?.saved === true) {
        definitionsChanged()
        actions.onWorkflowSaved?.(target.runId, result.definition)
        return
      }
      if (result?.exists === true) {
        setOverwrite(true)
        setError(t('A workflow with this name already exists.'))
      } else {
        setError(t('Could not save the workflow'))
      }
    } catch (caught) {
      setError(caught?.message || t('Could not save the workflow'))
    } finally {
      setSaving(false)
    }
  }
  const phases = (run?.phases ?? []).map(phase => phase.title)
  return h('div', { ref, className: 'bt-run-layer', 'data-leaving': leaving || undefined },
    h('div', { className: 'bt-scrim', onMouseDown: close }),
    h('div', { className: 'bt-run-dialog bt-rs', role: 'dialog', 'aria-modal': true, 'aria-label': t('Save workflow') },
      h('div', { className: 'bt-rs-head' },
        h('span', { className: 'bt-rs-ico', 'aria-hidden': true }, h(WorkflowIcon)),
        h('h2', { className: 'bt-rs-title' }, t('Save workflow')),
        h('button', { type: 'button', className: 'bt-icon-btn', 'aria-label': t('Close'), title: t('Close'), onClick: close }, h(CloseIcon))),
      run === null
        ? h('div', { className: 'bt-rp-empty' }, t('Loading'))
        : h('form', { className: 'bt-rs-body', onSubmit: (event) => void submit(event) },
          h('label', { className: 'bt-rs-field' },
            h('span', { className: 'bt-rs-label' }, t('Name')),
            h('input', {
              type: 'text', className: 'bt-rs-input', value: name, autoFocus: true,
              onChange: (event) => { setName(event.target.value); setOverwrite(false); setError('') },
            }),
            slug ? h('span', { className: 'bt-rs-hint' }, `workflows/${slug}.wf.js`) : null),
          h('label', { className: 'bt-rs-field' },
            h('span', { className: 'bt-rs-label' }, t('Description')),
            h('textarea', {
              className: 'bt-rs-input bt-rs-area', rows: 2, value: description,
              onChange: (event) => { setDescription(event.target.value); setError('') },
            })),
          phases.length > 0 ? h('div', { className: 'bt-rs-phases' }, phases.join(' → ')) : null,
          h('label', { className: 'bt-rs-field' },
            h('span', { className: 'bt-rs-label' }, t('Budget')),
            h('div', { className: 'bt-wf-budget' },
              h('input', {
                type: 'text', inputMode: 'numeric', className: 'bt-rs-input', value: budget, 'aria-label': t('Budget'),
                onChange: (event) => { setBudget(event.target.value); setError('') },
              }),
              h('span', { className: 'bt-wf-unit' }, t('Token'))),
            h('span', { className: 'bt-rs-hint bt-rs-note' }, t('Leave empty for no limit.'))),
          run.script === undefined ? h('p', { className: 'bt-rs-err' }, t('The script is no longer available')) : null,
          error ? h('p', { className: 'bt-rs-err', role: 'alert' }, error) : null,
          h('div', { className: 'bt-rs-foot' },
            h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: close, disabled: saving }, t('Cancel')),
            h('button', { type: 'submit', className: 'bt-soft bt-soft-sm bt-rs-primary', disabled: !canSave }, overwrite ? t('Overwrite') : t('Save'))))))
}

export const RUN_PANEL_CSS = `
.bt-rp{display:flex;flex-direction:column;flex:1;min-height:0;font-family:inherit;font-size:13px;line-height:18px;color:var(--bt-ink)}
.bt-rp-empty{display:flex;align-items:center;justify-content:center;padding:32px;color:var(--bt-ink-3);font-size:12px;line-height:16px}
.bt-rp-tabs{flex:none;display:flex;align-items:center;gap:2px;height:44px;padding:0 8px 0 12px;border-bottom:.5px solid var(--bt-line)}
.bt-rp-tab{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border:0;border-radius:999px;background:none;color:var(--bt-ink-2);font:inherit;font-size:12px;line-height:16px;font-weight:500;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-rp-tab:hover{color:var(--bt-ink);background:var(--bt-hover)}
.bt-rp-tab[aria-selected=true]{color:var(--bt-ink);background:var(--bt-active)}
.bt-rp-tab:focus-visible,.bt-rp-phase-row:focus-visible,.bt-rm-run:focus-visible,.bt-rd-item:focus-visible,.bt-rd-card-h:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px}
.bt-rp-tab-n{font-size:10px;line-height:14px;padding:0 4px;border-radius:4px;background:var(--bt-tag-bg);color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-rp-tabs>.bt-icon-btn{margin-left:auto}
.bt-rp-body{flex:1;min-height:0;overflow-y:auto;padding:14px 16px 24px;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--bt-ink) 18%,transparent) transparent}
.bt-rp-head{display:flex;flex-direction:column;gap:8px}
.bt-rp-row{display:flex;align-items:center;gap:8px;min-width:0}
.bt-rp-status{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;border-radius:999px;background:var(--bt-tag-bg);color:var(--bt-ink-2);font-size:11px;line-height:16px;flex:none}
.bt-rp-time{margin-left:auto;font-size:11px;line-height:16px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-rp-title{margin:0;font-size:15px;line-height:20px;font-weight:600;letter-spacing:-.01em;overflow-wrap:anywhere}
.bt-rp-desc{margin:0;font-size:12px;line-height:18px;color:var(--bt-ink-2);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.bt-rp-meta{margin:0;font-size:11px;line-height:16px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-rp-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
/* Right panel, monitor and run detail show the budget question in their head too. */
.bt-rp-ask{margin-top:10px;padding:10px 0 0;border-top:.5px solid var(--bt-line)}
.bt-rp-ask .bt-run-ask-acts{margin-top:8px}
.bt-rp-tools{display:inline-flex;align-items:center;gap:2px;margin-left:auto}
.bt-rp-sect{margin-top:18px}
.bt-rp-sub{display:flex;align-items:center;gap:8px;margin:0 0 6px;font-size:13px;line-height:18px;font-weight:600}
.bt-rp-text{margin:0;font-size:12px;line-height:18px;color:var(--bt-ink-2);overflow-wrap:anywhere}
.bt-rp-text+.bt-rp-text{margin-top:2px}
.bt-rp-bad{color:var(--bt-danger)}
/* A run that continues another one says so under its title. */
.bt-rp-resume{margin:5px 0 0;font-size:11px;line-height:16px;color:var(--bt-ink-2)}
/* A question or a hole: the name left, how it ended right, then what was asked. */
.bt-rp-ask{margin-top:8px;padding:8px 10px;border-radius:8px;background:var(--bt-tag-bg)}
.bt-rp-ask-h{display:flex;align-items:baseline;gap:8px;min-width:0}
.bt-rp-ask-k{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:18px;font-weight:600}
.bt-rp-ask-s{flex:none;font-size:10px;line-height:14px;color:var(--bt-ink-3)}
.bt-rp-ask[data-s=waiting] .bt-rp-ask-s{color:var(--bt-accent)}
.bt-rp-quiet{color:var(--bt-ink-3)}
.bt-rp-answer{color:var(--bt-ink)}
/* Phases as rows on a line; a row opens onto its subagents without a measured height. */
.bt-rp-timeline{display:flex;flex-direction:column}
.bt-rp-phase{position:relative;display:flex;flex-direction:column}
.bt-rp-phase-row{position:relative;display:flex;align-items:center;gap:10px;width:100%;height:32px;padding:0 6px 0 0;border:0;background:none;border-radius:8px;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer;transition:background-color .12s ease}
.bt-rp-phase-row:hover{background:var(--bt-hover)}
.bt-rp-phase-row::after{content:"";position:absolute;left:4px;top:22px;bottom:-2px;width:1px;background:var(--bt-line-2);z-index:0}
.bt-rp-phase:last-child .bt-rp-phase-row::after{display:none}
.bt-rp-phase[data-s=done] .bt-rp-phase-row::after{background:color-mix(in srgb,var(--bt-green) 34%,transparent)}
.bt-rp-phase[data-s=failed] .bt-rp-phase-row::after{background:color-mix(in srgb,var(--bt-danger) 34%,transparent)}
.bt-rp-lamp{position:relative;z-index:1;flex:none;width:9px;height:9px;margin-left:4px;border-radius:50%;corner-shape:round;background:var(--bt-main);box-shadow:inset 0 0 0 1.5px var(--bt-line-2)}
.bt-rp-lamp[data-s=done]{background:var(--bt-green);box-shadow:0 0 0 2.5px var(--bt-main)}
.bt-rp-lamp[data-s=active]{background:var(--bt-green);box-shadow:0 0 0 2.5px var(--bt-main),0 0 0 4px color-mix(in srgb,var(--bt-green) 22%,transparent)}
.bt-rp-lamp[data-s=failed]{background:var(--bt-danger);box-shadow:0 0 0 2.5px var(--bt-main)}
.bt-rp-phase-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:18px}
.bt-rp-phase[data-s=pending] .bt-rp-phase-title{color:var(--bt-ink-3)}
.bt-rp-phase-meta{display:flex;align-items:center;gap:6px;flex:none}
.bt-rp-stack{display:inline-flex}
.bt-rp-stack .bt-rp-mark+.bt-rp-mark{margin-left:-6px}
.bt-rp-mark{display:inline-flex;flex:none;border-radius:50%;background:var(--bt-main);box-shadow:0 0 0 1.5px var(--bt-main)}
.bt-rp-phase-count{font-size:11px;line-height:16px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-rp-phase-count[data-tone=bad]{color:var(--bt-danger)}
.bt-rp-chev{display:inline-flex;flex:none;color:var(--bt-ink-3)}
.bt-rp-chev svg{transition:${spring(SPRING_SHAPE, 'transform')}}
.bt-rp-phase[data-open=true]>.bt-rp-phase-row .bt-rp-chev svg{transform:rotate(180deg)}
.bt-rp-members{display:grid;grid-template-rows:0fr;transition:${spring(SPRING_LIST, 'grid-template-rows')}}
.bt-rp-phase[data-open=true]>.bt-rp-members{grid-template-rows:1fr}
.bt-rp-members>div{overflow:hidden;min-height:0}
.bt-rp-member{display:flex;align-items:center;gap:8px;min-height:26px;padding:2px 6px 2px 19px;border-radius:8px}
.bt-rp-member:hover{background:var(--bt-hover)}
.bt-rp-member-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:16px}
.bt-rp-member[data-s=failed] .bt-rp-member-name{color:var(--bt-danger)}
.bt-rp-member-role{flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;line-height:12px;color:var(--bt-ink-3)}
.bt-rp-member-state{flex:none;width:58px;text-align:right;font-size:11px;line-height:16px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-rp-member-state[data-tone=bad]{color:var(--bt-danger)}
.bt-rp-member-empty{color:var(--bt-ink-3);font-size:11px;line-height:16px}
.bt-rp-more{padding:4px 6px 4px 19px;font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.bt-rp-files{display:flex;flex-direction:column;gap:6px}
.bt-rp-file{display:flex;align-items:center;gap:10px;padding:9px;border:1px solid var(--bt-line);border-radius:10px;background:var(--bt-card)}
.bt-rp-file-ico{display:flex;align-items:center;justify-content:center;flex:none;width:32px;height:32px;border-radius:8px;background:var(--bt-tag-bg);color:var(--bt-ink-2)}
.bt-rp-file-ico svg{width:16px;height:16px}
.bt-rp-file-main{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}
.bt-rp-file-name{font-size:13px;line-height:18px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-rp-file-path{font-size:11px;line-height:16px;color:var(--bt-ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:rtl;text-align:left}
.bt-rp-def{display:flex;flex-direction:column;gap:8px;margin-top:16px}
.bt-rp-kv{display:flex;gap:10px;margin:0;font-size:12px;line-height:18px}
.bt-rp-kv dt{flex:none;width:56px;color:var(--bt-ink-3)}
.bt-rp-kv dd{margin:0;flex:1;min-width:0;overflow-wrap:anywhere}
.bt-rp-code{margin:0;padding:9px 10px;max-height:360px;overflow:auto;border:.5px solid var(--bt-line);border-radius:8px;background:var(--bt-tag-bg);color:var(--bt-ink-2);font:400 11px/18px var(--bt-mono);white-space:pre-wrap;overflow-wrap:anywhere}
.bt-rp-def-foot{display:flex;gap:6px;margin-top:8px}
.bt-rp-def-foot .bt-soft,.bt-rm-acts .bt-soft{gap:5px}
.bt-rp-saved{display:flex;flex-direction:column;gap:6px}
.bt-rp-saved-row{display:flex;align-items:center;gap:8px;padding:8px 10px;border:.5px solid var(--bt-line);border-radius:10px;background:var(--bt-card)}
.bt-rp-saved-main{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.bt-rp-saved-name{font-size:12px;line-height:16px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-rp-saved-desc{font-size:11px;line-height:16px;color:var(--bt-ink-2);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.bt-rp-saved-meta{font-size:10px;line-height:14px;color:var(--bt-ink-3)}
.bt-rp-saved-hash{font-family:var(--bt-mono)}
.bt-rp-saved-acts{display:flex;align-items:center;gap:4px;flex:none}
.bt-rp-saved-hint{font-size:10px;line-height:14px;color:var(--bt-ink-3);white-space:nowrap}
/* Save workflow dialog. */
.bt-rs{width:min(440px,100%)}
.bt-rs-head{display:flex;align-items:center;gap:8px;padding:12px 12px 12px 16px;border-bottom:.5px solid var(--bt-line)}
.bt-rs-ico{display:inline-flex;color:var(--bt-ink-2)}
.bt-rs-title{margin:0;font-size:14px;line-height:18px;font-weight:600;flex:1}
.bt-rs-body{display:flex;flex-direction:column;gap:12px;padding:14px 16px 16px}
.bt-rs-field{display:flex;flex-direction:column;gap:5px}
.bt-rs-label{font-size:11px;line-height:16px;color:var(--bt-ink-2);font-weight:500}
.bt-rs-input{width:100%;box-sizing:border-box;padding:7px 10px;border:.5px solid var(--bt-line-2);border-radius:8px;background:var(--bt-card);color:var(--bt-ink);font:inherit;font-size:12px;line-height:18px}
.bt-rs-input:focus{outline:2px solid var(--bt-accent);outline-offset:-1px}
.bt-rs-area{resize:vertical;min-height:54px}
.bt-rs-hint{font-size:10px;line-height:14px;color:var(--bt-ink-3);font-family:var(--bt-mono)}
.bt-rs-note{font-family:inherit}
.bt-rs-phases{font-size:11px;line-height:16px;color:var(--bt-ink-3);padding:6px 9px;border-radius:8px;background:var(--bt-tag-bg)}
/* A budget field: the number, then its unit; empty is no limit. */
.bt-wf-budget{display:flex;align-items:center;gap:8px}
.bt-wf-budget .bt-rs-input{flex:1;min-width:0;font-variant-numeric:tabular-nums}
.bt-wf-unit{flex:none;font-size:11px;line-height:16px;color:var(--bt-ink-3)}
.bt-rs-err{margin:0;font-size:11px;line-height:16px;color:var(--bt-danger)}
.bt-rs-foot{display:flex;justify-content:flex-end;gap:6px;margin-top:4px}
.bt-rs-primary{background:var(--bt-accent);color:var(--bt-accent-ink);border-color:transparent}
.bt-rs-primary:hover:not(:disabled){opacity:.92}
.bt-rs-primary:disabled{opacity:.45;cursor:default}
/* The layer the monitor view and the run detail sit in. */
.bt-run-layer{position:fixed;inset:var(--dsh-frame-chrome-top,0px) 0 0;z-index:60;display:flex;align-items:center;justify-content:center;padding:8px;box-sizing:border-box;font-family:var(--bt-font)}
.bt-run-layer[data-leaving]{pointer-events:none}
.bt-run-layer[data-leaving]>.bt-run-dialog{animation:bt-dialog-sink .16s cubic-bezier(.4,0,1,1) forwards}
.bt-run-dialog{position:relative;display:flex;flex-direction:column;min-height:0;border:.5px solid var(--bt-line-2);border-radius:16px;background:var(--bt-main);color:var(--bt-ink);box-shadow:var(--bt-dialog-shadow);overflow:hidden;animation:bt-dialog-rise ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing},bt-veil-in .22s ease-out;font-size:13px;line-height:18px}
/* Monitor view. */
.bt-rm{width:min(1128px,100%);height:min(716px,100%)}
.bt-rm-head{flex:none;display:flex;align-items:flex-start;gap:12px;padding:16px 20px 12px}
.bt-rm-title{display:flex;flex-direction:column;gap:6px;min-width:0}
.bt-rm-acts{display:flex;align-items:center;gap:6px;margin-left:auto;flex:none}
.bt-rm-runs{flex:none;display:flex;gap:6px;padding:0 20px 10px;overflow-x:auto;scrollbar-width:none}
.bt-rm-run{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:0;border-radius:999px;background:var(--bt-hover);color:var(--bt-ink-2);font:inherit;font-size:12px;line-height:16px;white-space:nowrap;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-rm-run:hover{background:var(--bt-active)}
.bt-rm-run[aria-pressed=true]{background:var(--bt-active);color:var(--bt-ink)}
.bt-rm-run-p{color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-rm-cols{flex:1;min-height:0;overflow-x:auto;overflow-y:hidden;padding:4px 20px 12px;scrollbar-width:thin}
.bt-rm-grid{display:grid;gap:10px;height:100%;min-width:100%}
.bt-rm-col{display:flex;flex-direction:column;min-height:0;padding:10px 9px;border-radius:10px;background:color-mix(in srgb,var(--bt-card) 60%,transparent);border:.5px solid var(--bt-line)}
.bt-rm-col[data-s=pending]{background:transparent;border-style:dashed;border-color:color-mix(in srgb,var(--bt-line-2) 70%,transparent)}
.bt-rm-col-h{flex:none;display:flex;align-items:center;gap:6px;min-height:14px}
.bt-rm-count{margin-left:auto;font-size:10px;line-height:12px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-rm-col-t{flex:none;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:2px;font-size:11px;line-height:15px;font-weight:600;overflow-wrap:anywhere}
.bt-rm-col-body{flex:1;display:flex;flex-direction:column;gap:4px;min-height:0;margin-top:8px;overflow-y:auto;scrollbar-width:none}
.bt-rm-col-body::-webkit-scrollbar{display:none}
.bt-rm-wait{padding:7px 6px;font-size:10px;line-height:14px;color:var(--bt-ink-3)}
.bt-rm-agent{display:flex;align-items:center;gap:6px;min-height:30px;padding:5px 6px;border-radius:6px;background:var(--bt-card);border:.5px solid var(--bt-line)}
.bt-rm-agent[data-s=failed]{border-color:color-mix(in srgb,var(--bt-danger) 45%,var(--bt-line))}
.bt-rm-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:14px;color:var(--bt-ink-2)}
.bt-rm-state{display:flex;align-items:center;justify-content:center;flex:none;width:12px;height:12px;color:var(--bt-green)}
.bt-rm-state svg{width:12px;height:12px}
.bt-rm-live,.bt-rm-fail{width:6px;height:6px;border-radius:50%;corner-shape:round;background:var(--bt-green)}
.bt-rm-fail{background:var(--bt-danger)}
.bt-rm-foot{flex:none;display:flex;align-items:center;gap:16px;padding:10px 20px 14px;border-top:.5px solid var(--bt-line)}
.bt-rm-foot-acts{display:flex;align-items:center;gap:6px;margin-left:auto}
/* Run detail. */
.bt-rd{width:100%;height:100%;max-width:1600px}
.bt-rd-bar{flex:none;display:flex;align-items:center;gap:10px;height:56px;padding:0 12px;border-bottom:.5px solid var(--bt-line)}
.bt-rd-bar>.bt-rp-status{background:none;padding:0}
.bt-rd-id{display:flex;flex-direction:column;gap:2px;min-width:0}
.bt-rd-title{font-size:14px;line-height:18px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-rd-meta{font-size:11px;line-height:14px;color:var(--bt-ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-rd-bar-acts{display:flex;align-items:center;gap:6px;margin-left:auto;flex:none}
.bt-rd-body{flex:1;min-height:0;display:flex}
.bt-rd-rail{flex:none;width:196px;padding:10px 8px;border-right:.5px solid var(--bt-line);overflow-y:auto;scrollbar-width:thin}
.bt-rd-rail-h{padding:2px 8px 8px;font-size:10px;line-height:12px;color:var(--bt-ink-3)}
.bt-rd-item{display:flex;align-items:center;gap:7px;width:100%;height:30px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:11px;line-height:14px;text-align:left;cursor:pointer;transition:background-color .12s ease}
.bt-rd-item:hover{background:var(--bt-hover)}
.bt-rd-n{flex:none;font-size:10px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-rd-t{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-rd-c{flex:none;font-size:10px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-rd-main{flex:1;min-width:0;overflow-y:auto;padding:14px 18px 20px;scrollbar-width:thin}
.bt-rd-sum{display:flex;align-items:flex-end;gap:24px;padding:0 2px 14px;border-bottom:.5px solid var(--bt-line)}
.bt-rd-stats{display:flex;gap:24px}
.bt-rd-stat b{display:block;font-size:15px;line-height:18px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-rd-stat span{display:block;margin-top:3px;font-size:10px;line-height:12px;color:var(--bt-ink-3)}
.bt-rd-hist{display:flex;align-items:flex-end;gap:4px;height:34px;margin-left:auto}
.bt-rd-hist i{width:9px;min-height:3px;border-radius:999px;background:var(--bt-line-2)}
.bt-rd-hist i[data-s=done]{background:var(--bt-green)}
.bt-rd-hist i[data-s=active]{background:var(--bt-accent)}
.bt-rd-hist i[data-s=failed]{background:var(--bt-danger)}
.bt-rd-budget{width:176px;flex:none}
.bt-rd-budget .bt-run-budget{margin-top:0}
.bt-rd-cards{margin-top:12px}
.bt-rd-card{border:.5px solid var(--bt-line-2);border-radius:12px;background:var(--bt-card);margin-bottom:8px}
.bt-rd-card-h{display:flex;align-items:center;gap:10px;width:100%;height:44px;padding:0 12px;border:0;background:none;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}
.bt-rd-num{display:flex;align-items:center;justify-content:center;flex:none;width:22px;height:22px;border-radius:8px;background:var(--bt-bubble);color:var(--bt-ink-3);font-size:10px;font-weight:600;font-variant-numeric:tabular-nums}
.bt-rd-card[data-s=active] .bt-rd-num{background:var(--bt-accent);color:var(--bt-accent-ink)}
.bt-rd-card-t{flex:1;min-width:0;font-size:13px;line-height:16px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-rd-card-s{display:flex;align-items:center;gap:5px;flex:none;font-size:10px;line-height:12px;color:var(--bt-ink-3)}
.bt-rd-card-m{flex:none;font-size:10px;line-height:12px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-rd-card[data-open=false] .bt-rp-chev svg{transform:rotate(-90deg)}
.bt-rd-card-b{display:none;padding:0 12px 12px}
.bt-rd-card[data-open=true] .bt-rd-card-b{display:block}
.bt-rd-ticks{display:flex;flex-wrap:wrap;gap:3px;align-items:center;min-height:18px;padding:2px 0}
.bt-rd-tick{width:14px;max-width:14px;height:8px;border-radius:999px;background:var(--bt-line)}
.bt-rd-tick[data-s=done]{background:var(--bt-green)}
.bt-rd-tick[data-s=live]{background:var(--bt-accent)}
.bt-rd-tick[data-s=bad]{background:var(--bt-danger)}
.bt-rd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(224px,1fr));gap:6px;margin-top:8px}
.bt-rd-cell{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 9px;border-radius:10px;background:var(--bt-main);border:.5px solid var(--bt-line);min-width:0}
.bt-rd-cell[data-s=live]{border-color:color-mix(in srgb,var(--bt-accent) 40%,var(--bt-line))}
.bt-rd-cell[data-s=failed]{border-color:color-mix(in srgb,var(--bt-danger) 45%,var(--bt-line))}
.bt-rd-cell-main{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}
.bt-rd-cell-name{font-size:11px;line-height:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-rd-cell-role{font-size:10px;line-height:12px;color:var(--bt-ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-rd-cell-state{flex:none;font-size:10px;line-height:12px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-rd-cell-state[data-tone=bad]{color:var(--bt-danger)}
.bt-rd-none{padding:10px;font-size:12px;line-height:16px;color:var(--bt-ink-3)}
.bt-rd-outcome{margin-top:4px}
.bt-rd-foot{flex:none;display:flex;align-items:center;gap:8px;padding:9px 14px;border-top:.5px solid var(--bt-line)}
@media(max-width:760px){.bt-rd-rail{display:none}.bt-rd-sum{flex-wrap:wrap}.bt-rm-cols{padding-inline:12px}}
@media(prefers-reduced-motion:reduce){.bt-run-dialog{animation:bt-fade .12s ease-out!important}.bt-rp-members,.bt-rp-chev svg{transition:none!important}}
`
