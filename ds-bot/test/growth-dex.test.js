import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'
import { agentAvatar } from '../src/shared/agent-routes.js'
import { ROUTE } from '../src/host/constants.js'

const NOW = Date.now()
const DAY_MS = 86_400_000
const model = 'deepseek/chat'
const nativeModel = 'local-claude-code/sonnet'
// What the create-Bot payload stores as a native Bot's default look.
const nativeBadge = agentAvatar('local-claude-code').image

const TEAM = {
  version: 1,
  mainBotIds: ['anbot', 'lead'],
  bots: {
    anbot: { id: 'anbot', name: 'Anbot', role: 'Main', sessionId: 'sa', createdAt: 1, model },
    lead: { id: 'lead', name: 'Lead', role: 'Lead', sessionId: 'sl', createdAt: 2, model },
    pro: {
      id: 'pro', name: 'Painter', role: 'Paint', sessionId: 'sp', createdAt: 3,
      category: 'research', managers: ['lead'], model: nativeModel,
      skillShortlist: [{ name: 'painting', purpose: 'paint' }], packs: ['pack-a'], capabilities: ['cap-x'],
      avatar: { shape: 'painter', image: nativeBadge },
    },
    reset: {
      id: 'reset', name: 'Reset', role: 'Test', sessionId: 'sr', createdAt: 4,
      model: 'deepseek/new', modelChangedAt: NOW - DAY_MS, modelSince: { 'deepseek/new': NOW - DAY_MS },
    },
  },
}

const evidenceRow = (id, botId, at, rowModel, { completion = true, fit = true } = {}) => ({
  id,
  botId,
  at: new Date(at).toISOString(),
  source: 'goal',
  ref: { type: 'goal', id: `goal-${id}` },
  outcome: completion === true ? 'done' : completion === false ? 'failed' : 'unjudged',
  completion,
  fit: { rework: 0, corrections: 0, violations: 0, overBudget: null, overTime: null, ok: fit },
  fitItems: fit === null ? [] : [{ key: 'firstPass', ok: fit }],
  blind: false,
  difficulty: 1,
  model: rowModel,
})

const writeEvidence = (home, rows) => {
  const dir = join(home, 'ledger')
  mkdirSync(dir, { recursive: true })
  const byDay = new Map()
  for (const row of rows) {
    const day = row.at.slice(0, 10)
    byDay.set(day, [...(byDay.get(day) ?? []), JSON.stringify(row)])
  }
  for (const [day, lines] of byDay) writeFileSync(join(dir, `evidence-${day}.jsonl`), `${lines.join('\n')}\n`)
}

async function start(t, team = TEAM, rows = [], { lock } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'anbot-dex-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  if (lock !== undefined) writeFileSync(join(home, 'state.lock'), JSON.stringify(lock))
  writeEvidence(home, rows)
  const ctx = fakeContext({ services: {} })
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: { get: () => undefined, resolveByPath: async () => undefined, create: async path => ({ id: 'w1', path }), archiveSession: async () => {} },
    sessionController: { create: async () => ({ sessionId: 's1' }), resolveAgent: async sessionId => ({ agent: { session: { id: sessionId }, followup: () => {} } }), selectModel: async () => {} },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => {
    if (options.path === ROUTE) route = options
    return register(options)
  }
  const rt = createRuntime(ctx, { home, github: false, diagnosticsFile: false })
  t.after(async () => {
    await ctx.dispose()
    removeHome(home)
  })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  return { home, ctx, rt, call }
}

const rows = [
  evidenceRow('goal:a', 'anbot', NOW - DAY_MS, model),
  evidenceRow('goal:b', 'anbot', NOW - 2 * DAY_MS, model),
  evidenceRow('goal:c', 'anbot', NOW - 3 * DAY_MS, model),
  evidenceRow('goal:d', 'anbot', NOW - 4 * DAY_MS, model),
  evidenceRow('goal:e', 'anbot', NOW - 5 * DAY_MS, model),
  evidenceRow('goal:f', 'anbot', NOW - 6 * DAY_MS, model),
  evidenceRow('goal:old', 'reset', NOW - 2 * DAY_MS, 'deepseek/old'),
  evidenceRow('goal:new', 'reset', NOW - 12 * 3600_000, 'deepseek/new'),
]

