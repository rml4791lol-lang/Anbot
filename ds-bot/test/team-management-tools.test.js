import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeApproval, fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const bot = (id, name, extra = {}) => ({ id, name, role: name, sessionId: id, instructions: '', createdAt: 1, ...extra })

// Chief, two more Main Bots, a manager-owned Writer in the group Ops, a Chief-owned
// Coder, a private Bot and an archived one.
const TEAM = {
  version: 1,
  revision: 1,
  mainBotIds: ['chief', 'leadA', 'idleLead'],
  bots: {
    chief: bot('chief', 'Chief', { role: 'Chief', createdAt: 1 }),
    leadA: bot('leadA', 'Lead A', { createdAt: 2 }),
    idleLead: bot('idleLead', 'Lead B', { createdAt: 3 }),
    writer: bot('writer', 'Writer', {
      createdAt: 4,
      createdBy: 'leadA',
      role: 'Write',
      instructions: 'Write the drafts.',
      managers: ['leadA'],
      model: 'deepseek/v4',
      effort: 'high',
      skillShortlist: [{ name: 'test-driven-development', purpose: 'when writing tests' }],
      spec: { domain: 'Drafts' },
      permission: 'review',
      category: 'research',
      color: 'blue',
      avatar: { shape: 'anbot' },
    }),
    coder: bot('coder', 'Coder', { createdAt: 5, createdBy: 'chief', role: 'Code', instructions: 'Write the code.', managers: ['chief'] }),
    diary: bot('diary', 'Diary', { createdAt: 6, role: 'Notes', instructions: 'Keep the diary.', private: true }),
    retired: bot('retired', 'Retired', { createdAt: 7, role: 'Old', instructions: 'Was a Bot.', archived: true }),
  },
  rooms: {
    r1: { id: 'r1', name: 'Ops', named: true, members: ['chief', 'leadA', 'writer'], admin: 'chief', mode: 'admin', log: [], seq: 0, seen: {}, sessions: {} },
  },
  exchanges: [],
  exchangeTurns: {},
  questions: {},
  prefs: {},
  revision: 0,
}

// An approval service that sends every request through the host's own approval listener,
// as DSH's approval service does, so manual-vs-automatic decisions can be observed.
function routedApproval() {
  const requests = []
  let ctx
  const approval = {
    requests,
    async request(request) {
      requests.push(request)
      // Run the host's approval listener chain: the last step stays pending, as DSH's own
      // answerer does until the user answers the card.
      const listeners = ctx.listeners.get('approval/request') ?? []
      const step = (index) => {
        if (index >= listeners.length) return new Promise(() => {})
        return listeners[index](request, () => step(index + 1))
      }
      return step(0)
    },
  }
  approval.attach = (value) => { ctx = value }
  return approval
}

const tick = (ms = 25) => new Promise(resolve => setTimeout(resolve, ms))

