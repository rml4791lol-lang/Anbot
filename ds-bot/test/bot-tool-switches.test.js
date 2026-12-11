import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { BROWSER_ALLOWED } from '../src/shared/browser-endpoints.js'

// A tool scope that behaves like DSH's: an Agent's own registrations are its own
// tools, restrict() masks only the inherited ones, and a name the Agent
// registered itself cannot be restricted. The Session's own tools (bash and the
// like) live in the Session's scope: the Agent inherits them, the global view
// does not have them, and restrict() masks them.
// `parentSessions` makes a Session a DSH subagent child: its header carries
// `origin: 'subagent'` and the Session that started it, as a workflow child does.
// `forks` makes a Session a plain fork of another: its header names the Session it was
// forked from and carries no subagent origin.
function toolScope({ globalTools = [], sessionTools = {}, sessions = [], parentSessions = {}, forks = {} } = {}) {
  const globalNames = new Set(globalTools.map(tool => tool.name))
  const agents = []
  const scopes = new Map()
  for (const sessionId of sessions) {
    const registered = new Map()
    const denied = new Set()
    const inherited = new Set((sessionTools[sessionId] ?? []).map(tool => tool.name))
    const parent = parentSessions[sessionId]
    const forked = forks[sessionId]
    const header = parent !== undefined
      ? { id: sessionId, parentSession: parent, origin: 'subagent' }
      : forked === undefined ? undefined : { id: sessionId, parentSession: forked }
    const agent = {
      id: `agent-${sessionId}`,
      session: header === undefined ? { id: sessionId } : { id: sessionId, header },
      ctx: {
        tools: {
          register(tool) {
            registered.set(tool.name, tool)
            return () => { registered.delete(tool.name) }
          },
          restrict(filter) {
            const names = [...(filter?.deny ?? [])]
            const unknown = names.filter(name => !globalNames.has(name) && !inherited.has(name))
            if (unknown.length > 0) throw new Error(`tools.restrict() names unknown global tool ${unknown.join(', ')}`)
            names.forEach(name => denied.add(name))
            return () => { names.forEach(name => denied.delete(name)) }
          },
        },
        effect: () => () => {},
        on: () => () => {},
      },
    }
    agents.push(agent)
    scopes.set(sessionId, { registered, denied })
  }
  const schemas = scope => {
    if (scope === undefined) return globalTools.map(tool => ({ name: tool.name, description: tool.description ?? '' }))
    const state = scopes.get(scope.session?.id)
    const own = [...(state?.registered.values() ?? [])]
    const session = sessionTools[scope.session?.id] ?? []
    return [...own, ...session, ...globalTools]
      .filter(tool => !state?.denied.has(tool.name))
      .map(tool => ({ name: tool.name, description: tool.description ?? '' }))
  }
  return {
    agents: { list: () => agents, get: id => agents.find(agent => agent.session.id === id) },
    schemas,
    scopes,
    globalNames,
  }
}

function startRuntime({ state, services = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'anbot-tool-switches-'))
  if (state) writeFileSync(join(home, 'state.json'), JSON.stringify(state))
  const ctx = fakeContext({ services })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => {
    route = options
    return register(options)
  }
  const rt = createRuntime(ctx, {
    home,
    // Avoid live network fetches during unit tests unless explicitly injected.
    pluginFetch: async () => { throw new Error('offline in test') },
  })
  const call = async (endpoint, payload) => {
    const response = await route.fetch(new Request('http://localhost/api/bot', {
      method: 'POST',
      body: JSON.stringify({ endpoint, payload }),
    }))
    return response.json()
  }
  const stop = async () => {
    await ctx.dispose()
    removeHome(home)
  }
  return { ctx, rt, call, stop, home }
}

const TEAM = {
  version: 1,
  mainBotIds: ['bot-a'],
  bots: {
    'bot-a': { id: 'bot-a', name: 'Alpha', role: 'Lead', capabilities: [], packs: [] },
    'bot-b': { id: 'bot-b', name: 'Beta', role: 'Helper', capabilities: [], packs: [] },
  },
  rooms: {},
}