test('dex-list is the roster in dexNo order: sourced fields are filled, unsourced ones stay empty', async (t) => {
  const { call } = await start(t, TEAM, rows)
  const answer = await call('dex-list', {})
  assert.equal(answer.ok, true)
  const entries = answer.value
  assert.deepEqual(entries.map(entry => entry.no), [1, 2, 3, 4])
  const anbot = entries[0]
  assert.equal(anbot.id, 'anbot')
  assert.equal(anbot.name, 'Anbot')
  // No name library, no figure manifest, no shiny judgement, no offer, and no chat
  // tail in this start, so no quote.
  assert.equal(anbot.title, '')
  assert.equal(anbot.tier, 'anbot')
  assert.equal(anbot.status, 'idle')
  // Three first-pass units in a row earn the one tag a rule can derive today.
  assert.deepEqual(anbot.tags, [{ kind: 'earned', text: 'First pass ×{count}', count: 6 }])
  // The existing first-Main-Bot migration gives Anbot the anbot mark.
  assert.deepEqual(anbot.avatar, { shape: 'anbot' })
  assert.equal(anbot.figure, null)
  assert.deepEqual(anbot.grade, { letter: 'E', start: 'F', cappedBy: null })
  assert.deepEqual(anbot.dims.map(dim => [dim.key, dim.samples, dim.passed]), [['completion', 6, 6], ['fit', 6, 6]])
  assert.equal(anbot.evidence, 6)
  assert.equal(anbot.windowDays, 180)
  // A Bot with no evolution on record is in its first form.
  assert.deepEqual(anbot.form, { id: 'base:anbot', kind: 'base', name: 'Anbot' })
  assert.equal(anbot.shiny, false)
  assert.deepEqual(anbot.offers, [])
  assert.equal(anbot.quote, null)
  // A native adapter declares B as its start and its persona; a model route without a
  // declaration starts at F and has no persona. Only a local agent's route is native.
  assert.equal(anbot.origin, 'custom')
  const pro = entries[2]
  assert.equal(pro.tier, 'pro')
  assert.equal(pro.grade.start, 'B')
  assert.equal(pro.grade.letter, 'B')
  assert.deepEqual(pro.tags, [{ kind: 'fixed', text: 'research' }])
  // The engine badge stands in for a default look the owner did not choose, so neither
  // the badge nor the mark it covers is shown: the persona is the Bot's face.
  assert.deepEqual(pro.avatar, { persona: 'claude' })
  assert.equal(pro.origin, 'native')
  assert.deepEqual(pro.form, { id: 'base:pro', kind: 'base', name: 'Painter' })
  assert.equal(entries[1].tier, 'main')
  assert.equal(entries[1].grade.start, 'F')
  assert.equal(entries[1].origin, 'custom')
  assert.equal('persona' in entries[1].avatar, false)
})

test('a native Bot keeps an uploaded photo over its persona', async (t) => {
  const photo = 'data:image/webp;base64,AAAA'
  const team = { ...TEAM, bots: { ...TEAM.bots, pro: { ...TEAM.bots.pro, avatar: { shape: 'painter', image: photo } } } }
  const { call } = await start(t, team)
  const answer = await call('dex-list', {})
  assert.equal(answer.ok, true)
  // The engine badge is the default mark and gives way to the persona; a photo the
  // owner uploaded is their choice and stays first.
  assert.deepEqual(answer.value[2].avatar, { shape: 'painter', image: photo, persona: 'claude' })
})

