// The paths #221 measured, with a line each, so a change that makes a turn or a save cost more
// turns the gate red instead of quietly slowing every Bot down.
//
//   save  an unchanged rt.save(): how long it takes, and how many times it reads the served
//         tool schemas (ctx.tools.schemas) per live Agent. One read walks that Agent's whole
//         scope, which a real host pays tens of milliseconds for, so the target is zero. Main
//         is not there: the computer module refreshes its tool masks after every save
//         (features/computer/host/computer/index.js, rt.onSaved), and that reads one schema
//         per live Agent. The line holds what main does today; see dev/perf-baseline.json.
//   turn  one plain turn on a real DSH agent loop: how many model requests it makes (the
//         line is one), and how long the fixed prefix of a request is — the system prompt
//         plus the tool schemas, the part every request of a conversation repeats. Two
//         identical turns must carry the same prefix.
//
// It runs in process against the real Anbot runtime on a fake plugin context, and against a
// real agent loop with a counting model adapter: no key, no network, no bench, a few seconds.
// The milliseconds are this harness's own, not a desktop's; the counts are exact. A save that
// does own a new Session must read schemas, or the count for an unchanged save proves nothing
// and the run is reported as invalid rather than green.
//
//   cd ds-bot && node --import ./test/harness-resolve.mjs dev/perf-baseline.mjs [--json]
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createRuntime } from '../index.js'
import { fakeContext } from '../test/fake-ctx.js'

process.env.ANBOT_TELEMETRY ??= '0'

const limits = JSON.parse(readFileSync(resolve(import.meta.dirname, 'perf-baseline.json'), 'utf8'))
const SAVES = 20
const WARMUP_SAVES = 3
const TURNS = 2

const team = () => ({
  version: 1,
  mainBotIds: ['a'],
  workspaceId: 'w1',
  bots: {
    a: { id: 'a', name: 'Chief', role: 'Boss', sessionId: 'a', createdAt: 1 },
    b: { id: 'b', name: 'Writer', role: 'Write', sessionId: 'b', createdAt: 2 },
  },
  rooms: {},
  agents: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
  prefs: {},
  revision: 0,
})

// A stand-in for a live Agent: enough of one for the scope walk a save may run.
const scoped = []
const liveAgents = new Map()
const fakeAgent = (sessionId) => {
  const agent = {
    id: sessionId,
    session: { id: sessionId, header: { cwd: '/team' }, requestHeader: () => undefined, deriveMessages: () => [] },
    ctx: {
      tools: {
        register: (tool) => {
          const entry = { sessionId, name: tool.name }
          scoped.push(entry)
          return () => { const at = scoped.indexOf(entry); if (at !== -1) scoped.splice(at, 1) }
        },
        restrict: () => () => {},
      },
      effect: execute => (typeof execute === 'function' ? execute() : undefined),
      on: () => () => {},
    },
    status: 'idle',
    followup() {},
    steer() {},
    inject() {},
    send() {},
    cancel() {},
    async whenIdle() {},
    async runMaintenance(fn) { return fn(AbortSignal.timeout(60_000)) },
    inbox: { nextStep: [], nextTurn: [], prepend() {}, append() {}, remove: () => false },
  }
  liveAgents.set(sessionId, agent)
  return agent
}

const root = mkdtempSync(join(tmpdir(), 'anbot-perf-'))
process.env.DSH_HOME = join(root, 'dsh')
const home = join(root, 'bot')
mkdirSync(home, { recursive: true })
writeFileSync(join(home, 'state.json'), JSON.stringify(team()))

