import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  SIGNED_UPDATE, anbotOf, clusterFindings, complaintKind, continueAfterQuota, dispatchText,
  fitSideRequest, isQuotaFailure, issueText, pickFallbackRoute, professionalForRepair, quotaResetAt, repairOwner,
  releaseStuckEntry, repairPlan, routeIsHeld, stuckReason,
} from '../src/features/self-repair/host/self-repair.js'
import { install } from '../src/features/self-repair/host/self-repair.js'

const CATALOG = [
  { ref: 'glm/glm-4.6', provider: 'glm', id: 'glm-4.6' },
  { ref: 'relay/deepseek-v4.1-flash', provider: 'relay', id: 'deepseek-v4.1-flash' },
  { ref: 'local-cli/default', provider: 'local-cli', id: 'default', local: true },
]

test('a weekly quota failure holds the route through the reset day and picks another provider', () => {
  const now = Date.parse('2026-12-09T08:00:00Z')
  const failure = { status: 429, code: 'RATE_LIMIT', message: 'GLM weekly quota exceeded, resets 2026-12-14' }
  assert.equal(isQuotaFailure(failure), true)
  assert.equal(isQuotaFailure({ code: 'AUTH', message: 'bad key' }), false)
  const until = quotaResetAt(failure.message, now)
  assert.equal(until, Date.parse('2026-12-15T00:00:00Z'))
  const holds = { 'glm/glm-4.6': until }
  assert.equal(routeIsHeld(holds, 'glm/glm-4.6', now), true)
  assert.equal(pickFallbackRoute(CATALOG, { avoid: 'glm/glm-4.6', holds, now, prefer: 'glm/glm-4.6' }), 'relay/deepseek-v4.1-flash')
  assert.equal(pickFallbackRoute(CATALOG, { avoid: 'glm/glm-4.6', holds, now, prefer: 'relay/deepseek-v4.1-flash' }), 'relay/deepseek-v4.1-flash')
})

test('an oversized side request is cut under the window', () => {
  const prompt = `Trigger: failure\n${'x'.repeat(7_000_000)}`
  const fitted = fitSideRequest({ system: 'You are the advisor.', prompt, windowTokens: 750_000 })
  assert.equal(fitted.shrunk, true)
  assert.ok(fitted.before > 1_600_000)
  assert.ok(fitted.estimated <= fitted.budget)
  assert.ok(fitted.budget <= 150_000)
  assert.match(fitted.prompt, /Trigger: failure/)
  assert.match(fitted.prompt, /cut to fit the window/)
  const small = fitSideRequest({ system: 'short', prompt: 'hello', windowTokens: 750_000 })
  assert.equal(small.shrunk, false)
  assert.equal(small.prompt, 'hello')
})

test('a turn still marked in flight long after it went idle is cleared once', () => {
  const now = Date.parse('2026-12-09T10:00:00Z')
  const since = now - 3 * 60 * 60 * 1000
  const entry = { turn: 4, since, lastEventAt: since, step: 'working', calls: new Map() }
  assert.equal(stuckReason(entry, { now, running: true, quietMs: 15 * 60 * 1000 }), 'quiet')
  assert.equal(stuckReason(entry, { now, running: false }), 'idle')
  assert.equal(stuckReason({ turn: 4, since: now - 1000 }, { now, running: false }), undefined)
  assert.equal(releaseStuckEntry(entry), true)
  assert.equal(entry.turn, undefined)
  assert.equal(entry.step, undefined)
  assert.equal(releaseStuckEntry(entry), false)
})

test('repeated failures become a dispatch, and a team with no professional Bot prepares an issue', () => {
  const now = Date.parse('2026-12-09T10:00:00Z')
  const entries = [
    { time: now - 1000, level: 'error', source: 'model', code: 'QUOTA', status: 429, text: 'weekly quota' },
    { time: now - 500, level: 'warn', source: 'user', code: 'QUOTA', text: '又 429 了' },
    { time: now - 400, level: 'error', source: 'host', code: 'PANEL', text: 'the review could not be closed' },
    { time: now - 200, level: 'warn', source: 'user', code: 'COMPLAINT', text: '右边关不掉' },
  ]
  const findings = clusterFindings(entries, { now })
  const quota = findings.find(finding => finding.kind === 'route')
  const code = findings.find(finding => finding.kind === 'code')
  assert.equal(quota.count, 2)
  assert.deepEqual(repairPlan(quota, { professionals: 1, fallback: true }), { action: 'fallback', reason: 'quota' })
  assert.equal(repairPlan(code, { professionals: 1, leads: 1 }).action, 'dispatch')
  assert.equal(repairPlan(code, { professionals: 1, leads: 0 }).action, 'need-lead')
  assert.equal(repairPlan(code, { professionals: 0, leads: 1 }).action, 'issue')
  assert.equal(complaintKind('这个面板关不掉'), 'code')
  assert.equal(complaintKind('hello'), undefined)
})