const namesOf = view => view.groups.flatMap(group => group.tools.map(tool => tool.name))
const toolOf = (view, name) => view.groups.flatMap(group => group.tools).find(tool => tool.name === name)

test('a Bot lists the tools the runtime really has, and not the connector tools', async (t) => {
  const scope = toolScope({
    globalTools: [{ name: 'bash', description: 'Run a shell command.' }],
    sessions: ['bot-a'],
  })
  const { ctx, rt, call, stop } = startRuntime({ state: TEAM, services: { agents: scope.agents } })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()

  const res = await call('bot-tools', { botId: 'bot-a' })
  assert.equal(res.ok, true)
  const names = namesOf(res.value)
  assert.ok(names.includes('delegate_work'), 'a runtime team tool is listed')
  assert.ok(names.includes('bash'), 'a DSH built-in tool is listed')
  assert.equal(res.value.live, true, 'a Bot with a live Agent lists that Agent\'s own tools')
  assert.equal(res.value.localAgent, false)
  // The connector tools keep their own switch, so the card does not repeat them.
  assert.equal(names.some(name => name.startsWith('mcp__')), false)
})

test('a tool the user turned off is hidden from the model and refused', async (t) => {
  const scope = toolScope({
    globalTools: [{ name: 'bash', description: 'Run a shell command.' }],
    sessions: ['bot-a', 'bot-b'],
  })
  const { ctx, rt, call, stop } = startRuntime({ state: TEAM, services: { agents: scope.agents } })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()

  const before = scope.scopes.get('bot-a')
  assert.equal(before.registered.has('delegate_work'), true, 'the team tool starts in the Agent\'s scope')

  const off = await call('bot-tool-toggle', { botId: 'bot-a', name: 'delegate_work', enabled: false })
  assert.equal(off.ok, true)
  assert.equal(toolOf(off.value, 'delegate_work').on, false)

  // The model is not offered it, and the Agent\'s own scope no longer holds it.
  assert.equal(rt.hiddenSessionTools('bot-a').has('delegate_work'), true)
  assert.equal(before.registered.has('delegate_work'), false)
  // An inherited DSH tool is masked with restrict(), not unmounted.
  assert.equal(scope.scopes.get('bot-a').denied.has('bash'), false)

  // A call to it is refused, and the reason names the switch.
  const guard = ctx.guards[0]
  const refusal = guard({ agent: { id: 'bot-a' }, name: 'delegate_work', arguments: {} })
  assert.match(refusal, /tool switches/i)

  // Another Bot keeps the tool.
  assert.equal(rt.hiddenSessionTools('bot-b').has('delegate_work'), false)
  assert.equal(scope.scopes.get('bot-b').registered.has('delegate_work'), true)
  assert.equal(guard({ agent: { id: 'bot-b' }, name: 'delegate_work', arguments: {} }), undefined)
})

test('a DSH built-in tool the user turned off is masked for that Bot alone', async (t) => {
  const scope = toolScope({
    globalTools: [{ name: 'bash', description: 'Run a shell command.' }],
    sessions: ['bot-a', 'bot-b'],
  })
  const { ctx, rt, call, stop } = startRuntime({ state: TEAM, services: { agents: scope.agents } })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()

  const off = await call('bot-tool-toggle', { botId: 'bot-a', name: 'bash', enabled: false })
  assert.equal(off.ok, true)
  assert.equal(toolOf(off.value, 'bash').on, false)
  assert.equal(rt.hiddenSessionTools('bot-a').has('bash'), true)
  assert.equal(scope.scopes.get('bot-a').denied.has('bash'), true)
  assert.equal(scope.scopes.get('bot-b').denied.has('bash'), false)
  assert.equal(rt.hiddenSessionTools('bot-b').has('bash'), false)
})