test('an earned tag counts only the evidence the grade counts: this model, since the change, inside the window', async (t) => {
  const more = [
    ...rows,
    evidenceRow('goal:new-2', 'reset', NOW - 6 * 3600_000, 'deepseek/new'),
    evidenceRow('goal:new-3', 'reset', NOW - 3 * 3600_000, 'deepseek/new'),
    // The old model's units stay in the ledger but are not this configuration's.
    evidenceRow('goal:old-2', 'reset', NOW - 3 * DAY_MS, 'deepseek/old'),
    evidenceRow('goal:old-3', 'reset', NOW - 4 * DAY_MS, 'deepseek/old'),
    // Another model's rows and rows outside the window are not counted either.
    evidenceRow('goal:other', 'reset', NOW - 3600_000, 'deepseek/other'),
    evidenceRow('goal:ancient-1', 'lead', NOW - 200 * DAY_MS, model),
    evidenceRow('goal:ancient-2', 'lead', NOW - 199 * DAY_MS, model),
    evidenceRow('goal:ancient-3', 'lead', NOW - 198 * DAY_MS, model),
  ]
  const { call } = await start(t, TEAM, more)
  const entry = (await call('dex-list', {})).value.find(item => item.id === 'reset')
  // Three units of the current model and window; the fixed category comes first.
  assert.deepEqual(entry.tags, [{ kind: 'fixed', text: 'industry' }, { kind: 'earned', text: 'First pass ×{count}', count: 3 }])
  const lead = (await call('dex-list', {})).value.find(item => item.id === 'lead')
  assert.deepEqual(lead.tags, [], 'evidence outside the window earns nothing')
  // The tag is a tag: a search for its words finds the Bot.
  assert.deepEqual((await call('dex-list', { search: 'first pass' })).value.map(item => item.id), ['anbot', 'reset'])
})

test('one reworked unit ends the run, so no earned tag stays', async (t) => {
  const mixed = [
    ...rows.slice(0, 3),
    { ...evidenceRow('goal:rework', 'anbot', NOW - 3600_000, model), fit: { rework: 1, corrections: 0, violations: 0, overBudget: null, overTime: null, ok: false }, fitItems: [{ key: 'firstPass', ok: false }] },
  ]
  const { call } = await start(t, TEAM, mixed)
  const anbot = (await call('dex-list', {})).value.find(item => item.id === 'anbot')
  assert.deepEqual(anbot.tags, [])
  // Four units is below E's six now, so the grade has not moved yet.
  assert.equal(anbot.grade.letter, 'F')
})

test('dex-detail adds the form line, the entry and the newest answer as its quote', async (t) => {
  const { call } = await start(t, TEAM, rows)
  const answer = await call('dex-detail', { id: 'pro' })
  const detail = answer.value
  assert.equal(detail.remark, '')
  assert.deepEqual(detail.lineage, [{ id: 'base:pro', kind: 'base', name: 'Painter', at: new Date(3).toISOString() }])
  assert.deepEqual(detail.loadout, ['painting', 'pack-a', 'cap-x'])
  // No chat tail was read for this start, so there is no answer to quote.
  assert.deepEqual(detail.quotes, [])
  assert.equal(detail.quote, null)
  // The entry is the source template the view fills with this record's facts.
  assert.equal(detail.entry, '{name} works as {role}. No evidence in the last {days} days yet.')
  assert.deepEqual(detail.offers, [])
  assert.equal(detail.shiny, false)
  assert.equal(detail.figure, null)
  assert.deepEqual(detail.next, { letter: 'A', need: [
    { kind: 'samples', dim: 'completion', left: 120 },
    { kind: 'samples', dim: 'fit', left: 120 },
    { kind: 'days', left: 30 },
  ] })
  const anbot = (await call('dex-detail', { id: 'anbot' })).value
  assert.equal(anbot.entry, '{name} works as {role}. Grade {grade} on {count} evidence rows in the last {days} days.')
  assert.deepEqual(anbot.next, { letter: 'D', need: [
    { kind: 'samples', dim: 'completion', left: 6 },
    { kind: 'samples', dim: 'fit', left: 6 },
  ] })
})