// Windows CI needs longer than one fixed sleep for a file-backed approval card to open.
const waitFor = async (predicate, { what = 'condition', timeout = 10_000, step = 25 } = {}) => {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = predicate()
    if (value) return value
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${what}`)
    await tick(step)
  }
}

const noManagers = (record) => record !== undefined && !Array.isArray(record.managers)

function start(team = TEAM, approval = fakeApproval('allowed-once')) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-team-tools-'))
  const project = join(home, 'project')
  const extra = join(home, 'extra')
  mkdirSync(project, { recursive: true })
  mkdirSync(extra, { recursive: true })
  // The Writer's saved folders live under the test home, never a real one.
  const seeded = {
    ...team,
    bots: Object.fromEntries(Object.entries(team.bots).map(([id, entry]) => [
      id,
      id === 'writer' ? { ...entry, workDir: project, extraDirs: [extra] } : entry,
    ])),
  }
  writeFileSync(join(home, 'state.json'), JSON.stringify(seeded))
  const ctx = fakeContext({ services: { approval } })
  approval.attach?.(ctx)
  let created = 0
  let eventSeq = 0
  // Feeds DSH-like session events to the host listeners, so rt.sendUser can open a real turn.
  const emitSession = (sessionId, event) => {
    for (const listener of ctx.listeners.get('session/event') ?? []) {
      if (listener.length < 2) continue
      const result = listener({ id: sessionId }, { seq: ++eventSeq, time: Date.now(), ...event })
      if (result !== undefined && typeof result.catch === 'function') result.catch(() => {})
    }
  }
  Object.assign(ctx, {
    llm: {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'v4' }],
      resolveModelInfo: async () => ({}),
    },
    sessionController: {
      create: async () => ({ sessionId: `new-${++created}` }),
      resolveAgent: async sessionId => ({ agent: { session: { id: sessionId, seq: 1 }, followup() {}, send() {}, inject() {} } }),
      selectModel: async () => {},
      prompt: async ({ requestId, sessionId, content }) => {
        emitSession(sessionId, { type: 'user/message', data: { content, source: { kind: 'user', rpcId: requestId } } })
        emitSession(sessionId, { type: 'turn/start', data: { turn: 1 } })
      },
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
    workspaceRegistry: {
      get: () => undefined,
      resolveByPath: async () => undefined,
      create: async path => ({ id: 'w1', path }),
      archiveSession: async () => {},
    },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  const rt = createRuntime(ctx, { home })
  const tool = (name, args, sessionId, extra = {}) => rt.teamTools.find(def => def.name === name).execute(args, { agent: { id: sessionId }, name, callId: `call-${name}`, arguments: args, ...extra })
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  const state = () => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
  const memoryFile = (botId) => {
    const dir = join(home, 'memory', 'bots', botId)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'MEMORY.md'), 'Remembered things.')
    return dir
  }
  const archivedMemory = () => readdirSync(join(home, 'memory', 'archive'))
  const rebuildLists = () => {
    const dir = join(home, 'rebuild-lists')
    return existsSync(dir) ? readdirSync(dir).filter(name => /^team-.*\.json$/.test(name)).map(name => join(dir, name)) : []
  }
  const stop = async () => {
    await ctx.dispose()
    removeHome(home)
  }
  // A real external-API token, created through the host's own management endpoint.
  const apiToken = async (scopes) => {
    const created = await rt.apiEndpoint('api-token-create', {
      name: `test-${scopes.join('-')}`,
      scopes,
      confirmHighRisk: scopes.includes('team:manage') || scopes.includes('approval'),
      targetScope: 'all_public',
    })
    return created.meta
  }
  return { ctx, rt, tool, call, state, home, memoryFile, archivedMemory, rebuildLists, approval, apiToken, emitSession, stop }
}

test('delete_bot belongs to a Main Bot', async (t) => {
  const env = start()
  t.after(env.stop)
  assert.equal(await env.tool('delete_bot', { bot: 'Writer' }, 'writer'), 'Only a Main Bot can delete Bots.')
  assert.equal(env.state().bots.writer.name, 'Writer')
})

test('delete_bot names the team when the target does not exist', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Nobody' }, 'chief')
  assert.match(out, /^No Bot named Nobody\. Team: /)
  assert.match(out, /Chief/)
})

test('delete_bot refuses a Main Bot before writing anything', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Lead A' }, 'chief')
  assert.match(out, /A Main Bot cannot be deleted; remove its Main Bot role first/)
  assert.deepEqual(env.rebuildLists(), [])
  assert.equal(env.approval.requests.length, 0)
  assert.equal(env.state().bots.leadA.name, 'Lead A')
})

test('delete_bot refuses a private Bot itself, though production refuses it first in privacy.js', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Diary' }, 'chief')
  assert.match(out, /Not deleted: Diary is a private Bot, and only the user can delete it/)
  assert.equal(env.state().bots.diary.name, 'Diary')
  assert.deepEqual(env.rebuildLists(), [])
})

test('delete_bot writes a complete rebuild list before the confirmation card, then archives', async (t) => {
  let listAtRequest = []
  let env
  const approval = fakeApproval((_count, request) => {
    listAtRequest = env.rebuildLists()
    assert.match(request.reason, /Archive Writer/)
    assert.match(request.displayReason.en, /rebuild list/)
    return 'allowed-once'
  })
  env = start(TEAM, approval)
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  const [path] = env.rebuildLists()
  assert.equal(listAtRequest.length, 1, 'the rebuild list existed before the card was shown')
  assert.ok(path !== undefined, 'the rebuild list file was written')
  assert.ok(out.includes(path), `the result names the file: ${out}`)
  assert.match(out, /^Archived Writer\./)
  assert.match(out, /restore/i)
  const list = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(typeof list.approvedAt, 'string')
  assert.equal(list.deletedBot.id, 'writer')
  assert.equal(list.deletedBot.name, 'Writer')
  assert.equal(typeof list.exportedAt, 'string')
  assert.deepEqual(list.mainBotIds, ['chief', 'leadA', 'idleLead'])
  assert.deepEqual(list.rooms, [{ id: 'r1', name: 'Ops' }])
  const written = list.bots.find(entry => entry.id === 'writer')
  assert.deepEqual(
    { name: written.name, role: written.role, instructions: written.instructions, groups: written.groups },
    { name: 'Writer', role: 'Write', instructions: 'Write the drafts.', groups: [{ id: 'r1', name: 'Ops' }] },
  )
  assert.equal(written.model, 'deepseek/v4')
  assert.equal(written.effort, 'high')
  assert.equal(typeof written.workDir, 'string')
  assert.deepEqual(written.extraDirs, [join(env.home, 'extra')])
  assert.deepEqual(written.skillShortlist, [{ name: 'test-driven-development', purpose: 'when writing tests' }])
  assert.deepEqual(written.spec, { domain: 'Drafts' })
  assert.deepEqual(written.managers, ['leadA'])
  assert.equal(written.permission, 'review')
  assert.equal(written.category, 'research')
  assert.equal(written.createdBy, 'leadA')
  assert.equal(written.archived, false)
  assert.equal(written.private, false)
  assert.equal(written.color, 'blue')
  assert.deepEqual(written.avatar, { shape: 'anbot' })
  // Every other Bot is in the list too, with its groups; the Coder is in none.
  assert.deepEqual(list.bots.map(entry => entry.id).sort(), ['chief', 'coder', 'diary', 'idleLead', 'leadA', 'retired', 'writer'])
  assert.deepEqual(list.bots.find(entry => entry.id === 'coder').groups, [])
  assert.equal(list.bots.find(entry => entry.id === 'retired').archived, true)
  // The approval card names the Bot and its consequences, in both interface languages.
  const request = env.approval.requests[0]
  assert.equal(request.toolName, 'delete_bot')
  assert.equal(request.callId, 'call-delete_bot')
  assert.match(request.reason, /Writer/)
  assert.match(request.reason, /stops taking new work/)
  assert.match(request.reason, /chats, groups, memory/)
  assert.match(request.reason, /restore/)
  assert.match(request.reason, /rebuild list/)
  // Archiving does not end the chat or drop the group memberships, so the card must not say so.
  assert.doesNotMatch(request.reason, /chats will end|leave its group chats/)
  assert.doesNotMatch(request.displayReason.en, /chats will end|leave its group chats/)
  assert.doesNotMatch(request.displayReason.zh, /聊天会结束|退出所有群聊/)
  assert.match(request.displayReason.zh, /不再接新活/)
  assert.equal(typeof request.displayReason.en, 'string')
  assert.equal(typeof request.displayReason.zh, 'string')
  assert.match(request.displayReason.en, /Writer/)
  assert.match(out, /stops taking new work/)
  // The Bot keeps its record, its chat, its groups and its memory: an archive is restorable.
  assert.equal(env.state().bots.writer.archived, true)
  assert.equal(env.state().bots.writer.sessionId, 'writer')
  assert.equal(env.state().rooms.r1.members.includes('writer'), true)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
})

test('delete_bot permanent: true deletes the Bot and reports the archived memory', async (t) => {
  const env = start()
  t.after(env.stop)
  env.memoryFile('writer')
  const out = await env.tool('delete_bot', { bot: 'Writer', permanent: true }, 'chief')
  assert.match(out, /^Deleted Writer for good\./)
  assert.match(out, /memory is archived/)
  assert.match(out, /Rebuild list: /)
  assert.equal(env.state().bots.writer, undefined)
  assert.equal(env.state().rooms.r1.members.includes('writer'), false)
  assert.equal(existsSync(join(env.home, 'memory', 'bots', 'writer')), false)
  assert.ok(env.archivedMemory().some(name => name.startsWith('writer-')))
})

test('a permanent delete says the memory was not archived when nothing was stored', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Writer', permanent: true }, 'chief')
  assert.match(out, /^Deleted Writer for good\./)
  assert.match(out, /memory was not archived/)
})

test('a rejected delete_bot keeps the Bot but leaves the rebuild list', async (t) => {
  const env = start(TEAM, fakeApproval('rejected'))
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  assert.match(out, /^Nothing was archived/)
  assert.match(out, /did not approve|rejected/)
  assert.equal(env.state().bots.writer.archived, undefined)
  assert.equal(env.state().rooms.r1.members.includes('writer'), true)
  const [path] = env.rebuildLists()
  assert.ok(path !== undefined)
  assert.ok(out.includes(path))
  assert.match(await env.tool('delete_bot', { bot: 'Writer' }, 'chief'), /^Nothing was archived/)
})

test('a rejected permanent delete changes nothing', async (t) => {
  const env = start(TEAM, fakeApproval('cancelled'))
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Writer', permanent: true }, 'chief')
  assert.match(out, /^Nothing was deleted/)
  assert.match(out, /approval was cancelled/)
  assert.equal(env.state().bots.writer.name, 'Writer')
  assert.equal(env.approval.requests.length, 1)
})

test('an already archived Bot needs permanent: true, and can be deleted for good', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('delete_bot', { bot: 'Retired' }, 'chief')
  assert.match(out, /^Retired is already archived/)
  assert.match(out, /permanent: true/)
  assert.deepEqual(env.rebuildLists(), [])
  assert.equal(env.approval.requests.length, 0)
  const removed = await env.tool('delete_bot', { bot: 'Retired', permanent: true }, 'chief')
  assert.match(removed, /^Deleted Retired for good\./)
  assert.equal(env.state().bots.retired, undefined)
})

test('an archive that is not possible falls back to deleting, as the card says', async (t) => {
  const leading = {
    ...TEAM,
    rooms: {
      ...TEAM.rooms,
      r2: { id: 'r2', name: 'Review', named: true, members: ['chief', 'writer'], admin: 'writer', mode: 'admin', log: [], seq: 0, seen: {}, sessions: {} },
    },
  }
  const env = start(leading)
  t.after(env.stop)
  // A real chat turn: the card is shown, discloses the fallback, and the approved action deletes.
  await env.rt.sendUser({ sessionId: 'chief', content: [{ type: 'text', text: 'archive Writer' }], requestId: 'ui:request:2' })
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  // The card says in advance that this one Bot will be deleted because it leads a group.
  assert.equal(env.approval.requests.length, 1)
  assert.match(env.approval.requests[0].reason, /cannot be archived/)
  assert.match(env.approval.requests[0].reason, /deleted for good instead/)
  assert.match(out, /Archiving Writer was not possible/)
  assert.match(out, /deleted for good instead/)
  assert.equal(env.state().bots.writer, undefined)
})

test('an archive that fails for another reason changes nothing and does not fall back to delete', async (t) => {
  const env = start()
  t.after(env.stop)
  const save = env.rt.save.bind(env.rt)
  // Archiving succeeds in memory but the save fails: setFlags throws after setting the flag.
  env.rt.save = async () => { throw new Error('the disk is full') }
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  env.rt.save = save
  assert.match(out, /^Nothing was archived: the disk is full/)
  assert.equal(out.includes('deleted for good instead'), false)
  assert.equal(env.rt.botOf('writer') !== undefined, true, 'the Bot was not deleted')
  assert.equal(env.rt.botOf('writer').archived, undefined, 'the flag was put back')
  assert.equal(env.state().bots.writer !== undefined, true, 'the saved team still has the Bot')
  assert.equal(env.state().rooms.r1.members.includes('writer'), true)
})

test('an approved rebuild list that cannot be updated says approvedAt is missing', async (t) => {
  let env
  let listPath
  const approval = fakeApproval(() => {
    // The pre-approval list is on disk when the card opens; then its folder is broken so
    // the post-approval rewrite fails.
    listPath = env.rebuildLists()[0]
    const dir = join(env.home, 'rebuild-lists')
    rmSync(dir, { recursive: true })
    writeFileSync(dir, 'not a folder any more')
    return 'allowed-once'
  })
  env = start(TEAM, approval)
  t.after(env.stop)
  const warnings = []
  const warn = env.rt.warn
  env.rt.warn = (message) => { warnings.push(String(message)) }
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  env.rt.warn = warn
  assert.ok(listPath !== undefined, 'the pre-approval list was written')
  assert.ok(out.includes(listPath))
  assert.match(out, /could not be updated with approvedAt/)
  assert.ok(warnings.some(message => /not updated after the approval/.test(message)), 'the failure is logged')
  assert.equal(env.state().bots.writer.archived, true)
})

test('an external API run deletes a Bot directly, with a rebuild list and no card', async (t) => {
  const env = start()
  t.after(env.stop)
  // A real run message with a token created through the host: rt.sendUser prompts the Bot
  // with the run's api rpcId, and the user/message path records it for the turn.
  const meta = await env.apiToken(['read', 'message', 'team:manage'])
  const requestId = `api:${meta.keyId}:run-1`
  await env.rt.sendUser({ sessionId: 'chief', content: [{ type: 'text', text: 'delete Writer' }], requestId })
  assert.equal(env.rt.live.get('chief')?.triggerRpcId, requestId)
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  assert.equal(env.approval.requests.length, 0, 'an external run skips the confirmation card')
  assert.match(out, /^Archived Writer\./)
  const [path] = env.rebuildLists()
  assert.ok(path !== undefined, 'the rebuild list was written')
  assert.ok(out.includes(path), 'the result returns the rebuild list path')
  assert.equal(env.state().bots.writer.archived, true)
})

test('an external run cannot fall back to deleting a group admin without permanent: true', async (t) => {
  const leading = {
    ...TEAM,
    rooms: {
      ...TEAM.rooms,
      r2: { id: 'r2', name: 'Review', named: true, members: ['chief', 'writer'], admin: 'writer', mode: 'admin', log: [], seq: 0, seen: {}, sessions: {} },
    },
  }
  const env = start(leading)
  t.after(env.stop)
  const meta = await env.apiToken(['read', 'message', 'team:manage'])
  await env.rt.sendUser({ sessionId: 'chief', content: [{ type: 'text', text: 'archive Writer' }], requestId: `api:${meta.keyId}:run-3` })
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  assert.equal(out, 'Nothing was archived: Writer administers group "Review"; call again with permanent: true to delete it for good.')
  assert.deepEqual(env.rebuildLists(), [], 'nothing was written before the refusal')
  assert.equal(env.approval.requests.length, 0, 'an external run has no card')
  assert.equal(env.state().bots.writer.archived, undefined)
  assert.equal(env.state().bots.writer.name, 'Writer')
})

test('an external run keeps the Main Bot and private Bot guards', async (t) => {
  const env = start()
  t.after(env.stop)
  const meta = await env.apiToken(['read', 'message', 'team:manage'])
  await env.rt.sendUser({ sessionId: 'chief', content: [{ type: 'text', text: 'delete Bots' }], requestId: `api:${meta.keyId}:run-4` })
  const main = await env.tool('delete_bot', { bot: 'Lead A' }, 'chief')
  assert.match(main, /A Main Bot cannot be deleted; remove its Main Bot role first/)
  const priv = await env.tool('delete_bot', { bot: 'Diary' }, 'chief')
  assert.match(priv, /only the user can delete it/)
  assert.equal(env.approval.requests.length, 0)
  assert.deepEqual(env.rebuildLists(), [])
  assert.equal(env.state().bots.leadA.name, 'Lead A')
  assert.equal(env.state().bots.diary.name, 'Diary')
})

test('a later chat turn is not judged external after an API turn', async (t) => {
  const env = start()
  t.after(env.stop)
  const meta = await env.apiToken(['read', 'message', 'team:manage'])
  const apiRequestId = `api:${meta.keyId}:run-5`
  await env.rt.sendUser({ sessionId: 'chief', content: [{ type: 'text', text: 'from the API' }], requestId: apiRequestId })
  assert.equal(env.rt.live.get('chief')?.triggerRpcId, apiRequestId)
  // The next turn starts from a chat message: turn/start clears the previous turn's rpcId.
  await env.rt.sendUser({ sessionId: 'chief', content: [{ type: 'text', text: 'from the chat' }], requestId: 'ui:request:3' })
  assert.equal(env.rt.live.get('chief')?.triggerRpcId, undefined)
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  assert.equal(env.approval.requests.length, 1, 'a chat turn still asks on the card')
  assert.match(out, /^Archived Writer\./)
  assert.equal(env.state().bots.writer.archived, true)
})

test('a queued API message during a running chat turn is kept for the next turn', async (t) => {
  const env = start()
  t.after(env.stop)
  env.emitSession('chief', { type: 'turn/start', data: { turn: 2 } })
  assert.equal(env.rt.live.get('chief')?.triggerRpcId, undefined)
  // The turn has already done work, so a message that arrives now opens the next turn.
  env.emitSession('chief', { type: 'tool/call', data: { callId: 'c1', name: 'read' } })
  env.emitSession('chief', { type: 'user/message', data: { content: [{ type: 'text', text: 'later' }], source: { kind: 'user', rpcId: 'api:queued:run' } } })
  const live = env.rt.live.get('chief')
  assert.equal(live.triggerRpcId, undefined, 'the running turn is not marked external')
  assert.equal(live.pendingTriggerRpcId, 'api:queued:run', 'the queued message is kept for the next turn')
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  assert.equal(env.approval.requests.length, 1, 'the running chat turn still asks on the card')
  assert.match(out, /^Archived Writer\./)
})

test('an external token without team:manage cannot delete a Bot', async (t) => {
  const env = start()
  t.after(env.stop)
  const meta = await env.apiToken(['read', 'message'])
  await env.rt.sendUser({ sessionId: 'chief', content: [{ type: 'text', text: 'delete Writer' }], requestId: `api:${meta.keyId}:run-6` })
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  assert.equal(out, 'Not deleted: this API/MCP token does not have the team:manage scope that Bot deletion requires. Ask the user to add it to the token first.')
  assert.deepEqual(env.rebuildLists(), [], 'nothing was written')
  assert.equal(env.approval.requests.length, 0)
  assert.equal(env.state().bots.writer.name, 'Writer')
})

test('a revoked external token cannot delete a Bot', async (t) => {
  const env = start()
  t.after(env.stop)
  const meta = await env.apiToken(['read', 'message', 'team:manage'])
  await env.rt.apiEndpoint('api-token-revoke', { keyId: meta.keyId })
  await env.rt.sendUser({ sessionId: 'chief', content: [{ type: 'text', text: 'delete Writer' }], requestId: `api:${meta.keyId}:run-7` })
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  assert.match(out, /does not have the team:manage scope/)
  assert.deepEqual(env.rebuildLists(), [])
  assert.equal(env.state().bots.writer.name, 'Writer')
})

test('an external API run can delete a Bot for good', async (t) => {
  const env = start()
  t.after(env.stop)
  const meta = await env.apiToken(['read', 'message', 'team:manage'])
  await env.rt.sendUser({ sessionId: 'chief', content: [{ type: 'text', text: 'delete Writer' }], requestId: `api:${meta.keyId}:run-2` })
  const out = await env.tool('delete_bot', { bot: 'Writer', permanent: true }, 'chief')
  assert.equal(env.approval.requests.length, 0, 'an external run skips the confirmation card')
  assert.match(out, /^Deleted Writer for good\./)
  const [path] = env.rebuildLists()
  assert.ok(path !== undefined)
  assert.ok(out.includes(path))
  assert.equal(env.state().bots.writer, undefined)
})

test('the API task origin guard is defence in depth (delete_bot is hidden in tasks)', async (t) => {
  const env = start()
  t.after(env.stop)
  // TASK_HIDDEN_TEAM_TOOLS hides delete_bot in a background task, so production never
  // offers this call; the check still settles where a task origin is present.
  env.rt.taskBySession = () => ({ task: { origin: 'api' } })
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  // A task record carries no token id, so the scope cannot be proved and the call is refused.
  assert.match(out, /^Not deleted: this API\/MCP token does not have the team:manage scope/)
  assert.equal(env.approval.requests.length, 0)
  assert.deepEqual(env.rebuildLists(), [])
  assert.equal(env.state().bots.writer.name, 'Writer')
})

test('a chat turn still asks the user on the card', async (t) => {
  const env = start()
  t.after(env.stop)
  // The same real path with a UI request id: a chat turn, so the card asks the user.
  await env.rt.sendUser({ sessionId: 'chief', content: [{ type: 'text', text: 'delete Writer' }], requestId: 'ui:request:1' })
  assert.equal(env.rt.live.get('chief')?.triggerRpcId, 'ui:request:1')
  const out = await env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  assert.equal(env.approval.requests.length, 1, 'a chat turn asks the user on the card')
  assert.match(env.approval.requests[0].reason, /Archive Writer/)
  assert.match(out, /^Archived Writer\./)
  assert.equal(env.state().bots.writer.archived, true)
})


test('a Bot deletion is never decided by the automatic reviewer', async (t) => {
  const reviewTeam = { ...TEAM, bots: { ...TEAM.bots, chief: { ...TEAM.bots.chief, permission: 'review' } } }
  const approval = routedApproval()
  const env = start(reviewTeam, approval)
  t.after(env.stop)
  const pending = env.tool('delete_bot', { bot: 'Writer' }, 'chief')
  const view = await waitFor(() => env.rt.approvalsView()[0], { what: 'the deletion card' })
  assert.equal('review' in view, false, 'no automatic review runs for a Bot deletion')
  // A normal tool call would start the automatic review under the same permission.
  const other = env.rt.requestActionApproval({ agent: { id: 'chief' }, toolName: 'bash', reason: 'run the tests' }, { kind: 'shell' })
  const reviewed = await waitFor(
    () => env.rt.approvalsView().find(entry => entry.tool === 'bash' && 'review' in entry),
    { what: 'the automatic review of a normal action' },
  )
  assert.ok(reviewed !== undefined)
  env.rt.answerApproval(view.id, 'reject')
  for (const entry of env.rt.approvalsView()) env.rt.answerApproval(entry.id, 'reject')
  assert.match(await pending, /^Nothing was archived/)
  await other.catch(() => {})
  assert.equal(env.state().bots.writer.name, 'Writer')
})

test('list_bots marks an archived Bot as taking no new work', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('list_bots', {}, 'chief')
  assert.match(out, /Retired \(Old, archived: it takes no new work\)/)
})

test('set_main_bot belongs to a Main Bot', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Coder' }, 'writer')
  assert.equal(out, 'Only a Main Bot can set Main Bot status.')
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
})

test('set_main_bot promotes a professional Bot, appends it, and drops its managers', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Writer' }, 'chief')
  assert.match(out, /^Made Writer a Main Bot/)
  assert.match(out, /4 Main Bots/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead', 'writer'])
  assert.equal(noManagers(env.state().bots.writer), true)
})

test('set_main_bot with primary makes the promoted Bot the sidebar tile', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Writer', primary: true }, 'chief')
  assert.match(out, /first one/)
  assert.deepEqual(env.state().mainBotIds, ['writer', 'chief', 'leadA', 'idleLead'])
})

test('set_main_bot moves an existing Main Bot to the front when primary is true', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Lead A', primary: true }, 'chief')
  assert.match(out, /^Made Lead A the first Main Bot/)
  assert.deepEqual(env.state().mainBotIds, ['leadA', 'chief', 'idleLead'])
})

test('any Main Bot may change the status, not only the first one', async (t) => {
  const env = start()
  t.after(env.stop)
  assert.match(await env.tool('set_main_bot', { bot: 'Coder' }, 'leadA'), /^Made Coder a Main Bot/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead', 'coder'])
  assert.equal(noManagers(env.state().bots.coder), true)
})

test('the sidebar set-main path drops managers in the same transaction as the role', async (t) => {
  const env = start()
  t.after(env.stop)
  let saves = 0
  const save = env.rt.save.bind(env.rt)
  env.rt.save = (...args) => { saves += 1; return save(...args) }
  const result = await env.call('set-main', { id: 'writer', main: true })
  assert.equal(result.ok, true)
  assert.equal(saves, 1, 'the role and the managers leave in one save')
  const saved = env.state()
  assert.equal(saved.mainBotIds.includes('writer'), true)
  assert.equal('managers' in saved.bots.writer, false)
})

test('set_main_bot removes an ordinary Main Bot role and keeps its record', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Lead B', main: false }, 'chief')
  assert.match(out, /^Removed Lead B's Main Bot role\./)
  assert.match(out, /2 Main Bots/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA'])
  assert.equal(env.state().bots.idleLead.name, 'Lead B')
})

test('set_main_bot refuses to demote the caller itself', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Chief', main: false }, 'chief')
  assert.match(out, /cannot demote yourself/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
})

test('set_main_bot names the only Main Bot instead of demoting it', async (t) => {
  const env = start({ ...TEAM, mainBotIds: ['chief'] })
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Chief', main: false }, 'chief')
  assert.match(out, /^Chief is the only Main Bot\./)
  assert.match(out, /Promote another Bot with set_main_bot first/)
  assert.deepEqual(env.state().mainBotIds, ['chief'])
})

test('set_main_bot refuses to demote a Main Bot that still manages professional Bots', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Lead A', main: false }, 'chief')
  assert.match(out, /still manages Writer/)
  assert.match(out, /another manager with update_bot/)
  assert.match(out, /ask Lead A to remove itself/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
  assert.deepEqual(env.state().bots.writer.managers, ['leadA'])
})

test('a lead is told the two-step handoff it can do itself', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Lead A', main: false }, 'idleLead')
  assert.match(out, /still manages Writer/)
  assert.match(out, /Add yourself to its managers with update_bot/)
  assert.match(out, /ask Lead A to remove itself with update_bot/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
  assert.deepEqual(env.state().bots.writer.managers, ['leadA'])
})

test('set_main_bot refuses to promote a private Bot and points at the fix', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Diary' }, 'chief')
  assert.match(out, /Diary is private/)
  assert.match(out, /make it non-private first/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
})

test('set_main_bot refuses to promote an archived Bot and points at the restore', async (t) => {
  const env = start()
  t.after(env.stop)
  const out = await env.tool('set_main_bot', { bot: 'Retired' }, 'chief')
  assert.match(out, /Retired is archived/)
  assert.match(out, /Restore it from its card first/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
})

test('set_main_bot names the team when the target does not exist, and demoting a non-Main changes nothing', async (t) => {
  const env = start()
  t.after(env.stop)
  assert.match(await env.tool('set_main_bot', { bot: 'Nobody' }, 'chief'), /^No Bot named Nobody\. Team: /)
  assert.match(await env.tool('set_main_bot', { bot: 'Writer', main: false }, 'chief'), /not a Main Bot/)
  assert.deepEqual(env.state().mainBotIds, ['chief', 'leadA', 'idleLead'])
})