test('Anbot hands code work to 编制官, and 编制官 does not tell the user', () => {
  const state = {
    mainBotIds: ['anbot', 'other', 'clerk'],
    bots: {
      anbot: { id: 'anbot', name: 'Anbot' },
      other: { id: 'other', name: '行业', role: '负责人' },
      clerk: { id: 'clerk', name: '编制官', role: '编制' },
    },
  }
  assert.equal(anbotOf(state), 'anbot')
  assert.equal(repairOwner(state).id, 'clerk')
  assert.equal(repairOwner({ mainBotIds: ['anbot', 'other'], bots: state.bots }).id, 'other')
  assert.equal(repairOwner({ mainBotIds: ['anbot'], bots: state.bots }), undefined)
  const engineer = professionalForRepair([
    { id: 'writer', name: 'Writer', tier: 'professional', role: '文案' },
    { id: 'eng', name: '工程师', tier: 'professional', role: '工程' },
    { id: 'lead', name: 'Lead', tier: 'lead' },
  ])
  assert.equal(engineer.id, 'eng')
  const finding = { count: 2, text: 'the review could not be closed' }
  const text = dispatchText(finding, state.bots.clerk, engineer)
  assert.match(text, /do not edit files/i)
  assert.match(text, /Hand it to 编制官 \(clerk\)/)
  assert.match(text, /delegate_work it to 工程师 \(eng\)/)
  assert.match(text, /They do not tell the user/)
  assert.match(text, /When that report is back/)
  assert.match(text, /rml4791lol-lang\/Anbot/)
  assert.match(text, /plain Chinese/)
  assert.match(text, /dry_run true/)
  assert.match(text, /ad-hoc build is not allowed/)
  assert.match(issueText(finding), /prepare_anbot_issue/)
  assert.equal(SIGNED_UPDATE.publicRelease, false)
  assert.equal(SIGNED_UPDATE.adHoc, false)
  assert.equal(SIGNED_UPDATE.askBeforeDispatch, true)
  assert.equal(SIGNED_UPDATE.identity, 'Anbot macOS Code Signing')
})

test('a quota failure records a hold and names the working route without changing the saved model', async () => {
  const notes = []
  const state = { prefs: {}, bots: { ant: { id: 'ant', name: 'Antbot', model: 'glm/glm-4.6' } } }
  const rt = {
    state,
    selfOf: () => 'ant',
    botOf: id => state.bots[id],
    catalog: async () => CATALOG,
    noteFailure: entry => notes.push(entry),
    save: async () => {},
  }
  const plan = await continueAfterQuota(rt, {
    sessionId: 'chat',
    provider: 'glm',
    model: 'glm-4.6',
    failure: { status: 429, message: 'resets 2026-12-14' },
    now: Date.parse('2026-12-09T08:00:00Z'),
  })
  assert.equal(plan.continued, true)
  assert.equal(plan.fallback, 'relay/deepseek-v4.1-flash')
  assert.equal(state.bots.ant.model, 'glm/glm-4.6')
  assert.equal(routeIsHeld(state.routeHolds, 'glm/glm-4.6', Date.parse('2026-12-09T08:00:00Z')), true)
  assert.equal(notes[0].code, 'QUOTA')
  assert.match(notes[0].text, /saved model is unchanged/)
})