test('the newest answer in the Bot\'s own chat is its quote, list and detail alike; a user line is not', async (t) => {
  const { call, rt } = await start(t, TEAM, rows)
  const real = rt.chatTail
  const answerTail = { kind: 'bot', preview: 'Third version drawn to twelve. Next is the spine.', lastAt: NOW - 1000, sessionId: 'sp', seq: 42 }
  rt.chatTail = sessionId => (sessionId === rt.chatOf('pro') ? answerTail : undefined)
  const listEntry = (await call('dex-list', {})).value.find(entry => entry.id === 'pro')
  assert.equal(listEntry.quote, 'Third version drawn to twelve.')
  const detail = (await call('dex-detail', { id: 'pro' })).value
  assert.deepEqual(detail.quotes, [{
    id: 'said:sp:42', event: 'complete', text: 'Third version drawn to twelve.', by: 'bot', state: 'approved',
  }])
  // A user line, and a line with no kind, are not the Bot's answer.
  rt.chatTail = () => ({ kind: 'user', preview: 'Draw the third version.', lastAt: NOW, sessionId: 'sp', seq: 43 })
  assert.equal((await call('dex-detail', { id: 'pro' })).value.quote, null)
  assert.deepEqual((await call('dex-detail', { id: 'pro' })).value.quotes, [])
  rt.chatTail = real
})

test('a user line after the newest answer still quotes that answer', async (t) => {
  const { call, rt } = await start(t, TEAM, rows)
  const real = rt.chatTail
  rt.chatTail = sessionId => (sessionId === rt.chatOf('pro')
    ? {
        kind: 'user', preview: 'Now draw the fourth.', lastAt: NOW, sessionId: 'sp', seq: 43,
        answer: { preview: 'Third version drawn to twelve. Next is the spine.', text: 'Third version drawn to twelve. Next is the spine.', seq: 42, lastAt: NOW - 1000 },
      }
    : undefined)
  const listEntry = (await call('dex-list', {})).value.find(entry => entry.id === 'pro')
  assert.equal(listEntry.quote, 'Third version drawn to twelve.')
  const detail = (await call('dex-detail', { id: 'pro' })).value
  assert.deepEqual(detail.quotes, [{
    id: 'said:sp:42', event: 'complete', text: 'Third version drawn to twelve.', by: 'bot', state: 'approved',
  }])
  rt.chatTail = real
})

test('the chat tail keeps the newest answer when a user line is the newest row', async (t) => {
  const { call, ctx, rt } = await start(t, TEAM, rows)
  const events = [
    { seq: 1, time: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Draw the fourth.' }] } },
    { seq: 2, time: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Third version drawn to twelve. Next is the spine.' }] } } },
    { seq: 3, time: 3, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Now the fourth.' }] } },
  ]
  ctx.sessionController.page = async () => ({ records: events.map(event => ({ event })), hasMore: false })
  rt.chatTail('sp')
  await new Promise(resolve => setImmediate(resolve))
  const tail = rt.chatTail('sp')
  assert.equal(tail.kind, 'user')
  assert.equal(tail.preview, 'Now the fourth.')
  assert.equal(tail.answer.preview, 'Third version drawn to twelve. Next is the spine.')
  assert.equal(tail.answer.text, 'Third version drawn to twelve. Next is the spine.')
  const detail = (await call('dex-detail', { id: 'pro' })).value
  assert.equal(detail.quote, 'Third version drawn to twelve.')
})

test('a code first line in the real chat tail gives no quote', async (t) => {
  const { call, ctx, rt } = await start(t, TEAM, rows)
  const answer = '    /opt/example/run.sh\n    npm test'
  const events = [
    { seq: 1, time: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Print the path.' }] } },
    { seq: 2, time: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: answer }] } } },
  ]
  ctx.sessionController.page = async () => ({ records: events.map(event => ({ event })), hasMore: false })
  rt.chatTail('sp')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(rt.chatTail('sp').answer.text, answer)
  // The collapsed preview loses the indentation; the raw text still reports code.
  assert.equal((await call('dex-detail', { id: 'pro' })).value.quote, null)
})

test('the tail keeps the newest answer\'s raw text whole', async (t) => {
  const { ctx, rt } = await start(t, TEAM, rows)
  const long = `The build is green. ${'x'.repeat(600)}`
  const events = [
    { seq: 1, time: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: long }] } } },
  ]
  ctx.sessionController.page = async () => ({ records: events.map(event => ({ event })), hasMore: false })
  rt.chatTail('sp')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(rt.chatTail('sp').answer.text, long)
})