let schemaReads = 0
const ctx = fakeContext({ services: { agents: { list: () => [...liveAgents.values()], get: id => liveAgents.get(id) } } })
Object.assign(ctx, {
  llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
  workspaceRegistry: {
    get: id => (id === 'w1' ? { id: 'w1', path: '/team' } : undefined),
    list: () => [{ id: 'w1', path: '/team' }],
    resolveByPath: async () => undefined,
    create: async path => ({ id: 'w1', path }),
    archiveSession: async () => {},
  },
  sessionController: {
    create: async () => ({ sessionId: 's1' }),
    resolveAgent: async sessionId => ({ agent: liveAgents.get(sessionId) }),
    selectModel: async () => {},
    page: async () => ({ records: [], hasMore: false }),
  },
  sessionTitle: { rename: async () => {} },
  sessions: { flush: async () => {} },
})
// What a Session is served: the two global tools every Bot Session keeps, plus its own scope.
ctx.tools.schemas = (agent) => {
  schemaReads++
  const view = new Map()
  for (const name of ['ask_user_question', 'show_view']) view.set(name, { name })
  for (const entry of scoped.filter(entry => entry.sessionId === agent?.id)) view.set(entry.name, { name: entry.name })
  return [...view.values()]
}
for (const id of ['a', 'b']) fakeAgent(id)
const rt = createRuntime(ctx, { home })

const saveOnce = async () => {
  const before = schemaReads
  const started = performance.now()
  await rt.save({ required: true })
  return { ms: performance.now() - started, schemas: schemaReads - before }
}

for (let i = 0; i < WARMUP_SAVES; i++) await saveOnce()
const saves = []
for (let i = 0; i < SAVES; i++) saves.push(await saveOnce())
const sorted = saves.map(save => save.ms).toSorted((x, y) => x - y)
const median = sorted[Math.floor(sorted.length / 2)]
const slowest = sorted.at(-1)
const readsPerSave = saves.map(save => save.schemas).toSorted((x, y) => x - y)[Math.floor(saves.length / 2)]
const liveAgentCount = liveAgents.size
const readsPerAgent = readsPerSave / liveAgentCount

// The control: a save that newly owns a live Session has to walk its scope, and the walk is
// what reads schemas. No reads here means the counter cannot see a walk.
fakeAgent('c')
rt.state.bots.c = { id: 'c', name: 'Scout', role: 'Research', sessionId: 'c', createdAt: 3 }
const control = await saveOnce()

const blockChars = (block) => (typeof block?.text === 'string' ? block.text.length : JSON.stringify(block ?? null).length)
const measure = (options) => {
  const messages = options.messages ?? []
  let system = typeof options.system === 'string' ? options.system.length : 0
  for (const message of messages) {
    if (message?.role !== 'system') break
    for (const block of message.content ?? []) system += blockChars(block)
  }
  const tools = JSON.stringify(options.tools ?? []).length
  const whole = system + tools + JSON.stringify(messages).length
  return { system, tools, whole, toolCount: (options.tools ?? []).length, fixed: system + tools }
}

const dsh = new Context()
await mountAgentLoopTestDependencies(dsh)
const requests = []
class CountingAdapter extends LlmAdapter {
  async resolveModel(provider, id) { return { provider, id, name: id, inputModalities: ['text'], context: { contextWindow: 100_000 } } }
  async *stream(options) {
    requests.push(measure(options))
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
dsh.llm.registerAdapter(['perf-baseline'], new CountingAdapter())
await mountAgentLoopTestHarness(dsh)
// Every request filter, prompt section and prompt listener Anbot installs, on the real loop.
const sectionFailures = []
for (const section of ctx.sections.values()) {
  dsh.systemPrompt.section({
    ...section,
    text: (context) => {
      try {
        return typeof section.text === 'function' ? section.text(context) : section.text
      } catch (error) {
        sectionFailures.push(`${section.name}: ${error?.message ?? error}`)
        return ''
      }
    },
  })
}
for (const listener of ctx.listeners.get('llm/stream') ?? []) dsh.on('llm/stream', listener)
for (const listener of ctx.listeners.get('system-prompt/assemble') ?? []) dsh.on('system-prompt/assemble', listener)
// An auxiliary call Anbot makes outside the loop lands on the same counting adapter.
ctx.llm.stream = options => dsh.llm.stream(options)
ctx.tools.schemas = (agent) => { schemaReads++; return dsh.tools.schemas(agent) }
const created = ctx.listeners.get('agent/created').find(listener => String(listener).includes('hideBotUnusedTools(agent)'))
const agent = await dsh.agentLoop.create(SessionId('a'), { provider: 'perf-baseline', model: 'test' })
await created({ agent })
const turns = []
for (let turn = 0; turn < TURNS; turn++) {
  const before = requests.length
  agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: `turn ${turn + 1}` }] }))
  await agent.whenIdle()
  turns.push(requests.slice(before))
}