test('a tool that lives in the Session stays in the card, so it can be turned back on', async (t) => {
  const scope = toolScope({
    globalTools: [{ name: 'web_search', description: 'Search the web.' }],
    sessionTools: { 'bot-a': [{ name: 'bash', description: 'Run a shell command.' }] },
    sessions: ['bot-a'],
  })
  const { ctx, rt, call, stop } = startRuntime({ state: TEAM, services: { agents: scope.agents } })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()

  const on = await call('bot-tools', { botId: 'bot-a' })
  assert.ok(namesOf(on.value).includes('bash'), 'the Session tool is listed while it is on')

  // Turning it off masks it, and a masked tool leaves the tool views.
  const off = await call('bot-tool-toggle', { botId: 'bot-a', name: 'bash', enabled: false })
  assert.equal(off.ok, true)
  assert.equal(scope.scopes.get('bot-a').denied.has('bash'), true)
  assert.equal(toolOf(off.value, 'bash')?.on, false, 'the masked tool is still listed, as off')
  assert.deepEqual(off.value.ignored, [], 'a masked tool is not ignored as gone')

  // And it can be turned back on.
  const back = await call('bot-tool-toggle', { botId: 'bot-a', name: 'bash', enabled: true })
  assert.equal(back.ok, true)
  assert.equal(toolOf(back.value, 'bash')?.on, true)
  assert.equal(scope.scopes.get('bot-a').denied.has('bash'), false)
})

test('turning a tool back on gives it back, and turning all on clears the list', async (t) => {
  const scope = toolScope({
    globalTools: [{ name: 'bash', description: 'Run a shell command.' }],
    sessions: ['bot-a'],
  })
  const { ctx, rt, call, stop } = startRuntime({ state: TEAM, services: { agents: scope.agents } })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()

  await call('bot-tool-toggle', { botId: 'bot-a', name: 'delegate_work', enabled: false })
  await call('bot-tool-toggle', { botId: 'bot-a', name: 'bash', enabled: false })
  assert.equal(rt.hiddenSessionTools('bot-a').has('delegate_work'), true)

  const back = await call('bot-tool-toggle', { botId: 'bot-a', name: 'delegate_work', enabled: true })
  assert.equal(back.ok, true)
  assert.equal(toolOf(back.value, 'delegate_work').on, true)
  assert.equal(rt.hiddenSessionTools('bot-a').has('delegate_work'), false)
  assert.equal(scope.scopes.get('bot-a').registered.has('delegate_work'), true)
  assert.equal(scope.scopes.get('bot-a').denied.has('bash'), true, 'the other tool stays off')

  const all = await call('bot-tools-reset', { botId: 'bot-a' })
  assert.equal(all.ok, true)
  assert.equal(rt.state.bots['bot-a'].toolsOff, undefined, 'an empty list is not saved')
  assert.equal(rt.hiddenSessionTools('bot-a').has('bash'), false)
  assert.equal(scope.scopes.get('bot-a').denied.has('bash'), false)
})

test('a saved name that no longer exists is reported, and the read does not change the saved list', async (t) => {
  const scope = toolScope({ globalTools: [{ name: 'bash', description: 'Run a shell command.' }], sessions: ['bot-a'] })
  const { ctx, rt, call, stop, home } = startRuntime({
    state: {
      ...TEAM,
      bots: {
        ...TEAM.bots,
        'bot-a': { ...TEAM.bots['bot-a'], toolsOff: ['gone_tool', 'bash'] },
      },
    },
    services: { agents: scope.agents },
  })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()
  const file = join(home, 'state.json')
  const before = readFileSync(file, 'utf8')

  const res = await call('bot-tools', { botId: 'bot-a' })
  assert.equal(res.ok, true, 'the read does not fail on an unknown name')
  assert.deepEqual(res.value.ignored, ['gone_tool'], 'the stale name is reported')
  assert.equal(toolOf(res.value, 'bash').on, false, 'the known tool keeps its own switch')
  assert.equal(toolOf(res.value, 'delegate_work').on, true, 'no other tool is opened by the stale name')
  assert.equal(rt.hiddenSessionTools('bot-a').has('bash'), true)
  // The read only reports it: the list and the file stay as they were.
  assert.deepEqual(rt.state.bots['bot-a'].toolsOff, ['gone_tool', 'bash'])
  assert.equal(readFileSync(file, 'utf8'), before, 'the read does not write the state file')
})