test('a scan clears a turn that stayed in flight after the Bot went idle', async () => {
  const notes = []
  const followed = []
  const since = Date.now() - 2 * 60 * 60 * 1000
  const entry = { turn: 3, since, lastEventAt: since, step: 'working' }
  const agent = { status: 'idle', followup: message => followed.push(message) }
  const state = { prefs: {}, bots: { ant: { id: 'ant', name: 'Antbot' } }, mainBotIds: ['ant'] }
  const rt = {
    ctx: { on() {}, effect() {} },
    state,
    live: new Map([['chat', entry]]),
    selfOf: () => 'ant',
    botOf: id => state.bots[id],
    isBotSession: () => true,
    isProfessionalBot: () => false,
    agentOf: () => agent,
    noteFailure: item => notes.push(item),
    diagnostics: { entries: async () => [] },
    readOnly: () => undefined,
  }
  install(rt)
  await rt.selfRepairTick()
  assert.equal(entry.turn, undefined)
  assert.equal(entry.step, undefined)
  assert.equal(notes[0].code, 'STUCK_TURN')
  assert.equal(followed.length, 1)
  assert.match(followed[0].content[0].text, /plain Chinese/)
  await rt.selfRepairTick()
  assert.equal(notes.length, 1)
})

test('the quota listener waits until the turn ends, then continues on the fallback', async () => {
  const followed = []
  const selected = []
  const agent = {
    id: 'chat',
    status: 'idle',
    model: { current: () => ({ provider: 'glm', model: 'glm-4.6' }), select: route => selected.push(route) },
    followup: message => followed.push(message),
    session: { id: 'chat' },
  }
  const handlers = {}
  const ctx = {
    on: (name, fn) => { handlers[name] = fn },
    effect: () => {},
  }
  const state = { prefs: {}, bots: { ant: { id: 'ant', name: 'Antbot', model: 'glm/glm-4.6' } }, mainBotIds: ['ant'] }
  const rt = {
    ctx, state,
    selfOf: () => 'ant',
    botOf: id => state.bots[id],
    isBotSession: () => true,
    catalog: async () => CATALOG,
    agentOf: () => agent,
    noteFailure: () => {},
    save: async () => {},
  }
  install(rt)
  const next = async () => undefined
  const failure = { status: 429, code: 'QUOTA', message: 'weekly quota resets 2026-12-14' }
  assert.equal(await handlers['agent/request-error']({ agent, failure, provider: 'glm', model: 'glm-4.6', signal: { aborted: false } }, next), undefined)
  assert.equal(selected.length, 0, 'the in-flight step cannot change models')
  handlers['session/event']({ id: 'chat' }, { type: 'turn/end', data: { reason: { kind: 'error' } } })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(selected, [{ provider: 'relay', model: 'deepseek-v4.1-flash' }])
  assert.equal(followed.length, 1)
  assert.match(followed[0].content[0].text, /plain Chinese/)
  assert.match(followed[0].content[0].text, /relay\/deepseek-v4.1-flash/)
})

test('a repeated code problem wakes Anbot, who hands it to 编制官', async () => {
  const followed = []
  const now = Date.now()
  const state = {
    prefs: {},
    mainBotIds: ['anbot', 'clerk'],
    bots: {
      anbot: { id: 'anbot', name: 'Anbot', sessionId: 'anbot-chat' },
      clerk: { id: 'clerk', name: '编制官', role: '编制', sessionId: 'clerk-chat' },
      eng: { id: 'eng', name: '工程师', role: '工程', sessionId: 'eng-chat' },
    },
  }
  const agents = {
    'anbot-chat': { status: 'idle', followup: message => followed.push({ who: 'anbot', message }) },
    'clerk-chat': { status: 'idle', followup: message => followed.push({ who: 'clerk', message }) },
  }
  const rt = {
    ctx: { on() {}, effect() {} },
    state,
    live: new Map(),
    selfOf: id => id,
    botOf: id => state.bots[id],
    chatOf: id => state.bots[id]?.sessionId,
    isBotSession: () => true,
    isProfessionalBot: id => id === 'eng',
    resolveAgent: async id => agents[id],
    noteFailure: () => {},
    diagnostics: { entries: async () => [
      { time: now - 1000, level: 'warn', source: 'user', code: 'COMPLAINT', text: '右边关不掉' },
      { time: now - 100, level: 'warn', source: 'user', code: 'COMPLAINT', text: '面板关不上' },
    ] },
    readOnly: () => undefined,
    save: async () => {},
  }
  install(rt)
  await rt.selfRepairTick()
  assert.deepEqual(followed.map(item => item.who), ['anbot'])
  const text = followed[0].message.content[0].text
  assert.match(text, /编制官 \(clerk\)/)
  assert.match(text, /do not tell the user yet/i)
  assert.match(text, /工程师 \(eng\)/)
  await rt.selfRepairTick()
  assert.equal(followed.length, 1)
})