await ctx.dispose()
dsh.fiber.dispose()
rmSync(root, { recursive: true, force: true })

const perTurn = turns.map(list => list.length)
const first = turns[0][0]
const prefixStable = first !== undefined && turns.every(list => list.every(request => request.fixed === first.fixed))
const measured = {
  save: { medianMs: median, slowestMs: slowest, schemaReadsPerSave: readsPerSave, liveAgents: liveAgentCount, schemaReadsPerLiveAgent: readsPerAgent, controlSchemaReads: control.schemas },
  turn: { modelRequestsPerTurn: perTurn, fixedPrefixChars: first?.fixed, systemChars: first?.system, toolChars: first?.tools, tools: first?.toolCount, prefixShare: first === undefined ? undefined : first.fixed / first.whole, prefixStable },
}

const lines = []
const invalid = []
const over = []
const report = (name, value, limit, ok) => {
  const shown = typeof value === 'number' ? (Number.isInteger(value) ? String(value) : value.toFixed(2)) : String(value)
  lines.push(`  ${name.padEnd(36)} ${shown.padStart(10)}   limit ${String(limit).padStart(8)}   ${ok ? 'ok' : 'OVER'}`)
  if (!ok) over.push(name)
}
if (control.schemas === 0) invalid.push('a save that owns a new Session read no schema, so the count for an unchanged save proves nothing')
if (first === undefined) invalid.push('the turn made no model request, so there is no prefix to measure')
if (perTurn.some(count => count === 0)) invalid.push(`a turn made no model request: ${perTurn.join(', ')}`)
if (sectionFailures.length > 0) invalid.push(`a prompt section did not render, so the prefix is short: ${sectionFailures.join('; ')}`)

report('save: median ms', median, limits.save.maxMedianMs, median <= limits.save.maxMedianMs)
report('save: schema reads per live Agent', readsPerAgent, limits.save.maxSchemaReadsPerLiveAgent, readsPerAgent <= limits.save.maxSchemaReadsPerLiveAgent)
for (const [index, count] of perTurn.entries()) {
  report(`turn ${index + 1}: model requests`, count, limits.turn.modelRequestsPerTurn, count === limits.turn.modelRequestsPerTurn)
}
if (first !== undefined) {
  report('turn: fixed prefix chars', first.fixed, limits.turn.maxFixedPrefixChars, first.fixed <= limits.turn.maxFixedPrefixChars)
  report('turn: prefix identical across turns', prefixStable, limits.turn.prefixStable, prefixStable === limits.turn.prefixStable)
}

console.log('perf baseline (limits: dev/perf-baseline.json)')
for (const line of lines) console.log(line)
console.log(`  save: slowest ${slowest.toFixed(2)} ms over ${SAVES} saves, ${readsPerSave} schema reads per save over ${liveAgentCount} live Agents; the control save read ${control.schemas}`)
if (first !== undefined) {
  console.log(`  turn: system ${first.system} chars + ${first.toolCount} tools ${first.tools} chars = ${(first.fixed / first.whole * 100).toFixed(1)}% of a request`)
}
if (process.argv.includes('--json')) console.log(JSON.stringify({ limits, measured, sectionFailures }, null, 2))
for (const reason of invalid) console.log(`perf baseline: INVALID — ${reason}`)
for (const name of over) console.log(`perf baseline: OVER — ${name}`)
const failed = invalid.length > 0 || over.length > 0
console.log(failed ? 'perf baseline: RED' : 'perf baseline: ok')
process.exitCode = failed ? 1 : 0
await new Promise(done => process.stdout.write('', done))
process.exit(failed ? 1 : 0)
