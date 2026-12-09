// Bot proposals (design §12, #98): the user says one sentence to Anbot; Anbot's own model
// sorts out the six things and submits a draft with `propose_bot`, and a card in that chat
// shows it. Nothing is on the roster until the user agrees, and only that agree runs the
// existing create logic. A refusal creates nothing. The old roads beside it (a lead's
// `create_bot`, the user's form) stay open until the owner retires them (#115).
//
//   state.proposals: drafts keyed by id; at most PROPOSALS_MAX, a draft still waiting for
//   the user never the one that goes.
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { nameProblem } from '../../../shared/mentions.js'
import { BOT_CATEGORIES, DIRECT_CAP, DIRECT_CATEGORIES, directCountOf } from '../../../shared/left-column.js'
import { normalizeSpec, normalizeSpecPatch, orderedSpec } from '../../bot-spec/host/bot-contract.js'
import { fitSkillShortlist, readSkillShortlist } from '../../skills/host/skill-shortlist.js'
import { headOf, textOf } from '../../../host/text.js'

export const PROPOSAL_TOOLS = Object.freeze(['propose_bot', 'revise_bot_proposal'])
export const PROPOSALS_MAX = 200
export const PROPOSAL_STATES = Object.freeze(['proposed', 'created', 'dropped'])
export const PROPOSAL_TEXT_MAX = 600
export const PROPOSAL_TASK_TEXT_MAX = 300
export const PROPOSAL_NAME_MAX = 40
// The three fields of the job contract the card reads at a glance.
const GLANCE = ['domain', 'notResponsible', 'dod']
// How a change is named on the card, in the order the card shows the parts. A label is the
// card's own English key: the client translates it, so the list is checked against the
// dictionaries (test/i18n.test.js).
const SHOWN = [
  ['name', 'Name'], ['leads', 'Reports to'], ['spec.domain', 'Does'], ['spec.notResponsible', 'Does not'],
  ['spec.dod', 'What counts as done'], ['spec.inputs', 'Inputs'], ['spec.deliverables', 'Deliverables'],
  ['spec.escalation', 'Escalation'], ['spec.stopRules', 'Stop rules'], ['skills', 'Skills'],
  ['model', 'Its model'], ['why', 'Why this way'], ['firstTasks', 'First two orders'], ['workDir', 'Working folder'],
  ['ask', 'Yours to decide'],
]
export const PROPOSAL_PARTS = Object.freeze(SHOWN.map(([, label]) => label))
const own = (table, key) => (table != null && Object.hasOwn(table, key) ? table[key] : undefined)
const refusal = message => Object.assign(new Error(message), { code: 'bot/invalid' })
const stale = message => Object.assign(new Error(message), { code: 'bot/stale' })
const textField = (value, field, max = PROPOSAL_TEXT_MAX) => {
  if (typeof value !== 'string' || value.trim() === '') throw refusal(`${field} is empty`)
  const text = value.trim()
  if (text.length > max) throw refusal(`${field} is longer than ${max} characters`)
  return text
}
const flat = value => (Array.isArray(value) ? value.join('; ') : String(value ?? ''))

// What a saved team may keep of `state.proposals`: a record only whole, and never more
// than the newest `max`. A draft still waiting for the user outlives a settled one.
export function cleanProposals(value, max = PROPOSALS_MAX) {
  if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) return {}
  const kept = Object.entries(value).filter(([id, record]) => record !== null && typeof record === 'object' && !Array.isArray(record)
    && record.id === id && PROPOSAL_STATES.includes(record.state)
    && typeof record.name === 'string' && record.name.trim() !== ''
    && Array.isArray(record.leads) && record.leads.length > 0 && record.leads.every(entry => typeof entry === 'string')
    && record.spec !== null && typeof record.spec === 'object' && !Array.isArray(record.spec)
    && Array.isArray(record.firstTasks) && Array.isArray(record.skills) && Array.isArray(record.changes)
    && Number.isFinite(record.createdAt))
  const ranked = kept.sort((a, b) => Number(a[1].state === 'proposed') - Number(b[1].state === 'proposed') || a[1].createdAt - b[1].createdAt)
  return Object.fromEntries(ranked.slice(Math.max(0, ranked.length - max)))
}