test('the next save of that Bot\'s switches drops a name that no longer exists', async (t) => {
  const scope = toolScope({ globalTools: [{ name: 'bash', description: 'Run a shell command.' }], sessions: ['bot-a'] })
  const { ctx, rt, call, stop, home } = startRuntime({
    state: {
      ...TEAM,
      bots: {
        ...TEAM.bots,
        'bot-a': { ...TEAM.bots['bot-a'], toolsOff: ['gone_tool', 'bash'] },
      },
    },
    services: { agents: scope.agents },
  })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()

  const off = await call('bot-tool-toggle', { botId: 'bot-a', name: 'delegate_work', enabled: false })
  assert.equal(off.ok, true)
  assert.deepEqual([...rt.state.bots['bot-a'].toolsOff].sort(), ['bash', 'delegate_work'], 'the stale name left with the save')
  assert.doesNotMatch(readFileSync(join(home, 'state.json'), 'utf8'), /gone_tool/, 'the file on disk has no stale name')
  assert.deepEqual(off.value.ignored, [], 'the card has nothing stale left to report')
})

// A Bot edit that fails while a switch is in flight used to put the switch back:
// the edit took its snapshot, the switch wrote the list, and the failed edit put
// the snapshot back over it, so the tool was on again without a word. The switch
// waits for the edit now (#267).
test('a switch made while a Bot edit fails is not undone by that edit', async (t) => {
  const scope = toolScope({ globalTools: [{ name: 'bash', description: 'Run a shell command.' }], sessions: ['bot-a'] })
  const { ctx, rt, call, stop } = startRuntime({ state: TEAM, services: { agents: scope.agents } })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()

  // The edit stops at the privacy check: after its snapshot, before its
  // rollback. It fails when the test lets it.
  let editing
  const atSnapshot = new Promise(resolve => { editing = resolve })
  let failing
  const fail = new Promise(resolve => { failing = resolve })
  const privacy = rt.checkPrivacyChange
  rt.checkPrivacyChange = async () => { editing(); await fail; throw new Error('the edit failed') }
  t.after(() => { rt.checkPrivacyChange = privacy })

  const edit = rt.updateBot('bot-a', { name: 'Alpha II' }, undefined, undefined)
  await atSnapshot

  // The switch joins the Bot's change chain, and the test sees it wait there. A
  // switch that does not wait shows up as the write that reaches the file.
  let queued
  const waiting = new Promise(resolve => { queued = resolve })
  const botChange = rt.botChange
  rt.botChange = (id, run) => { queued(); return botChange(id, run) }
  let written
  const saving = new Promise(resolve => { written = resolve })
  const save = rt.save
  rt.save = async (...args) => { written(); return save(...args) }
  t.after(() => { rt.botChange = botChange; rt.save = save })

  // The switch is made while the edit is in flight.
  const switched = call('bot-tool-toggle', { botId: 'bot-a', name: 'delegate_work', enabled: false })
  await Promise.race([waiting, saving])

  // The edit fails now, and the switch lands after its rollback.
  failing()
  await assert.rejects(edit, /the edit failed/)
  const res = await switched
  assert.equal(res.ok, true)
  assert.deepEqual(rt.state.bots['bot-a'].toolsOff, ['delegate_work'], 'the switch survives the failed edit')
  assert.equal(rt.hiddenSessionTools('bot-a').has('delegate_work'), true, 'the tool stays off')
})