test('an English sentence end before a Chinese one is the quote', async (t) => {
  const { call, rt } = await start(t, TEAM, rows)
  const real = rt.chatTail
  rt.chatTail = sessionId => (sessionId === rt.chatOf('pro')
    ? { kind: 'bot', preview: 'The build is green. 下一步我会补上测试。', lastAt: NOW, sessionId: 'sp', seq: 42 }
    : undefined)
  assert.equal((await call('dex-detail', { id: 'pro' })).value.quote, 'The build is green.')
  rt.chatTail = real
})

test('a Chinese full stop ends the quote at the first sentence', async (t) => {
  const { call, rt } = await start(t, TEAM, rows)
  const real = rt.chatTail
  rt.chatTail = sessionId => (sessionId === rt.chatOf('pro')
    ? { kind: 'bot', preview: '已经修好了。下一步我会补上测试。', lastAt: NOW, sessionId: 'sp', seq: 42 }
    : undefined)
  const detail = (await call('dex-detail', { id: 'pro' })).value
  assert.equal(detail.quote, '已经修好了。')
  assert.equal((await call('dex-list', {})).value.find(entry => entry.id === 'pro').quote, '已经修好了。')
  rt.chatTail = real
})

test('a fenced code block as the first line gives no quote', async (t) => {
  const { call, rt } = await start(t, TEAM, rows)
  const real = rt.chatTail
  rt.chatTail = sessionId => (sessionId === rt.chatOf('pro')
    ? { kind: 'bot', preview: 'npm test', text: '```sh\nnpm test\n```', lastAt: NOW, sessionId: 'sp', seq: 42 }
    : undefined)
  const detail = (await call('dex-detail', { id: 'pro' })).value
  assert.equal(detail.quote, null)
  assert.deepEqual(detail.quotes, [])
  rt.chatTail = real
})

test('a tilde fence as the first line gives no quote', async (t) => {
  const { call, rt } = await start(t, TEAM, rows)
  const real = rt.chatTail
  rt.chatTail = sessionId => (sessionId === rt.chatOf('pro')
    ? { kind: 'bot', preview: '/opt/example/run.sh', text: '~~~\n/opt/example/run.sh\n~~~', lastAt: NOW, sessionId: 'sp', seq: 42 }
    : undefined)
  const detail = (await call('dex-detail', { id: 'pro' })).value
  assert.equal(detail.quote, null)
  assert.deepEqual(detail.quotes, [])
  rt.chatTail = real
})

test('an indented code block as the first line gives no quote', async (t) => {
  const { call, rt } = await start(t, TEAM, rows)
  const real = rt.chatTail
  rt.chatTail = sessionId => (sessionId === rt.chatOf('pro')
    ? { kind: 'bot', preview: '/opt/example/run.sh npm test', text: '    /opt/example/run.sh\n    npm test', lastAt: NOW, sessionId: 'sp', seq: 42 }
    : undefined)
  const detail = (await call('dex-detail', { id: 'pro' })).value
  assert.equal(detail.quote, null)
  assert.deepEqual(detail.quotes, [])
  rt.chatTail = real
})

test('a Bot record saved without a creation time has a first form with no date', async (t) => {
  const team = {
    ...TEAM,
    bots: { ...TEAM.bots, old: { id: 'old', name: 'Old', role: 'Test', sessionId: 'so', model } },
  }
  const { call } = await start(t, team, rows)
  const detail = (await call('dex-detail', { id: 'old' })).value
  assert.deepEqual(detail.lineage, [{ id: 'base:old', kind: 'base', name: 'Old' }])
  assert.deepEqual(detail.form, { id: 'base:old', kind: 'base', name: 'Old' })
})

test('a hidden Bot and an archived Bot are both listed', async (t) => {
  const team = {
    ...TEAM,
    bots: {
      ...TEAM.bots,
      hidden: { id: 'hidden', name: 'Hidden', role: 'Test', sessionId: 'sh', createdAt: 5, model, hidden: true },
      kept: { id: 'kept', name: 'Kept', role: 'Test', sessionId: 'sk', createdAt: 6, model, archived: true },
    },
  }
  const { call } = await start(t, team)
  const ids = (await call('dex-list', {})).value.map(entry => entry.id)
  assert.deepEqual(ids, ['anbot', 'lead', 'pro', 'reset', 'hidden', 'kept'])
})