// "New" (design §12.3): a Bot that came from a draft no Goal has given a task yet.
export function isNewBot(state, botId) {
  if (state?.bots?.[botId]?.createdVia !== 'proposal') return false
  const goals = []
  for (const room of Object.values(state.rooms ?? {})) {
    if (room?.goal !== undefined) goals.push(room.goal)
    if (Array.isArray(room?.pastGoals)) goals.push(...room.pastGoals)
  }
  for (const entry of Object.values(state.bots ?? {})) {
    if (Array.isArray(entry?.goals)) goals.push(...entry.goals)
  }
  return !goals.some(goal => Array.isArray(goal?.stages)
    && goal.stages.some(stage => Array.isArray(stage?.tasks) && stage.tasks.some(task => task?.botId === botId)))
}

// The user sentence this draft came from, read from the chat's events; '' when the
// Session cannot be read here.
function userSaid(exec) {
  try {
    const events = exec.agent?.session?.snapshotEvents?.() ?? []
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (event?.type !== 'user/message' || event.data?.source?.kind !== 'user') continue
      const said = textOf(event.data.content).trim()
      if (said !== '') return headOf(said, PROPOSAL_TEXT_MAX)
    }
  } catch { /* a Session that cannot be read leaves the sentence empty */ }
  return ''
}

const output = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] }

const SKILLS_PARAM = {
  type: 'array',
  description: 'At most 5 skills, each as { name, purpose }, with names as list_bot_skills shows them. Leave out for none.',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: {
      name: { type: 'string', required: true, description: 'Skill name as the catalog lists it' },
      purpose: { type: 'string', required: true, description: 'One line saying when to use it' },
    },
  },
}
const SPEC_FIELD = description => ({ description, oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] })
const SPEC_PARAM = patching => ({
  type: 'object',
  additionalProperties: false,
  description: `The job contract. Each field is text or a list of short lines.${patching ? ' Send only the fields that change; an empty string clears a field.' : ' domain, notResponsible and dod are required: they are what the card shows at a glance.'}`,
  properties: {
    domain: SPEC_FIELD('What this Bot is responsible for'),
    notResponsible: SPEC_FIELD('What this Bot does not do, and who does it instead'),
    inputs: SPEC_FIELD('What it must receive before it starts'),
    deliverables: SPEC_FIELD('What it hands back, and in what form'),
    dod: SPEC_FIELD('The acceptance standard for this job'),
    escalation: SPEC_FIELD('When it hands the work back to the user'),
    stopRules: SPEC_FIELD('When it stops working'),
  },
})
const FIRST_TASKS_PARAM = patching => ({
  type: 'array',
  ...(patching ? {} : { required: true }),
  description: 'Exactly two work orders the new Bot starts from, each saying what counts as done and where the evidence comes from.',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: {
      task: { type: 'string', required: true, description: 'What to do' },
      done: { type: 'string', required: true, description: 'What counts as done' },
      evidence: { type: 'string', required: true, description: 'Where the evidence comes from' },
    },
  },
})
const ASK_PARAM = patching => ({
  type: 'object',
  additionalProperties: false,
  description: `At most one thing that only the user can decide: a local agent, a new lead, money or an outside account, or what you are unsure about. The card asks it, and the user's Agree is the answer.${patching ? ' null removes it.' : ' Leave it out when there is none.'}`,
  properties: {
    what: { type: 'string', required: true, description: 'The one thing the user decides' },
    value: { type: 'string', required: true, description: 'What you propose for it' },
  },
})

