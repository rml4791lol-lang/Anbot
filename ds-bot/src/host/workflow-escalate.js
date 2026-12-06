// The questions and holes of a running workflow, on the host side (#69). A subagent that
// calls `escalate` and a script that stops at a `hole` both wait for the Bot that ran the
// workflow: this module puts the question or the hole in that Bot's chat, wakes it through
// the ordinary delivery path, and gives it the two tools that answer and fill them. The
// engine keeps the waiting calls; this module keeps what the interface shows of them.
import { defineTool } from '@deepseek-ai/dsh-tools'

export const WORKFLOW_ANSWER_TOOL = 'workflow_answer'
export const WORKFLOW_FILL_HOLE_TOOL = 'workflow_fill_hole'
const IN_GROUP = 'Start workflows in your own chat, not in a group chat.'
const NESTED = 'A subagent cannot start a workflow.'
const STALE = 'This workflow run is no longer kept'
// A question or a hole whose run left the index is no longer waiting anywhere.
const KEPT_RUNS = 200
const output = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] }
const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
const longer = value => (typeof value === 'string' && value.trim() !== '' ? value : undefined)

export function install(rt) {
  const { ctx } = rt
  // What the interface shows of a waiting question and hole. The engine owns the wait;
  // these maps say what was asked, how it ended, and which run it belongs to.
  const questions = new Map()
  const holes = new Map()
  const trim = () => {
    while (questions.size > KEPT_RUNS * 20) questions.delete(questions.keys().next().value)
    while (holes.size > KEPT_RUNS) holes.delete(holes.keys().next().value)
  }
  const capable = name => rt.workflowEngineView?.().engine?.capabilities?.[name] === true
  const control = () => (capable('escalate') || capable('holes') ? rt.workflowEngineControl?.() : undefined)
  const entryOf = runId => (typeof runId === 'string' && runId !== '' ? rt.workflowRunEntry?.(runId) : undefined)
  const runName = entry => text(entry?.name) ?? 'workflow'
  const owned = (entry, sessionId) => entry !== undefined && rt.workflowOwnerOf?.(sessionId) === entry.botId
  const live = runId => control()?.live?.(runId) === true

  const questionView = (question) => ({
    questionId: question.questionId,
    ...(question.seq === undefined ? {} : { seq: question.seq }),
    ...(question.label === undefined ? {} : { label: question.label }),
    question: question.question,
    evidence: question.evidence,
    state: question.state,
    ...(question.answer === undefined ? {} : { answer: question.answer }),
  })
  const holeView = hole => ({ name: hole.name, prompt: hole.prompt, state: hole.state })
  const extrasOf = (entry) => {
    if (entry === undefined) return {}
    const own = [...questions.values()].filter(question => question.runId === entry.id)
    const ownHoles = [...(holes.get(entry.id)?.values() ?? [])]
    return {
      ...own.length === 0 ? {} : { questions: own.map(questionView) },
      ...ownHoles.length === 0 ? {} : { holes: ownHoles.map(holeView) },
    }
  }

  // The question as it reaches the Bot's chat: the run, the subagent, what it asks and the
  // evidence it has, so the Bot can answer without opening the run. The card is drawn from
  // `workflowQuestion`; the text is what the model reads.
  const askCard = async (entry, question) => {
    const name = runName(entry)
    const asker = text(question.label) ?? 'a subagent'
    const message = `The workflow “${name}” stopped at a question from ${asker}.\n\n`
      + `Question: ${question.question}\n\nEvidence: ${question.evidence}\n\n`
      + `Answer it with workflow_answer({ "questionId": "${question.questionId}", "answer": "..." }). If you are not sure, ask the user with ask_user first.`
    try {
      await rt.deliver?.({
        toId: entry.botId,
        sessionId: entry.sessionId,
        role: 'question',
        fromName: name,
        text: message,
        workflowQuestion: { kind: 'question', runId: entry.id, runName: name, ...questionView(question), childId: question.childId },
      })
    } catch (error) {
      rt.warn?.('ds-bot: a workflow question was not delivered: %s', error?.message ?? error)
    }
  }
  const holeCard = async (entry, hole) => {
    const name = runName(entry)
    const message = `The workflow “${name}” waits at hole “${hole.name}”.\n\n`
      + `What is missing: ${hole.prompt}\n\n`
      + `Fill it with workflow_fill_hole({ "runId": "${entry.id}", "name": "${hole.name}", "code": "..." }). The code runs where the hole is, with the scope the script passed. If you are not sure what code to write, ask the user first.`
    try {
      await rt.deliver?.({
        toId: entry.botId,
        sessionId: entry.sessionId,
        role: 'hole',
        fromName: name,
        note: hole.name,
        text: message,
        workflowHole: { kind: 'hole', runId: entry.id, runName: name, name: hole.name, prompt: hole.prompt },
      })
    } catch (error) {
      rt.warn?.('ds-bot: a workflow hole was not delivered: %s', error?.message ?? error)
    }
  }

  // A question from a child of a live run. A run the index does not keep (yet) is not
  // delivered: there is no Bot chat to put it in, and the engine's wait goes on.
  ctx.on?.('anbot-workflow/escalate', (info, payload) => {
    const runId = text(info?.id)
    const questionId = text(payload?.questionId)
    if (runId === undefined || questionId === undefined || questions.has(questionId) || capable('escalate') !== true) return
    const question = text(payload?.question)
    const evidence = text(payload?.evidence)
    if (question === undefined || evidence === undefined) return
    const entry = entryOf(runId)
    if (entry === undefined || entry.status !== 'running') return
    const record = {
      runId,
      questionId,
      childId: text(payload.childId),
      seq: Number.isSafeInteger(payload.seq) ? payload.seq : undefined,
      label: text(payload.label),
      question: longer(question),
      evidence: longer(evidence),
      state: 'waiting',
      at: Date.now(),
    }
    questions.set(questionId, record)
    trim()
    void askCard(entry, record)
  })
  ctx.on?.('anbot-workflow/escalate-settled', (_info, payload) => {
    const question = questions.get(text(payload?.questionId))
    if (question === undefined || question.state !== 'waiting') return
    question.state = payload?.outcome === 'answered' ? 'answered' : payload?.outcome === 'timeout' ? 'timeout' : 'cancelled'
  })

  // A hole of a live run. A fill the journal of the run this one continues already holds
  // is replayed without waiting: the Bot is not asked for it twice.
  ctx.on?.('anbot-workflow/hole', (info, payload) => {
    const runId = text(info?.id)
    const name = text(payload?.name)
    if (runId === undefined || name === undefined || capable('holes') !== true) return
    const entry = entryOf(runId)
    if (entry === undefined || entry.status !== 'running') return
    let runHoles = holes.get(runId)
    if (runHoles === undefined) holes.set(runId, runHoles = new Map())
    if (runHoles.has(name)) return
    const record = { runId, name, prompt: longer(payload.prompt) ?? '', state: payload.reused === true ? 'filled' : 'waiting', at: Date.now() }
    runHoles.set(name, record)
    trim()
    if (payload.reused === true) return
    void holeCard(entry, record)
  })
  ctx.on?.('anbot-workflow/hole-filled', (info, payload) => {
    const name = text(payload?.name)
    const runId = text(info?.id)
    const hole = runId === undefined || name === undefined ? undefined : holes.get(runId)?.get(name)
    if (hole !== undefined) hole.state = 'filled'
  })
  // A run that settles while a question or a hole waits leaves nothing open: the engine
  // voided the wait, and the interface says how it ended.
  ctx.on?.('workflow/end', (info) => {
    const runId = text(info?.id)
    if (runId === undefined) return
    for (const question of questions.values()) {
      if (question.runId === runId && question.state === 'waiting') question.state = 'cancelled'
    }
    for (const hole of holes.get(runId)?.values() ?? []) {
      if (hole.state === 'waiting') hole.state = 'cancelled'
    }
  })

  // What a run's views say about its questions and holes; the journal's own extras
  // (resume and reuse) stay beside them.
  const previous = rt.workflowRunExtras
  rt.workflowRunExtras = (entry, record, full) => ({ ...(previous?.(entry, record, full) ?? {}), ...extrasOf(entry) })

  // Answer a question that waits; only the Bot that ran the workflow, only a live run.
  async function answer(sessionId, args) {
    const questionId = text(args?.questionId)
    if (questionId === undefined) return 'Name the question to answer, by its id.'
    const value = typeof args?.answer === 'string' && args.answer.trim() !== '' ? args.answer : undefined
    if (value === undefined) return 'Give the answer as text.'
    const question = questions.get(questionId)
    if (question === undefined) return 'This question is no longer open.'
    const entry = entryOf(question.runId)
    if (entry === undefined) return STALE
    if (owned(entry, sessionId) !== true) return 'Only the Bot that ran this workflow can answer its questions.'
    if (question.state !== 'waiting') return 'This question is no longer open.'
    if (live(question.runId) !== true) return 'This workflow run is not live in this engine, so the question can no longer be answered.'
    try {
      if (control()?.answer?.(question.runId, questionId, value) !== true) return 'This question is no longer open.'
    } catch (error) {
      return error?.message ?? 'The question could not be answered.'
    }
    question.state = 'answered'
    question.answer = value
    return `Answered the question of subagent “${question.label ?? 'a subagent'}” in run “${runName(entry)}”. The subagent goes on with the answer.`
  }

  // Fill a hole that waits, with code that runs at the hole.
  async function fillHole(sessionId, args) {
    const runId = text(args?.runId)
    const name = text(args?.name)
    if (runId === undefined || name === undefined) return 'Name the run and the hole to fill.'
    const code = typeof args?.code === 'string' && args.code.trim() !== '' ? args.code : undefined
    if (code === undefined) return 'Give the code to run for the hole.'
    const entry = entryOf(runId)
    if (entry === undefined) return STALE
    if (owned(entry, sessionId) !== true) return 'Only the Bot that ran this workflow can fill its holes.'
    const hole = holes.get(runId)?.get(name)
    if (hole === undefined) return `“${name}” is not a hole of this run.`
    if (hole.state !== 'waiting') return `hole “${name}” is not waiting in this run.`
    if (live(runId) !== true) return 'This workflow run is not live in this engine, so the hole can no longer be filled.'
    try {
      if (control()?.fillHole?.(runId, name, code) !== true) return `hole “${name}” is not waiting in this run.`
    } catch (error) {
      return error?.message ?? 'The hole could not be filled.'
    }
    hole.state = 'filled'
    return `Filled hole “${name}” in run “${runName(entry)}”. The run goes on.`
  }

  const answerTool = defineTool({
    name: WORKFLOW_ANSWER_TOOL,
    description: 'Answer a question a subagent of your workflow run asked. The answer is its result and it goes on; ask the user first when you are not sure.',
    parameters: {
      questionId: { type: 'string', required: true, description: 'The question id from the card' },
      answer: { type: 'string', description: 'What the subagent should go on with' },
    },
    output,
    async execute(args, exec) {
      return answer(exec.agent?.session?.id ?? exec.agent?.id, args)
    },
  })
  const fillTool = defineTool({
    name: WORKFLOW_FILL_HOLE_TOOL,
    description: 'Write the missing step a workflow run waits for at a hole. The code runs where the hole is, with the scope the script passed.',
    parameters: {
      runId: { type: 'string', required: true, description: 'The run that waits' },
      name: { type: 'string', required: true, description: 'The hole as the confirmation card listed it' },
      code: { type: 'string', description: 'The code that runs in the hole\'s place' },
    },
    output,
    async execute(args, exec) {
      return fillHole(exec.agent?.session?.id ?? exec.agent?.id, args)
    },
  })

  // Answering and filling are the Bot's own work on its own run, so they do not ask the
  // user again; they stay out of groups and out of subagents, like a workflow start.
  ctx.on?.('tools/pre-execute', async (exec, next) => {
    if (exec.name !== WORKFLOW_ANSWER_TOOL && exec.name !== WORKFLOW_FILL_HOLE_TOOL) return next()
    const sessionId = exec.agent?.session?.id ?? exec.agent?.id
    if (await rt.workflowUnderBot?.(exec.agent) === true) return { kind: 'deny', reason: NESTED }
    if (rt.workflowOwned?.(sessionId) !== true) return next()
    const decision = await next()
    if (decision !== undefined && decision?.kind !== 'allow') return decision
    if (rt.workflowStartable?.(sessionId) !== true) return { kind: 'deny', reason: IN_GROUP }
    if (exec.name === WORKFLOW_ANSWER_TOOL) {
      const question = questions.get(text(exec.arguments?.questionId))
      if (question === undefined || question.state !== 'waiting') return { kind: 'deny', reason: 'This workflow run has no open question.' }
      const entry = entryOf(question.runId)
      if (entry === undefined) return { kind: 'deny', reason: `${STALE}.` }
      if (owned(entry, sessionId) !== true) return { kind: 'deny', reason: 'Only the Bot that ran this workflow can answer its questions.' }
      if (live(question.runId) !== true) return { kind: 'deny', reason: 'The workflow run is not live, so the question can no longer be answered.' }
      return undefined
    }
    const entry = entryOf(text(exec.arguments?.runId))
    if (entry === undefined) return { kind: 'deny', reason: `${STALE}.` }
    if (owned(entry, sessionId) !== true) return { kind: 'deny', reason: 'Only the Bot that ran this workflow can fill its holes.' }
    const hole = holes.get(entry.id)?.get(text(exec.arguments?.name))
    if (hole === undefined || hole.state !== 'waiting') return { kind: 'deny', reason: 'This workflow run is not waiting at that hole.' }
    if (live(entry.id) !== true) return { kind: 'deny', reason: 'The workflow run is not live, so the hole can no longer be filled.' }
    return undefined
  })

  // Each tool exists only while its capability is on: a registered schema costs context
  // on every call, and a Bot that cannot ask has nothing to answer.
  const syncTools = () => {
    const wanted = [
      ...capable('escalate') === true ? [answerTool] : [],
      ...capable('holes') === true ? [fillTool] : [],
    ]
    for (const definition of wanted) {
      if (typeof rt.addTeamTool === 'function') rt.addTeamTool(definition)
      else if (!(rt.teamTools ?? []).some(tool => tool.name === definition.name)) (rt.teamTools ??= []).push(definition)
    }
    for (const name of [WORKFLOW_ANSWER_TOOL, WORKFLOW_FILL_HOLE_TOOL]) {
      if (wanted.some(definition => definition.name === name)) continue
      if (typeof rt.removeTeamTool === 'function') rt.removeTeamTool(name)
      else {
        const at = (rt.teamTools ?? []).findIndex(tool => tool.name === name)
        if (at !== -1) rt.teamTools.splice(at, 1)
      }
    }
  }
  syncTools()
  rt.workflowEngineWatch?.(syncTools)

  Object.assign(rt, {
    workflowQuestionAnswer: (sessionId, args) => answer(sessionId, args),
    workflowHoleFill: (sessionId, args) => fillHole(sessionId, args),
    workflowQuestionsOf: runId => [...questions.values()].filter(question => question.runId === runId).map(questionView),
    workflowHolesOf: runId => [...(holes.get(runId)?.values() ?? [])].map(holeView),
  })
}