test('a quota failure on another Bot continues there and the user sentence goes to Anbot', async () => {
  const followed = []
  const writer = {
    id: 'writer-chat', status: 'idle', session: { id: 'writer-chat' },
    model: { current: () => ({ provider: 'glm', model: 'glm-4.6' }), select: () => {} },
    followup: message => followed.push({ who: 'writer', text: message.content[0].text }),
  }
  const anbot = {
    id: 'anbot-chat', status: 'idle', session: { id: 'anbot-chat' },
    followup: message => followed.push({ who: 'anbot', text: message.content[0].text }),
  }
  const handlers = {}
  const state = {
    prefs: {},
    mainBotIds: ['anbot'],
    bots: {
      anbot: { id: 'anbot', name: 'Anbot', sessionId: 'anbot-chat' },
      writer: { id: 'writer', name: '工程师', model: 'glm/glm-4.6', sessionId: 'writer-chat' },
    },
  }
  const rt = {
    ctx: { on: (name, fn) => { handlers[name] = fn }, effect() {}, sessions: { flush: async () => {} } },
    state,
    selfOf: id => id === 'writer-chat' ? 'writer' : 'anbot',
    botOf: id => state.bots[id],
    chatOf: id => state.bots[id]?.sessionId,
    isBotSession: () => true,
    isProfessionalBot: id => id === 'writer',
    catalog: async () => CATALOG,
    agentOf: id => id === 'writer-chat' ? writer : id === 'anbot-chat' ? anbot : undefined,
    noteFailure: () => {},
    save: async () => {},
  }
  install(rt)
  const failure = { status: 429, code: 'QUOTA', message: 'weekly quota resets 2026-12-14' }
  await handlers['agent/request-error']({ agent: writer, failure, provider: 'glm', model: 'glm-4.6', signal: { aborted: false } }, async () => undefined)
  handlers['session/event']({ id: 'writer-chat' }, { type: 'turn/end', data: { reason: { kind: 'error' } } })
  await new Promise(resolve => setImmediate(resolve))
  const writerNote = followed.find(item => item.who === 'writer')
  const anbotNote = followed.find(item => item.who === 'anbot')
  assert.match(writerNote.text, /Do not tell the user/)
  assert.match(writerNote.text, /relay\/deepseek-v4.1-flash/)
  assert.match(anbotNote.text, /Tell the user one short sentence in plain Chinese/)
  assert.match(anbotNote.text, /工程师/)
  assert.equal(state.bots.writer.model, 'glm/glm-4.6')
})

test('a complaint made while self-repair is switched off is not recorded, so nothing is dispatched when it is turned back on', async () => {
  const notes = []
  const followed = []
  const handlers = {}
  let on = false
  const state = { prefs: {}, mainBotIds: ['ant'], bots: { ant: { id: 'ant', name: 'Antbot', sessionId: 'ant-chat' } } }
  const rt = {
    ctx: { on: (name, fn) => { handlers[name] = fn }, effect: () => {} },
    state,
    live: new Map(),
    selfOf: () => 'ant',
    botOf: id => state.bots[id],
    chatOf: id => state.bots[id]?.sessionId,
    isBotSession: () => true,
    isProfessionalBot: () => false,
    agentOf: id => (id === 'ant-chat' ? { status: 'idle', followup: message => followed.push(message) } : undefined),
    noteFailure: entry => notes.push({ time: Date.now(), ...entry }),
    diagnostics: { entries: async () => notes },
    featureEnabled: id => (id === 'anbot:self-repair' ? on : undefined),
    readOnly: () => undefined,
    save: async () => {},
  }
  install(rt)
  const complain = text => handlers['session/event']({ id: 'chat' }, { type: 'user/message', time: Date.now(), data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
  complain('这个功能关不掉')
  complain('还是关不掉')
  assert.equal(notes.length, 0, 'nothing is recorded while the switch is off')
  on = true
  await rt.selfRepairTick()
  assert.equal(followed.length, 0, 'nothing piled up is dispatched when the switch is back on')
  complain('这个也关不上')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].code, 'COMPLAINT')
})