export function install(rt) {
  const { state } = rt

  const anbotId = () => state.mainBotIds[0]
  const proposals = () => (state.proposals ??= {})
  // Anbot's own chat with the user: a part of the first Main Bot's chat, not a group
  // round and not a background task.
  const seatProblem = (id) => {
    if (rt.taskOwners?.has(id) === true) return 'A background task cannot propose a Bot; do it in your own chat with the user.'
    if (rt.groupOwners?.has(id)) return 'Propose a Bot in your own chat with the user, not in a group chat.'
    if (rt.chatOwners?.get(id) !== anbotId()) return 'Propose a Bot in your own chat with the user.'
    return undefined
  }
  rt.anbotOwnChat = id => seatProblem(id) === undefined

  // A name is taken by a Bot still on the roster (an archived one keeps its record, so its
  // name too: #115, decision 37) or by a draft still waiting for the user.
  const nameTaken = (name, exceptId) => rt.findBot(name) !== undefined
    || Object.values(proposals()).some(record => record.id !== exceptId && record.state === 'proposed' && record.name.toLowerCase() === name.toLowerCase())

  const cleanName = (value) => {
    const name = textField(value, 'name', PROPOSAL_NAME_MAX)
    const problem = nameProblem(name)
    if (problem !== undefined) throw refusal(problem)
    return name
  }
  // The name a Bot gets when nobody gave one: the form's own default, in the interface
  // language, numbered while it is taken (#115, decision 24: no name library is invented).
  const defaultName = () => {
    const base = String(rt.uiLanguage?.() ?? '').toLowerCase().startsWith('zh') ? '新 Bot' : 'New Bot'
    let name = base
    for (let index = 2; nameTaken(name); index += 1) name = `${base} ${index}`
    return name
  }

  const cleanLeads = (value) => {
    if (!Array.isArray(value) || value.length === 0) throw refusal('leads is required: the Main Bot or Bots that own it, the first owning it')
    const ids = []
    for (const entry of value) {
      if (typeof entry !== 'string' || entry.trim() === '') throw refusal('leads must list Main Bot names or ids, as list_bots shows them')
      const raw = entry.trim()
      const bot = rt.findBot(raw)
      if (bot === undefined) throw refusal(`No Bot is called "${raw}". Team: ${Object.values(state.bots).map(entry => entry.name).join(', ')}`)
      if (!rt.isMain(bot.id)) throw refusal(`${bot.name} is not a Main Bot, so it cannot own a Bot`)
      if (!ids.includes(bot.id)) ids.push(bot.id)
    }
    return ids
  }

  const cleanTasks = (value) => {
    if (!Array.isArray(value) || value.length !== 2) throw refusal('first_tasks must be exactly two work orders, each with task, done and evidence')
    return value.map((entry, index) => {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw refusal(`first_tasks[${index}] must be an object with task, done and evidence`)
      const field = key => textField(entry[key], `first_tasks[${index}].${key}`, PROPOSAL_TASK_TEXT_MAX)
      return { task: field('task'), done: field('done'), evidence: field('evidence') }
    })
  }

  const cleanAsk = (value) => {
    if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) throw refusal('ask must be one { what, value } question')
    return { what: textField(value.what, 'ask.what'), value: textField(value.value, 'ask.value') }
  }

  const cleanCategory = (value) => {
    if (value === undefined || value === '') return undefined
    if (!BOT_CATEGORIES.includes(value)) throw refusal('category must be research, thinking or industry')
    return value
  }

  // Anbot leads a professional Bot directly only when it is research or thinking and
  // there is room under the cap (design §10.2).
  const checkDirect = (candidate) => {
    if (!(candidate.leads.length === 1 && candidate.leads[0] === anbotId())) {
      delete candidate.category
      return
    }
    const category = BOT_CATEGORIES.includes(candidate.category) ? candidate.category : 'industry'
    if (!DIRECT_CATEGORIES.includes(category)) throw refusal(`Anbot leads only research and thinking Bots directly; give ${candidate.name} a lead with leads, or set category to research or thinking.`)
    if (directCountOf(state) >= DIRECT_CAP) throw refusal(`Anbot already leads ${DIRECT_CAP} professional Bots directly; give ${candidate.name} another lead with leads.`)
    candidate.category = category
  }

  // The model is the user's call alone when it is a local agent (design §12.5): it must
  // be the one thing the card asks for.
  const checkModel = (candidate) => {
    if (candidate.model !== undefined && rt.isLocalAgentRef?.(candidate.model) === true && candidate.ask === undefined) {
      throw refusal('Using a local agent is the user\'s to decide: put that one choice in ask, and the user\'s Agree on the card approves it.')
    }
  }

  const checkCandidate = async (candidate, exceptId, { modelNamed = true } = {}) => {
    if (nameTaken(candidate.name, exceptId)) throw refusal(`A Bot named ${candidate.name} is already on the team. Give it another name.`)
    if (modelNamed) checkModel(candidate)
    checkDirect(candidate)
  }

  // The fields a draft is made of, from the tool's arguments. A full read (a new draft)
  // requires what the card reads at a glance; a patch reads only the fields it names,
  // against `base`, the draft it changes. A name may be left out: the draft then takes
  // the usual default one.
  const read = async (args, { patch = false, base } = {}) => {
    const has = key => Object.hasOwn(args, key)
    const blank = value => value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
    const candidate = {}
    if (has('name') && !blank(args.name)) candidate.name = cleanName(args.name)
    if (has('role')) candidate.role = blank(args.role) ? undefined : textField(args.role, 'role', 24)
    if (!patch || has('leads')) candidate.leads = cleanLeads(args.leads)
    if (!patch || has('spec')) candidate.spec = orderedSpec(normalizeSpec(args.spec) ?? {})
    if (!patch || has('why')) candidate.why = textField(args.why, 'why')
    if (!patch || has('first_tasks')) candidate.firstTasks = cleanTasks(args.first_tasks)
    if (has('work_dir')) candidate.workDir = blank(args.work_dir) ? undefined : await rt.cleanWorkDir(args.work_dir)
    // No skills means no shortlist at all: an empty shortlist would hide every skill.
    // The names are checked against the live catalog here, in the Bot's own folder, so
    // Agree is never the moment a wrong name comes out.
    if (!patch || has('skills')) {
      const list = blank(args.skills) ? [] : readSkillShortlist(args.skills)
      const where = { cwd: candidate.workDir ?? base?.workDir, label: candidate.name ?? base?.name ?? 'the new Bot' }
      candidate.skills = list.length === 0 ? [] : await (rt.validateSkillShortlist?.(list, where) ?? fitSkillShortlist(list).list)
    }
    if (has('model')) candidate.model = blank(args.model) ? undefined : await rt.resolveModel(String(args.model).trim())
    if (has('ask')) candidate.ask = blank(args.ask) ? undefined : cleanAsk(args.ask)
    if (has('category')) candidate.category = blank(args.category) ? undefined : cleanCategory(args.category)
    return candidate
  }

  const settleSpec = (spec) => {
    if (spec === undefined || Object.keys(spec).length === 0) throw refusal('spec is required: the job contract in its seven fields')
    for (const field of GLANCE) if (spec[field] === undefined) throw refusal(`spec.${field} is empty`)
    return spec
  }

  async function proposeBot(args, { sessionId, callId, said }) {
    const candidate = await read(args)
    if (candidate.name === undefined) candidate.name = defaultName()
    candidate.spec = settleSpec(candidate.spec)
    await checkCandidate(candidate)
    const now = Date.now()
    const record = {
      id: `proposal-${randomUUID()}`,
      state: 'proposed',
      name: candidate.name,
      ...(candidate.role === undefined ? {} : { role: candidate.role }),
      leads: candidate.leads,
      spec: candidate.spec,
      why: candidate.why,
      firstTasks: candidate.firstTasks,
      skills: candidate.skills,
      ...(candidate.model === undefined ? {} : { model: candidate.model }),
      ...(candidate.workDir === undefined ? {} : { workDir: candidate.workDir }),
      ...(candidate.ask === undefined ? {} : { ask: candidate.ask }),
      ...(candidate.category === undefined ? {} : { category: candidate.category }),
      changes: [],
      from: String(said ?? '').slice(0, PROPOSAL_TEXT_MAX),
      by: anbotId(),
      sessionId,
      ...(typeof callId === 'string' && callId !== '' ? { callId } : {}),
      createdAt: now,
      updatedAt: now,
    }
    const table = proposals()
    table[record.id] = record
    state.proposals = cleanProposals(table)
    await rt.save()
    return own(state.proposals, record.id)
  }

  // The drafts still waiting in one chat, newest first. Two made in the same millisecond
  // keep their insertion order, the later one first.
  const openIn = sessionId => Object.values(proposals())
    .filter(record => record.state === 'proposed' && record.sessionId === sessionId)
    .reverse()
    .sort((a, b) => b.createdAt - a.createdAt)

  // A revision sent from an older card names its Bot in quotes; one sent without a name
  // means the newest draft of the chat.
  const targetOf = (id, sessionId, said) => {
    if (id !== undefined) {
      const record = own(proposals(), id)
      if (record === undefined) throw refusal('No proposal has that id; propose the Bot again from the user\'s sentence.')
      return record
    }
    const open = openIn(sessionId)
    if (open.length === 0) throw refusal('There is no proposed Bot to change in this chat.')
    const quoted = [...String(said ?? '').matchAll(/"([^"\n]{1,40})"|[「“]([^「」“”\n]{1,40})[」”]/gu)]
      .map(match => (match[1] ?? match[2] ?? '').trim()).filter(Boolean)
    const named = open.filter(record => quoted.includes(record.name))
    return named.length === 1 ? named[0] : open[0]
  }

  const valueAt = (record, path) => path.split('.').reduce((value, key) => value?.[key], record)
  const shown = (path, value) => {
    if (value === undefined || value === null) return '—'
    if (path === 'leads') return value.map(id => rt.botOf(id)?.name ?? id).join(', ') || '—'
    if (path === 'skills') return value.map(skill => skill.name).join(', ') || '—'
    if (path === 'firstTasks') return value.map(task => task.task).join(' / ')
    if (path === 'ask') return `${value.what}: ${value.value}`
    return typeof value === 'object' ? flat(value) : String(value)
  }

  async function reviseProposal({ id, args, sessionId, said }) {
    const record = targetOf(id, sessionId, said)
    if (record.state !== 'proposed') throw refusal(`Proposal ${record.id} is ${record.state}; only a proposed one can change.`)
    if (agreeing.has(record.id)) throw refusal(`Agree is creating ${record.name} right now; wait for that to finish.`)
    const patch = await read(args, { patch: true, base: record })
    const next = {
      ...record,
      leads: patch.leads ?? record.leads,
      firstTasks: patch.firstTasks ?? record.firstTasks,
      skills: patch.skills ?? record.skills,
      spec: settleSpec(orderedSpec({ ...record.spec, ...normalizeSpecPatch(args.spec ?? {}) })),
    }
    // A cleared field leaves the draft: a model of its own, a folder, the question.
    for (const key of ['name', 'role', 'why', 'model', 'workDir', 'ask', 'category']) {
      if (!Object.hasOwn(patch, key)) continue
      if (patch[key] === undefined) delete next[key]
      else next[key] = patch[key]
    }
    await checkCandidate(next, record.id, { modelNamed: Object.hasOwn(patch, 'model') })
    const before = record.name
    const changes = SHOWN
      .map(([path, field]) => ({ field, from: shown(path, valueAt(record, path)), to: shown(path, valueAt(next, path)) }))
      .filter(change => change.from !== change.to)
    // The record keeps the changes of its last real revision; the caller is told what this one did.
    if (changes.length === 0) return { record, changes }
    for (const key of ['name', 'role', 'leads', 'spec', 'why', 'firstTasks', 'skills', 'model', 'workDir', 'ask', 'category']) {
      if (next[key] === undefined) delete record[key]
      else record[key] = next[key]
    }
    // A new name is what clears a taken one; another change leaves that fact as it was.
    if (record.name !== before) delete record.conflict
    record.changes = changes
    record.updatedAt = Date.now()
    await rt.save()
    return { record, changes }
  }

  // The greeting's first context: the user's own sentence, and the two orders the user
  // agreed to. They are handed over by the lead or the user; Agree starts no work.
  const briefOf = (record) => [
    record.from,
    '',
    'The user agreed these are your first two orders. Wait until your lead or the user hands one to you:',
    ...record.firstTasks.map((task, index) => `${index + 1}. ${task.task} (done when: ${task.done}; evidence: ${task.evidence})`),
  ].join('\n')
  const lineOf = value => (Array.isArray(value) ? value.join('\n') : String(value ?? ''))

  // One create per draft, however often Agree is pressed.
  const agreeing = new Map()
  async function doAgree(id) {
    await rt.load()
    const record = own(proposals(), id)
    if (record === undefined) throw Object.assign(new Error('Unknown proposal'), { code: 'bot/not-found' })
    if (record.state === 'created') return record
    if (record.state !== 'proposed') throw stale(`Proposal ${id} was ${record.state}; nothing was created.`)
    if (nameTaken(record.name, record.id)) {
      record.conflict = 'name'
      record.updatedAt = Date.now()
      await rt.save()
      return record
    }
    // Design §12.3: without a model of its own the Bot runs on what its first lead runs
    // on; a lead on a local agent hands nothing down, since that is the user's choice.
    const lead = rt.botOf(record.leads[0])
    const inherited = lead?.appliedModel ?? lead?.model
    const model = record.model ?? (inherited !== undefined && rt.isLocalAgentRef?.(inherited) !== true ? inherited : undefined)
    let bot
    try {
      bot = await rt.createBot({
        name: record.name,
        role: record.role ?? headOf(lineOf(record.spec.domain), 24),
        instructions: [lineOf(record.spec.domain), lineOf(record.spec.notResponsible)].filter(Boolean).join('\n\n'),
        brief: briefOf(record),
        model,
        workDir: record.workDir,
        skillShortlist: record.skills.length > 0 ? record.skills : undefined,
        spec: record.spec,
        ...(record.category === undefined ? {} : { category: record.category }),
        managers: record.leads,
        createdBy: anbotId(),
        createdVia: 'proposal',
      }, anbotId())
    } catch (error) {
      if (/A Bot named .+ already exists/u.test(String(error?.message ?? ''))) {
        record.conflict = 'name'
        record.updatedAt = Date.now()
        await rt.save()
        return record
      }
      throw error
    }
    record.state = 'created'
    record.botId = bot.id
    delete record.conflict
    record.updatedAt = Date.now()
    await rt.save()
    return record
  }
  function agreeProposal(id) {
    if (agreeing.has(id)) return agreeing.get(id)
    const run = doAgree(id).finally(() => agreeing.delete(id))
    agreeing.set(id, run)
    return run
  }

  async function dropProposal(id) {
    await rt.load()
    const record = own(proposals(), id)
    if (record === undefined) throw Object.assign(new Error('Unknown proposal'), { code: 'bot/not-found' })
    if (agreeing.has(id)) throw stale(`Agree is creating ${record.name} right now; wait for that to finish.`)
    if (record.state === 'created') throw stale(`Proposal ${id} already became ${rt.botOf(record.botId)?.name ?? 'a Bot'}; it cannot be dropped.`)
    if (record.state !== 'dropped') {
      record.state = 'dropped'
      delete record.conflict
      record.updatedAt = Date.now()
      await rt.save()
    }
    return record
  }

  const copy = record => ({
    ...record,
    leads: [...record.leads],
    spec: { ...record.spec },
    firstTasks: record.firstTasks.map(task => ({ ...task })),
    skills: record.skills.map(skill => ({ ...skill })),
    changes: record.changes.map(change => ({ ...change })),
    ...(record.ask === undefined ? {} : { ask: { ...record.ask } }),
  })
  const proposalsView = () => Object.fromEntries(Object.entries(proposals()).map(([id, record]) => [id, copy(record)]))

  const ANBOT_ONLY = 'Only Anbot proposes Bots. Send the need to Anbot; it prepares the draft and the user agrees on the card.'
  const seat = (exec, verb) => {
    const self = rt.selfOf(exec.agent?.id)
    if (self !== anbotId()) return verb === 'revise' ? 'Only Anbot revises a draft; the user changes it on the card.' : ANBOT_ONLY
    const problem = seatProblem(exec.agent?.id)
    if (problem !== undefined) return `${verb === 'revise' ? 'Not revised' : 'Not proposed'}: ${problem}`
    if (rt.readOnly?.() !== undefined) return `${verb === 'revise' ? 'Not revised' : 'Not proposed'}: ${rt.readOnly()}`
    return undefined
  }
  const leadNames = record => record.leads.map(id => rt.botOf(id)?.name ?? id).join(', ')

  rt.teamTools.push(defineTool({
    name: 'propose_bot',
    description: 'Anbot only, in your own chat with the user. Turn the user\'s one-sentence request for a Bot into a draft and put its card in this chat. Check list_bots first: if a Bot on the team can do the job, delegate to it instead of proposing a new one. The user alone creates it, by agreeing on the card: do not call create_bot for a request that came in words. Sort out everything else yourself and ask at most one question, through ask: only a local agent, a new lead, money or an outside account are the user\'s to decide, and a new lead needs its own request. Write the job contract in the user\'s language.',
    parameters: {
      name: { type: 'string', description: `Display name, at most ${PROPOSAL_NAME_MAX} characters. The name the user gave; leave it out when they gave none and the Bot gets the usual default name.` },
      role: { type: 'string', description: 'Role label shown under the name, two to four characters in the user\'s language. Left out, the job stands in for it.' },
      leads: { type: 'array', items: { type: 'string' }, required: true, description: 'The Main Bot or Bots that own it, by exact name from list_bots; the first owns it and the others co-manage it. Name Anbot itself, alone, only for a research or thinking Bot it leads directly.' },
      spec: { ...SPEC_PARAM(false), required: true },
      why: { type: 'string', required: true, description: 'Why this Bot and this setup, in a sentence or two the user can read on the card' },
      first_tasks: FIRST_TASKS_PARAM(false),
      skills: SKILLS_PARAM,
      model: { type: 'string', description: 'Only when the user names a model or a local agent, as list_bot_models shows it. Left out, the Bot runs on what its first lead runs on.' },
      work_dir: { type: 'string', description: 'Full path of a folder that exists. Only when the job needs a working folder of its own: the card asks the user, and Agree approves it.' },
      ask: ASK_PARAM(false),
      category: { type: 'string', enum: [...BOT_CATEGORIES], description: 'Only for a Bot Anbot leads directly: research or thinking.' },
    },
    output,
    async execute(args, exec) {
      await rt.load()
      const refused = seat(exec, 'propose')
      if (refused !== undefined) return refused
      try {
        const record = await proposeBot(args, { sessionId: exec.agent.id, callId: exec.callId, said: userSaid(exec) })
        return `Proposed ${record.name} under ${leadNames(record)} as proposal ${record.id}. The card is in the chat; the Bot is created only when the user agrees.`
      } catch (error) {
        return `Not proposed: ${error.message}`
      }
    },
  }))

  rt.teamTools.push(defineTool({
    name: 'revise_bot_proposal',
    description: 'Anbot only, in your own chat with the user. Change a draft that still waits for the user, from what the user said on its card. Send only the fields that change; it creates nothing, the user still agrees. A message from the card reads "<part>: <new text>" in the user\'s language, or the user\'s own sentence: name, leads (归谁管), spec.domain (做什么), spec.notResponsible (不做什么), spec.dod (怎么算做好), skills, model, why, first_tasks, work_dir or ask. Leave id out for the newest draft of this chat.',
    parameters: {
      id: { type: 'string', description: 'The proposal id from propose_bot. Leave it out for the newest proposed Bot in this chat.' },
      name: { type: 'string', description: 'New name' },
      role: { type: 'string', description: 'New role label' },
      leads: { type: 'array', items: { type: 'string' }, description: 'New leads: the whole list, by name; the first owns it' },
      spec: SPEC_PARAM(true),
      why: { type: 'string', description: 'New reason for the card' },
      first_tasks: FIRST_TASKS_PARAM(true),
      skills: { ...SKILLS_PARAM, description: 'The replacement skills, at most 5; an empty list means none' },
      model: { type: 'string', description: 'New model or local agent ref; an empty string returns to what its first lead runs on' },
      work_dir: { type: 'string', description: 'New working folder; an empty string removes it' },
      ask: ASK_PARAM(true),
      category: { type: 'string', enum: [...BOT_CATEGORIES], description: 'New fixed category, for a Bot Anbot leads directly' },
    },
    output,
    async execute(args, exec) {
      await rt.load()
      const refused = seat(exec, 'revise')
      if (refused !== undefined) return refused
      const id = typeof args.id === 'string' && args.id.trim() !== '' ? args.id.trim() : undefined
      try {
        const { record, changes } = await reviseProposal({ id, args, sessionId: exec.agent.id, said: userSaid(exec) })
        const what = changes.map(change => `${change.field}: ${change.from} → ${change.to}`).join('; ')
        return `Revised proposal ${record.id}. ${what === '' ? 'Nothing changed.' : `${what}. The card shows it.`}`
      } catch (error) {
        return `Not revised: ${error.message}`
      }
    },
  }))

  Object.assign(rt, { agreeProposal, dropProposal, proposalsView, isNewBot: botId => isNewBot(state, botId) })
}
