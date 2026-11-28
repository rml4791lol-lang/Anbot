// Boots a DS Bot team with no agent CLI on the machine and prints what an
// installation without Codex or Claude Code would see. Run by
// test/extras-no-cli.test.js in a child process, because the search folders are
// cached per process: only a new process starts with its PATH truly empty.
//
// This fixture never installs anything. `extras-install` would run a real global
// npm install, and a test must not change the machine it runs on; the refusal path
// is checked here, and the install itself is checked in extras-install.test.js with
// an injected runner.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime } from '../../index.js'
import { fakeContext } from '../fake-ctx.js'

const home = mkdtempSync(join(tmpdir(), 'ds-bot-no-cli-'))
const ctx = fakeContext()
const workspaces = new Map()
let sessions = 0
Object.assign(ctx, {
  workspaceRegistry: {
    get: id => workspaces.get(id),
    resolveByPath: async path => [...workspaces.values()].find(workspace => workspace.path === path),
    create: async (path) => {
      const workspace = { id: `w${workspaces.size + 1}`, path }
      workspaces.set(workspace.id, workspace)
      return workspace
    },
    archiveSession: async () => {},
  },
  sessionController: {
    create: async () => ({ sessionId: `s${++sessions}` }),
    resolveAgent: async (sessionId) => ({
      agent: {
        session: { id: sessionId },
        ctx: { tools: { register: () => () => {}, restrict: () => () => {} }, effect: execute => execute() },
        followup() {},
      },
    }),
    selectModel: async () => {},
  },
  sessionTitle: { rename: async () => {} },
  sessions: { flush: async () => {} },
})

let route
const register = ctx.connection.fetch.register
ctx.connection.fetch.register = (options) => {
  if (options.path === '/api/bot') route = options
  return register(options)
}

const call = async (endpoint, payload = {}) => {
  const response = await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))
  return response.json()
}

try {
  createRuntime(ctx, { home })
  const answer = {
    state: (await call('state', {})).ok,
    agents: await call('local-agents'),
    extras: await call('extras-list'),
  }
  const chosen = (answer.extras.value ?? []).map(entry => entry.id)
  answer.turnedOn = await call('extras-set', { chosen: [...chosen, 'claude-code'] })
  answer.after = await call('extras-list')
  process.stdout.write(`${JSON.stringify(answer)}\n`)
} finally {
  await ctx.dispose()
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
}
