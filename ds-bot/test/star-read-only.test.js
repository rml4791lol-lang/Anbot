import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'

// The same window another host leaves read-only: reads stay, writes refuse.
function start(home) {
  const events = [{ type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } }]
  const ctx = fakeContext({
    services: {
      sessionQuery: { readSession: async id => ({ session: { id }, events }) },
    },
  })
  const workspaces = new Map()
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: {
      get: id => workspaces.get(id),
      resolveByPath: async path => [...workspaces.values()].find(workspace => workspace.path === path),
      create: async path => {
        const workspace = { id: `w${workspaces.size + 1}`, path }
        workspaces.set(workspace.id, workspace)
        return workspace
      },
      archiveSession: async () => {},
    },
    sessionController: { create: async () => ({ sessionId: 's-new' }), resolveAgent: async () => ({ agent: { session: {}, followup: () => {} } }), selectModel: async () => {} },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = options => { route = options; return register(options) }
  const rt = createRuntime(ctx, { home })
  const call = async (endpoint, payload) => {
    const response = await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))
    return response.json()
  }
  return { call, rt, ctx }
}

test('a read-only window still serves session-events', async t => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-star-ro-'))
  const { call, rt, ctx } = start(home)
  t.after(async () => { await ctx.dispose(); rmSync(home, { recursive: true, force: true, maxRetries: 5 }) })
  rt.readOnly = () => 'another dsh holds the team'
  // The ownership check is a separate test; this one is only about the route class.
  rt.selfOf = () => 'b1'
  rt.botOf = id => (id === 'b1' ? { id } : undefined)
  const read = await call('session-events', { sessionId: 's-1' })
  assert.equal(read.ok, true)
  assert.equal(read.value.events.length, 1)
  const write = await call('set-prefs', { theme: 'mono' })
  assert.equal(write.error.code, 'bot/read-only')
})
