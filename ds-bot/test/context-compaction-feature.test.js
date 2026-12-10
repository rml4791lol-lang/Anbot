// The context compaction feature plugin, both ways: switched on, a long conversation
// condenses in place and every message to the Bot stays word for word; switched off, it
// makes room by moving to a fresh part instead, and the handoff still carries those
// messages word for word. A part that moves on at a stopping point keeps them too.
import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { createRuntime } from '../index.js'

const FEATURE = 'anbot:context-compaction'
// A note the handoff path accepts: every section the note prompt asks for.
const NOTE_SECTIONS = ['Goals', 'Constraints and preferences', 'Progress', 'Decisions', 'Facts to keep', 'Open threads', 'Next step', 'Where to look']
const noteText = marker => NOTE_SECTIONS.map(name => '## ' + name + '\n- ' + marker).join('\n\n')

async function waitFor (predicate, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 15))
  }
  return predicate()
}

const textOfMessages = messages => (messages ?? []).map(m => (m.content ?? []).map(b => b?.text ?? '').join('\n')).join('\n\n')

// A real DSH runtime with the plugin mounted, one Bot (m1), and a scripted model that
// answers a turn, the steward and a checkpoint by name, so each path is visible.
async function bootBot (t, { contextWindow = 100_000, defaultMaxTokens = 4_000, checkRatio = 0.25, compactionOn = true, onTurn, stewardAction = 'compact' } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-compaction-feature-'))
  const root = new Context()
  await mountAgentLoopTestDependencies(root)
  await root.plugin(TokenMeter)
  await root.plugin(BasicCompactionEngine)

  const calls = []
  let partCounter = 0

  class ScriptedAdapter extends LlmAdapter {
    providerInfo () { return { id: 'mock', name: 'mock' } }
    async listModels () { return [{ id: 'm', name: 'm', inputModalities: ['text'] }] }
    async resolveModel (provider, id) {
      return {
        provider,
        id,
        name: id,
        inputModalities: ['text'],
        context: { contextWindow },
        defaultMaxTokens,
        reasoning: { defaultEffort: 'high', efforts: [{ id: 'off', name: 'Off' }, { id: 'high', name: 'High' }] },
      }
    }
    async * stream (req) {
      if (req.purpose === 'compaction') {
        const system = req.system ?? ''
        const lastText = (req.messages?.at(-1)?.content ?? []).map(block => block.text ?? '').join('\n')
        const steward = system.includes('context steward')
        const note = !steward && /handoff note/i.test(lastText)
        const kind = steward ? 'steward' : note ? 'note' : 'checkpoint'
        calls.push({ kind, messages: req.messages })
        const reply = steward ? JSON.stringify({ action: stewardAction, reason: 'test' }) : note ? noteText('feature-note') : '- Done: earlier turns condensed'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: reply }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      const step = calls.filter(call => call.kind === 'turn').length + 1
      calls.push({ kind: 'turn', step, messages: req.messages })
      const plan = await onTurn(step, req)
      const text = plan.text ?? 'reply ' + step
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      if (plan.usage) yield { type: 'usage', usage: plan.usage }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }

  root.llm.registerAdapter(['mock'], new ScriptedAdapter())
  await mountAgentLoopTestHarness(root)
  const { agents } = await new Promise(resolve => root.inject(['agents'], resolve))
  root.provide('sessionTitle', { setTitle: async () => {}, rename: async () => {} })
  root.provide('workspaceRegistry', {
    archiveSession: async () => {},
    unarchiveSession: async () => {},
    resolveByPath: async () => ({ id: 'ws-1', path: home }),
    create: async () => ({ id: 'ws-1', path: home }),
    get: () => ({ id: 'ws-1', path: home }),
    list: () => [{ id: 'ws-1', path: home }],
    listAll: async () => [{ id: 'ws-1', path: home }],
  })
  root.provide('connection', { fetch: { register: () => () => {} } })
  root.provide('sessionController', {
    resolveAgent: async id => ({ agent: agents.get(id) }),
    selectModel: async () => {},
    page: async ({ address, beforeSeq, throughSeq, maxMessages = 200 }) => {
      const events = agents.get(address.sessionId)?.session?.snapshotEvents?.() ?? []
      const filtered = events.filter(ev => (throughSeq === undefined || ev.seq <= throughSeq) && (beforeSeq === undefined || ev.seq < beforeSeq))
      const slice = filtered.slice(-maxMessages)
      return { records: slice.map(event => ({ event })), hasMore: filtered.length > slice.length }
    },
    create: async ({ cwd }) => {
      const id = 'part-' + (++partCounter)
      const created = await agents.create({
        sessionId: id,
        agentOptions: { provider: 'mock', model: 'm', maxTokens: defaultMaxTokens, reasoningEffort: 'high' },
        meta: { cwd: cwd ?? home },
      })
      return { sessionId: id, agent: created.agent }
    },
  })
  await new Promise(resolve => root.inject(['sessionTitle', 'workspaceRegistry', 'connection', 'sessionController'], resolve))

  writeFileSync(join(home, 'state.json'), JSON.stringify({
    version: 1,
    workspaceId: 'ws-1',
    mainBotIds: ['lead'],
    revision: 1,
    intent: { on: false },
    bots: {
      lead: { id: 'lead', sessionId: 'lead', name: 'Lead', role: 'Lead', instructions: '', createdAt: 1 },
      m1: { id: 'm1', sessionId: 'm1', name: 'Writer', role: 'Write', instructions: '', createdAt: 2, model: 'mock/m', managers: ['lead'] },
    },
    rooms: {},
    exchanges: [],
    exchangeTurns: {},
    questions: {},
    // The one switch these tests read: the Anbot feature plugin on the plugins page.
    plugins: { slots: {}, enabled: compactionOn ? {} : { [FEATURE]: false }, offFor: {}, custom: {}, snapshots: {}, sources: [], knownPrefixes: {} },
  }))

  const rt = createRuntime(root, { home, checkRatio, scheduleAttachWaitMs: 0 })
  await rt.load()
  const { agent } = await agents.create({
    sessionId: 'm1',
    agentOptions: { provider: 'mock', model: 'm', maxTokens: defaultMaxTokens, reasoningEffort: 'high' },
    meta: { cwd: home },
  })
  t.after(async () => {
    await root.fiber.dispose()
    removeHome(home)
  })

  const runTurn = async text => {
    const done = new Promise(resolve => {
      const off = root.on('agent/status', ({ agent: a, status }) => {
        if (a.id === 'm1' && status === 'idle') { off(); resolve() }
      })
    })
    agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
    await done
  }

  return { rt, agent, agents, calls, runTurn }
}

// One long turn of work: the reply alone carries the part past the check line, so the
// check at its end has something to decide about.
const longTurn = () => async step => step === 1
  ? { text: 'WORK_DONE ' + 'background detail. '.repeat(8_000) }
  : { text: 'reply ' + step }

const USER_WORDS = 'Keep the retry budget exactly as it is, and do not rename ORDER_GUARD.'

test('compaction on: a part past the check line condenses in place and keeps the user words verbatim', async (t) => {
  // The user words come first, then the long answer to them: the checkpoint shadows that
  // exchange, so what it carries is the only place those words still are.
  const { rt, agent, calls, runTurn } = await bootBot(t, {
    onTurn: async step => step === 1
      ? { text: 'WORK_DONE ' + 'background detail. '.repeat(8_000) }
      : { text: 'short answer ' + step },
    stewardAction: 'compact',
  })
  assert.equal(rt.featureEnabled(FEATURE), true, 'the feature plugin is on by default')

  await runTurn(USER_WORDS)
  await runTurn('Carry on.')
  assert.equal(await waitFor(() => calls.some(call => call.kind === 'checkpoint')), true, 'the check writes a checkpoint')
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.ok(calls.some(call => call.kind === 'steward'), 'the steward decided first')
  assert.equal(calls.some(call => call.kind === 'note'), false, 'nothing moved on to a fresh part')
  assert.equal(rt.chatOf('m1'), 'm1', 'the conversation stays in its part')

  const checkpoint = agent.session.deriveMessages()
    .filter(m => m.role === 'user')
    .map(m => textOfMessages([m]))
    .find(text => text.includes('[Checkpoint 1]'))
  assert.ok(checkpoint, 'the part carries a numbered checkpoint')
  assert.ok(checkpoint.includes(USER_WORDS), 'the user words travel into the checkpoint word for word')
  assert.match(checkpoint, /## (?:Earlier messages|Messages) to you, word for word/, 'the checkpoint names where they are')
})

test('compaction on: a part at a stopping point moves on and the fresh part keeps the user words verbatim', async (t) => {
  const { rt, agents, calls, runTurn } = await bootBot(t, { onTurn: longTurn(), stewardAction: 'switch' })

  await runTurn(USER_WORDS)
  assert.equal(await waitFor(() => rt.chatOf('m1') === 'part-1'), true, 'the conversation moves to a fresh part')
  assert.ok(calls.some(call => call.kind === 'note'), 'the handoff note was written')
  assert.equal(calls.some(call => call.kind === 'checkpoint'), false, 'nothing was condensed in place')

  const fresh = agents.get('part-1')
  const carries = () => textOfMessages(fresh.session.deriveMessages()).includes(USER_WORDS)
  assert.equal(await waitFor(carries), true, 'the handoff package carries the user words word for word')
})

test('compaction off: the part makes room by moving on, no checkpoint, and the user words still travel verbatim', async (t) => {
  const { rt, agent, agents, calls, runTurn } = await bootBot(t, { onTurn: longTurn(), compactionOn: false })
  assert.equal(rt.featureEnabled(FEATURE), false, 'the plugin store reports the plugin off')

  await runTurn(USER_WORDS)
  assert.equal(await waitFor(() => rt.chatOf('m1') === 'part-1'), true, 'the conversation moves on instead of condensing')
  assert.equal(calls.some(call => call.kind === 'checkpoint'), false, 'no checkpoint is written')
  assert.equal(calls.some(call => call.kind === 'steward'), false, 'no steward call is spent on a decision already made')
  const old = (agent.session.deriveMessages() ?? []).filter(m => m.role === 'user').map(m => textOfMessages([m])).join('\n')
  assert.equal(old.includes('[Checkpoint'), false, 'the old part holds no checkpoint')

  const fresh = agents.get('part-1')
  assert.equal(await waitFor(() => textOfMessages(fresh.session.deriveMessages()).includes(USER_WORDS)), true, 'the handoff carries the user words word for word')
})