test('dex-list search reads the fixed category as well as the name and remark', async (t) => {
  const { call } = await start(t, TEAM, rows)
  assert.deepEqual((await call('dex-list', { search: 'research' })).value.map(entry => entry.id), ['pro'])
  assert.deepEqual((await call('dex-list', { search: 'PAINT' })).value.map(entry => entry.id), ['pro'])
  assert.deepEqual((await call('dex-list', { search: 'calm' })).value, [])
})

test('evidence from another model, and from before this model was first used, stays in the ledger but not in the grade', async (t) => {
  const { call } = await start(t, TEAM, rows)
  const reset = (await call('dex-detail', { id: 'reset' })).value
  assert.equal(reset.evidence, 2)
  assert.equal(reset.grade.letter, 'F')
  assert.deepEqual(reset.dims.map(dim => [dim.key, dim.samples, dim.passed]), [['completion', 1, 1], ['fit', 1, 1]])
})

test('update-bot writes modelChangedAt and the grade starts again at zero', async (t) => {
  const { call, ctx, home } = await start(t, TEAM, rows)
  ctx.llm.listProviders = () => [{ id: 'deepseek', name: 'DeepSeek' }]
  ctx.llm.listModels = async () => [{ id: 'chat' }, { id: 'two' }]
  const before = Date.now()
  const updated = await call('update-bot', { id: 'anbot', model: 'deepseek/two' })
  assert.equal(updated.ok, true, updated.error?.message)
  const saved = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  assert.ok(Number.isFinite(saved.bots.anbot.modelChangedAt))
  assert.ok(saved.bots.anbot.modelChangedAt >= before)
  assert.equal(saved.bots.anbot.model, 'deepseek/two')
  const detail = (await call('dex-detail', { id: 'anbot' })).value
  assert.equal(detail.grade.letter, 'F')
  assert.deepEqual(detail.dims.map(dim => dim.samples), [0, 0])
  // The old evidence stays readable in the ledger.
  assert.equal(detail.evidence, 6)
})

test('a model the Bot ran on before keeps its evidence, so switching back restores the grade', async (t) => {
  const { call, ctx } = await start(t, TEAM, rows)
  ctx.llm.listProviders = () => [{ id: 'deepseek', name: 'DeepSeek' }]
  ctx.llm.listModels = async () => [{ id: 'chat' }, { id: 'two' }]
  assert.equal((await call('dex-detail', { id: 'anbot' })).value.grade.letter, 'E')
  const away = await call('update-bot', { id: 'anbot', model: 'deepseek/two' })
  assert.equal(away.ok, true, away.error?.message)
  assert.deepEqual(away.regrade, { model: 'deepseek/two', before: 'E', after: 'F', since: away.regrade.since })
  assert.ok(Number.isFinite(away.regrade.since))
  const emptied = (await call('dex-detail', { id: 'anbot' })).value
  assert.equal(emptied.grade.letter, 'F')
  assert.deepEqual(emptied.dims.map(dim => dim.samples), [0, 0])
  // Back to the model the evidence was earned on: the same three units count again.
  const back = await call('update-bot', { id: 'anbot', model: 'deepseek/chat' })
  assert.equal(back.ok, true, back.error?.message)
  assert.deepEqual(back.regrade, { model: 'deepseek/chat', before: 'F', after: 'E', since: back.regrade.since })
  const restored = (await call('dex-detail', { id: 'anbot' })).value
  assert.equal(restored.grade.letter, 'E')
  assert.equal(restored.evidence, 6)
  assert.deepEqual(restored.dims.map(dim => [dim.samples, dim.passed]), [[6, 6], [6, 6]])
  // A second trip to the model it already ran on keeps that model's own history.
  const again = await call('update-bot', { id: 'anbot', model: 'deepseek/two' })
  assert.equal(again.ok, true, again.error?.message)
  assert.equal(again.regrade.after, 'F')
  const third = await call('update-bot', { id: 'anbot', model: 'deepseek/chat' })
  assert.equal(third.regrade.after, 'E')
})