// The other side of the same race: a switch that is already saved when the edit
// starts is in that edit's snapshot, so the failed edit puts it back.
test('a switch made before a Bot edit fails survives that edit', async (t) => {
  const scope = toolScope({ globalTools: [{ name: 'bash', description: 'Run a shell command.' }], sessions: ['bot-a'] })
  const { ctx, rt, call, stop } = startRuntime({ state: TEAM, services: { agents: scope.agents } })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()

  const off = await call('bot-tool-toggle', { botId: 'bot-a', name: 'delegate_work', enabled: false })
  assert.equal(off.ok, true)

  const privacy = rt.checkPrivacyChange
  rt.checkPrivacyChange = async () => { throw new Error('the edit failed') }
  t.after(() => { rt.checkPrivacyChange = privacy })

  await assert.rejects(rt.updateBot('bot-a', { name: 'Alpha II' }, undefined, undefined), /the edit failed/)
  assert.deepEqual(rt.state.bots['bot-a'].toolsOff, ['delegate_work'], 'the switch survives the failed edit')
  assert.equal(rt.hiddenSessionTools('bot-a').has('delegate_work'), true, 'the tool stays off')
})

// The doc states when a stale name leaves the saved list, when the switch bites
// and what the list is. The code above holds those three, so the doc must not
// say the read drops the name, that the token API is a separate route, that the
// switch waits for the next turn, or that the list is what a turn is offered.
test('the feature-flags doc says what the switch does, and the code does that', () => {
  const doc = readFileSync(new URL('../../docs/dev/feature-flags.md', import.meta.url), 'utf8')
  assert.doesNotMatch(doc, /Dropped when the list is read/, 'the read does not drop the name')
  assert.match(doc, /it leaves the saved list the next time that Bot's switches are saved/, 'the doc says when the name leaves the list')
  assert.doesNotMatch(doc, /the external API has its own routes/, 'the token API is not a route around the switch')
  assert.match(doc, /the token API rejects the field/, 'the doc says what the token API does')
  assert.doesNotMatch(doc, /The next step of the next turn/, 'the switch bites at the next call')
  assert.match(doc, /At the next call, even in a turn that is already running/, 'the doc says when the switch takes effect')
  assert.match(doc, /the whole registered set, not what one turn is/, 'the doc says what the list is')
})

test('only the user changes a Bot\'s tool switches', async (t) => {
  const { rt, call, stop } = startRuntime({ state: TEAM })
  t.after(stop)
  await rt.load()

  // No team tool reaches the switch, so no Bot and no Main Bot can change it.
  const teamNames = rt.teamTools.map(tool => tool.name)
  assert.equal(teamNames.some(name => /tool_switch|bot_tool|tool_off/.test(name)), false)
  // The endpoint is not in the remote browser allowlist, so it stays on the host.
  for (const endpoint of ['bot-tools', 'bot-tool-toggle', 'bot-tools-reset']) {
    assert.equal(BROWSER_ALLOWED.has(endpoint), false, `${endpoint} must stay host-only`)
  }
  // update_bot cannot carry the field, so a Bot cannot set it for itself.
  const res = await call('update-bot', { id: 'bot-b', toolsOff: ['delegate_work'] })
  assert.equal(res.ok, true)
  assert.notEqual(rt.state.bots['bot-b'].toolsOff?.includes('delegate_work'), true)
})

test('a tool the feature already closed is greyed out and says which feature closed it', async (t) => {
  const scope = toolScope({ globalTools: [], sessions: ['bot-a'] })
  const { ctx, rt, call, stop } = startRuntime({ state: TEAM, services: { agents: scope.agents } })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()

  // The dispatch feature owns the hand-off tools; turn it off for this Bot.
  const off = await call('plugins-bot-toggle', { id: 'anbot:dispatch', botId: 'bot-a', enabled: false })
  assert.equal(off.ok, true)

  const res = await call('bot-tools', { botId: 'bot-a' })
  assert.equal(res.ok, true)
  const blocked = toolOf(res.value, 'delegate_work')
  assert.equal(blocked.blocked, true)
  assert.equal(blocked.blockedBy, 'anbot:dispatch')
  assert.equal(blocked.on, true, 'the user\'s own switch is not the one that closed it')
})

// A workflow child is a DSH subagent Session: the engine starts it with the Bot's
// own Agent as its parent, so its header says `origin: 'subagent'` and names the
// Bot's Session, and it composes its tools from the parent's preset. Without the
// switch reaching that Session, a Bot with `bash` turned off still ran bash
// through a workflow child (#267).
test('a tool a Bot turned off is closed to the workflow children it starts', async (t) => {
  const scope = toolScope({
    globalTools: [{ name: 'bash', description: 'Run a shell command.' }],
    sessions: ['bot-a', 'bot-a-child', 'bot-a-grandchild', 'bot-b', 'bot-b-child'],
    parentSessions: { 'bot-a-child': 'bot-a', 'bot-a-grandchild': 'bot-a-child', 'bot-b-child': 'bot-b' },
  })
  const { ctx, rt, call, stop } = startRuntime({ state: TEAM, services: { agents: scope.agents } })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()

  const guard = ctx.guards[0]
  const assemble = ctx.listeners.get('system-prompt/assemble').find(listener => listener.name === 'scopeTeamTools')
  const assemblyFor = (id) => {
    const assembled = { tools: [{ name: 'bash' }, { name: 'read' }], sections: [{ name: 'tool:bash' }, { name: 'tool:read' }] }
    return assemble({}, { agent: scope.agents.get(id) }, async () => assembled)
  }
  const offered = async id => (await assemblyFor(id)).tools.map(tool => tool.name)

  // With the switch on, the child is offered the tool like any Session.
  assert.equal((await offered('bot-a-child')).includes('bash'), true)
  assert.equal(guard({ agent: { id: 'bot-a-child' }, name: 'bash', arguments: {} }), undefined)

  const off = await call('bot-tool-toggle', { botId: 'bot-a', name: 'bash', enabled: false })
  assert.equal(off.ok, true)

  // The child, and the child it starts, follow the switch here: this hook drops the
  // tool and its guidance, and a call is refused. What is dropped is what the hook
  // returns, not the request: DSH composes the request's tool declarations after the
  // prompt waterfall, so the tool is still declared to the model — the refusal holds.
  for (const id of ['bot-a-child', 'bot-a-grandchild']) {
    assert.equal(rt.hiddenSessionTools(id).has('bash'), true, id + ' has the switch')
    const assembled = await assemblyFor(id)
    assert.equal(assembled.tools.some(tool => tool.name === 'bash'), false, id + ' is dropped from the assembly')
    assert.equal(assembled.sections.some(section => section.name === 'tool:bash'), false, id + ' is not taught bash')
    assert.match(guard({ agent: { id }, name: 'bash', arguments: {} }), /tool switches/i, id + ' is refused')
  }
  // Another Bot's child keeps it.
  assert.equal(rt.hiddenSessionTools('bot-b-child').has('bash'), false)
  assert.equal((await offered('bot-b-child')).includes('bash'), true)
  assert.equal(guard({ agent: { id: 'bot-b-child' }, name: 'bash', arguments: {} }), undefined)

  // Turning the switch back on gives it back.
  const back = await call('bot-tool-toggle', { botId: 'bot-a', name: 'bash', enabled: true })
  assert.equal(back.ok, true)
  assert.equal((await offered('bot-a-child')).includes('bash'), true)
  assert.equal(guard({ agent: { id: 'bot-a-child' }, name: 'bash', arguments: {} }), undefined)
})

// A Session that carries a parent but no subagent origin is a plain fork, not a
// workflow child, so it is not the Bot's Session and the switch stops at it. Without
// the origin check the walk climbs to the Bot and closes its tools in the fork too.
test('a plain fork of a Bot Session does not inherit its tool switches', async (t) => {
  const scope = toolScope({
    globalTools: [{ name: 'bash', description: 'Run a shell command.' }],
    sessions: ['bot-a', 'bot-a-fork'],
    forks: { 'bot-a-fork': 'bot-a' },
  })
  const { ctx, rt, call, stop } = startRuntime({ state: TEAM, services: { agents: scope.agents } })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()

  const guard = ctx.guards[0]
  const assemble = ctx.listeners.get('system-prompt/assemble').find(listener => listener.name === 'scopeTeamTools')
  const offered = async (id) => {
    const assembled = { tools: [{ name: 'bash' }, { name: 'read' }], sections: [{ name: 'tool:bash' }, { name: 'tool:read' }] }
    return (await assemble({}, { agent: scope.agents.get(id) }, async () => assembled)).tools.map(tool => tool.name)
  }

  const off = await call('bot-tool-toggle', { botId: 'bot-a', name: 'bash', enabled: false })
  assert.equal(off.ok, true)
  // The Bot's own Session follows the switch.
  assert.equal(rt.hiddenSessionTools('bot-a').has('bash'), true)
  assert.match(guard({ agent: { id: 'bot-a' }, name: 'bash', arguments: {} }), /tool switches/i)

  // The fork does not: its hidden list is unchanged, it is still offered the tool, and
  // a call goes through.
  assert.equal(rt.hiddenSessionTools('bot-a-fork').has('bash'), false, 'the fork does not inherit the switch')
  assert.equal((await offered('bot-a-fork')).includes('bash'), true, 'the fork is still offered the tool')
  assert.equal(guard({ agent: { id: 'bot-a-fork' }, name: 'bash', arguments: {} }), undefined, 'the fork may still call it')
})

// The switch writes only a name the card lists. A name that is not a tool, a
// prototype name, or an empty value is refused before the write, so it cannot
// reach the saved list (#267).
test('a switch refuses a name the Bot does not have', async (t) => {
  const scope = toolScope({ globalTools: [{ name: 'bash', description: 'Run a shell command.' }], sessions: ['bot-a'] })
  const { ctx, rt, call, stop, home } = startRuntime({ state: TEAM, services: { agents: scope.agents } })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()
  const file = join(home, 'state.json')
  const before = readFileSync(file, 'utf8')

  for (const name of ['', '   ', 'not_a_tool', 'constructor', '__proto__', 'hasOwnProperty', 'toString']) {
    const res = await call('bot-tool-toggle', { botId: 'bot-a', name, enabled: false })
    assert.equal(res.ok, false, 'the switch refuses ' + JSON.stringify(name))
  }
  assert.equal(rt.state.bots['bot-a'].toolsOff, undefined, 'no name reached the Bot')
  assert.equal(readFileSync(file, 'utf8'), before, 'the file did not change')
})

// Without a live Session the runtime cannot tell a tool that is gone from one
// that belongs to a Session which is not running, so the saved name stays and
// the read says it cannot confirm it (#267).
test('without a live Session a saved name is kept and marked unconfirmed', async (t) => {
  const scope = toolScope({ globalTools: [{ name: 'bash', description: 'Run a shell command.' }], sessions: ['bot-a'] })
  const { ctx, rt, call, stop, home } = startRuntime({
    state: { ...TEAM, bots: { ...TEAM.bots, 'bot-b': { ...TEAM.bots['bot-b'], toolsOff: ['session_only'] } } },
    services: { agents: scope.agents },
  })
  t.after(stop)
  ctx.tools.schemas = scope.schemas
  await rt.load()
  rt.syncScopedTools()
  const file = join(home, 'state.json')
  const before = readFileSync(file, 'utf8')

  const res = await call('bot-tools', { botId: 'bot-b' })
  assert.equal(res.ok, true)
  assert.equal(res.value.live, false)
  const entry = toolOf(res.value, 'session_only')
  assert.ok(entry, 'the saved name is still listed, so it can be turned back on')
  assert.equal(entry.on, false)
  assert.equal(entry.unconfirmed, true, 'the read says the tool cannot be confirmed')
  assert.deepEqual(res.value.ignored, [], 'nothing is judged gone without a Session to check')
  assert.equal(toolOf(res.value, 'delegate_work').unconfirmed, undefined, 'a listed tool is not marked')
  // The read does not write.
  assert.deepEqual(rt.state.bots['bot-b'].toolsOff, ['session_only'])
  assert.equal(readFileSync(file, 'utf8'), before)
})