test('the state payload carries the grade the dex entry has, and no grade without evidence', async (t) => {
  const { call } = await start(t, TEAM, rows)
  const state = await call('state', {})
  const bots = state.value.bots
  const entry = (await call('dex-list', {})).value.find(item => item.id === 'anbot')
  assert.equal(bots.find(bot => bot.id === 'anbot').grade, entry.grade.letter)
  assert.equal('grade' in bots.find(bot => bot.id === 'lead'), false)
})

test('a run-only Bot and a hand-off without a check count are graded on completion alone', async (t) => {
  const team = {
    ...TEAM,
    bots: {
      ...TEAM.bots,
      runner: { id: 'runner', name: 'Runner', role: 'Test', sessionId: 'srun', createdAt: 7, model },
      handed: { id: 'handed', name: 'Handed', role: 'Test', sessionId: 'shand', createdAt: 8, model },
    },
  }
  const noFit = (id, botId, at, source) => ({
    ...evidenceRow(id, botId, at, model, { completion: true, fit: null }),
    source,
    ref: { type: source, id: `${source}-${id}` },
  })
  const runRows = [1, 2, 3, 4, 5, 6].map(index => noFit(`run:${index}`, 'runner', NOW - index * DAY_MS, 'run'))
  const handRows = [1, 2, 3, 4, 5, 6].map(index => noFit(`handoff:${index}`, 'handed', NOW - index * DAY_MS, 'handoff'))
  const { call } = await start(t, team, [...rows, ...runRows, ...handRows])
  for (const id of ['runner', 'handed']) {
    const detail = (await call('dex-detail', { id })).value
    assert.equal(detail.grade.letter, 'E')
    assert.equal(detail.grade.cappedBy, null)
    assert.deepEqual(detail.dims.map(dim => [dim.key, dim.samples]), [['completion', 6], ['fit', 0]])
  }
})

test('an unchanged poll still refreshes a grade the window changed, without a save', async (t) => {
  const realNow = Date.now
  const base = Math.floor(realNow() / 1000) * 1000
  // 30 clean units then 14 failures: C at day 44, D once the old successes leave the
  // 180-day window at day 209.
  const units = [
    ...Array.from({ length: 30 }, (_, index) => evidenceRow(`w:${index}`, 'anbot', base - (44 - (index + 1)) * DAY_MS, model)),
    ...Array.from({ length: 14 }, (_, index) => evidenceRow(`f:${index}`, 'anbot', base - (44 - (31 + index)) * DAY_MS, model, { completion: false, fit: false })),
  ]
  const { call, home } = await start(t, TEAM, units)
  let clock = base
  Date.now = () => clock
  t.after(() => { Date.now = realNow })
  // The first read settles the runtime's own migrations/saves; the next one is the
  // stable revision the window poll is compared with.
  await call('state', {})
  await new Promise(resolve => setTimeout(resolve, 30))
  const first = await call('state', {})
  assert.equal(first.value.grades.anbot, 'C')
  const savedBefore = readFileSync(join(home, 'state.json'), 'utf8')
  clock = base + 165 * DAY_MS
  const second = await call('state', { since: first.value.revision, live: first.value.liveKey })
  assert.equal(second.value.unchanged, true)
  assert.notEqual(second.value.liveKey, first.value.liveKey)
  assert.equal(second.value.grades.anbot, 'D')
  assert.equal(second.value.bots, undefined, 'the full view is not sent again')
  assert.equal(readFileSync(join(home, 'state.json'), 'utf8'), savedBefore, 'the refresh saved nothing')
})

test('an unchanged poll with no change reuses the grade cache without reading evidence', async (t) => {
  const { call, rt } = await start(t, TEAM, rows)
  await call('state', {})
  const first = await call('state', {})
  const reads = []
  const original = rt.growthEvidence.listAll
  rt.growthEvidence.listAll = (...args) => { reads.push(args); return original(...args) }
  const second = await call('state', { since: first.value.revision, live: first.value.liveKey })
  assert.equal(second.value.unchanged, true)
  assert.equal(reads.length, 0, 'the grade cache answered without reading the ledger')
  rt.growthEvidence.listAll = original
})

test('dex-evidence pages the window newest first and hides the host field', async (t) => {
  const { call } = await start(t, TEAM, rows)
  const first = await call('dex-evidence', { id: 'anbot', page: 0, pageSize: 2 })
  assert.deepEqual(first.value.map(row => row.id), ['goal:a', 'goal:b'])
  assert.deepEqual(Object.keys(first.value[0]).sort(), ['at', 'blind', 'botId', 'completion', 'difficulty', 'fit', 'fitItems', 'id', 'outcome', 'ref', 'source'].sort())
  const second = await call('dex-evidence', { id: 'anbot', page: 1, pageSize: 2 })
  assert.deepEqual(second.value.map(row => row.id), ['goal:c', 'goal:d'])
  const beyond = await call('dex-evidence', { id: 'anbot', page: 9, pageSize: 2 })
  assert.deepEqual(beyond.value, [])
})

test('dex-remark is the one user-written field and is saved', async (t) => {
  const { call, home } = await start(t, TEAM, rows)
  const longest = 'x'.repeat(200)
  assert.equal((await call('dex-remark', { id: 'anbot', text: longest })).ok, true)
  const over = await call('dex-remark', { id: 'anbot', text: `${longest}x` })
  assert.equal(over.ok, false)
  assert.equal(over.error.code, 'bot/invalid')
  const set = await call('dex-remark', { id: 'anbot', text: '  keeps the team calm  ' })
  assert.equal(set.ok, true)
  assert.equal((await call('dex-detail', { id: 'anbot' })).value.remark, 'keeps the team calm')
  assert.deepEqual((await call('dex-list', { search: 'calm' })).value.map(entry => entry.id), ['anbot'])
  assert.deepEqual((await call('dex-list', { grade: 'E' })).value.map(entry => entry.id), ['anbot'])
  assert.deepEqual((await call('dex-list', { evolvable: true })).value, [])
  const saved = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  assert.equal(saved.bots.anbot.remark, 'keeps the team calm')
  await call('dex-remark', { id: 'anbot', text: '' })
  assert.equal((await call('dex-detail', { id: 'anbot' })).value.remark, '')
})

test('an id that is not on the team answers not-found', async (t) => {
  const { call } = await start(t, TEAM, rows)
  for (const endpoint of ['dex-detail', 'dex-evidence', 'dex-remark']) {
    const answer = await call(endpoint, { id: 'ghost', text: 'x' })
    assert.equal(answer.ok, false)
    assert.equal(answer.error.code, 'bot/not-found')
    assert.equal(answer.error.message, 'Unknown Bot')
  }
})

test('a read-only window answers the reads and refuses the remark', async (t) => {
  const { call } = await start(t, TEAM, rows, { lock: { pid: process.ppid, host: hostname(), token: 'other' } })
  const list = await call('dex-list', {})
  assert.equal(list.ok, true)
  assert.equal(list.value.length, 4)
  const detail = await call('dex-detail', { id: 'pro' })
  assert.equal(detail.ok, true)
  assert.equal((await call('dex-evidence', { id: 'anbot', page: 0 })).ok, true)
  const remark = await call('dex-remark', { id: 'anbot', text: 'x' })
  assert.equal(remark.ok, false)
  assert.equal(remark.error.code, 'bot/read-only')
})

test('status is working while the Bot runs its own turn', async (t) => {
  const { call, rt } = await start(t, TEAM, rows)
  rt.live.set(rt.chatOf('anbot'), { turn: 1 })
  assert.equal((await call('dex-detail', { id: 'anbot' })).value.status, 'working')
  rt.live.delete(rt.chatOf('anbot'))
  assert.equal((await call('dex-detail', { id: 'anbot' })).value.status, 'idle')
})

test('a new Bot takes the next dex number, and a deleted one is not reused', async (t) => {
  const { call } = await start(t, TEAM, rows)
  const first = await call('create-bot', { name: 'Newcomer' })
  assert.equal(first.ok, true, first.error?.message)
  assert.equal(first.value.dexNo, 5)
  const deleted = await call('delete-bot', { id: first.value.id })
  assert.equal(deleted.ok, true, deleted.error?.message)
  const second = await call('create-bot', { name: 'Later' })
  assert.equal(second.ok, true, second.error?.message)
  assert.equal(second.value.dexNo, 6)
})
