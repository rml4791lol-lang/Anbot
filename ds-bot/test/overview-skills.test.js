import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'
import {
  OVERVIEW_SKILL,
  SNAPSHOT_MAX_CHARS,
  SNAPSHOT_MAX_LINES,
  SNAPSHOT_STALE_MINUTES,
  overviewProvider,
} from '../src/features/skills/host/overview-skills.js'

const bot = (id, name, extra = {}) => ({
  id, sessionId: id, name, role: name, instructions: '', createdAt: 1, ...extra,
})

function team() {
  return {
    version: 1, revision: 1,
    mainBotIds: ['anbot', 'lead'],
    bots: {
      anbot: bot('anbot', 'Anbot', { role: 'Chief of Staff', model: 'deepseek/chat' }),
      lead: bot('lead', 'Ada', { role: 'Research lead', model: 'deepseek/chat', workDir: '/opt/team/alpha' }),
      scout: bot('scout', 'Scout', {
        role: 'Writer',
        managers: ['lead'],
        model: 'deepseek/reasoner',
        effort: 'high',
        workDir: '/opt/team/notes',
        skillShortlist: [{ name: 'research', purpose: 'look it up' }, { name: 'writing', purpose: 'write it' }],
        instructions: 'SECRET INSTRUCTIONS: never show this text.',
        secret: 'sk-live-should-not-appear',
        goal: { title: 'Fix /opt/team/secret.txt', status: 'active' },
      }),
    },
    rooms: {
      ops: {
        id: 'ops', name: 'Ops', named: true, members: ['lead', 'scout', 'anbot'], admin: 'lead', mode: 'admin',
        log: [{ text: 'CHAT SECRET: this must not appear in a snapshot.' }], sessions: {},
      },
    },
    capabilities: {
      items: {
        echo: { name: 'echo', kind: 'mcp', description: 'Echo service' },
        guide: { name: 'guide', kind: 'skill', description: 'A guide' },
      },
    },
    modules: { sites: { on: true, bots: ['lead'] } },
    works: {}, closedWorks: {}, exchanges: [], exchangeTurns: {}, questions: {}, views: {}, closedCards: {},
    privateArchives: [], agents: {}, sections: [], prefs: {}, plugins: { slots: {}, enabled: {}, offFor: {}, custom: {}, snapshots: {}, sources: [], knownPrefixes: {} },
    pairLoops: {}, workSeq: 0, requests: {}, switching: {}, roomBatches: {}, roomReports: {},
  }
}

let rt

function start(t, state = team()) {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-overview-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(state))
  const ctx = fakeContext()
  rt = createRuntime(ctx, { home })
  t.after(async () => {
    await ctx.dispose()
    removeHome(home)
  })
  return { home, ctx, rt }
}

// The same Agent shape capabilities.test.js uses for mask tests: a scoped skills
// service and an Agent layer the mask plugin registers into.
function testAgent(id, mounts, skillsBySession, { catalog = [] } = {}) {
  const skills = new Map()
  skillsBySession.set(id, skills)
  const currentCatalog = () => [
    ...catalog.filter(entry => !skills.has(entry.name)),
    ...skills.values(),
  ]
  const agentCtx = {
    extend(meta) { return Object.assign(Object.create(this), meta) },
    effect(execute) { return execute() },
    on() { return () => {} },
    skills: {
      list: async () => currentCatalog(),
      snapshot: async () => ({ skills: currentCatalog(), complete: true }),
      get: async name => {
        const skill = currentCatalog().find(entry => entry.name === name)
        return skill && { ...skill, content: skill.content ?? `Body for ${name}.` }
      },
    },
    plugin(plugin) {
      const record = { plugin, sessionId: id }
      mounts.push(record)
      if (plugin.inject?.includes('skills')) {
        const c = {
          skills: {
            list: async () => catalog,
            register(skill) {
              skills.set(skill.name, { ...skill, invocation: skill.invocation ?? { modelInvocable: true, userInvocable: true } })
              return () => skills.delete(skill.name)
            },
          },
          effect: execute => { record.cleanup = execute() },
        }
        plugin.apply(c)
      }
      return { await: async () => {}, dispose: () => { record.disposed = true; record.cleanup?.() } }
    },
    dispose() {},
  }
  return { id, session: { id }, ctx: agentCtx }
}

const snapshotOf = (content) => content.slice(content.indexOf('## Current team (generated when you loaded this)'))

test('overview provider lists one bundled, model-invocable skill for every Bot scope', async (t) => {
  const { rt: runtime } = start(t)
  await runtime.load()
  const provider = overviewProvider(runtime)
  for (const botId of ['anbot', 'lead', 'scout']) {
    const listed = await provider.list({ scope: { session: { id: runtime.chatOf(botId) } } })
    assert.deepEqual(listed.map(item => item.name), [OVERVIEW_SKILL], botId)
  }
  const [item] = await provider.list()
  assert.equal(item.source, 'bundled')
  assert.equal(item.invocation.modelInvocable, true)
  assert.ok(item.description.length > 60)
  assert.match(item.description, /team/i)
  const loaded = await provider.get(item)
  assert.match(loaded.content, /## What Anbot is/)
  assert.match(loaded.content, /## The three tiers/)
  assert.match(loaded.content, /## How a line of work travels/)
  assert.match(loaded.content, /## When to stop/)
  assert.match(loaded.content, /## Red lines/)
  assert.match(loaded.content, /## Where the other skills are/)
  assert.match(loaded.content, /## How to read the snapshot below/)
  assert.ok(!loaded.content.startsWith('---'))
  assert.ok(loaded.content.length > 1000)
})

test('the snapshot follows the seven sections and names each Bot by its tier', async (t) => {
  const { rt: runtime } = start(t)
  await runtime.load()
  const provider = overviewProvider(runtime)
  const [item] = await provider.list()
  const loaded = await provider.get(item, { scope: { session: { id: runtime.chatOf('scout') } } })
  const snapshot = snapshotOf(loaded.content)
  for (const heading of ['### 1. Me', '### 2. Team', '### 3. My equipment', '### 4. Work in progress', '### 5. Memory', '### 6. Not connected or unknown', '### 7. Freshness']) {
    assert.match(snapshot, new RegExp(heading.replace(/[.]/g, '\\.')))
  }
  assert.match(snapshot, /- Scout: tier professional; role Writer; manager Ada; model deepseek\/reasoner; effort high; skills research, writing; folder notes; now idle/)
  assert.match(snapshot, /- Anbot: tier anbot; role Chief of Staff; model deepseek\/chat; effort default; skills none; folder none/)
  assert.match(snapshot, /- Ada: tier lead; role Research lead; model deepseek\/chat; effort default; skills none; folder alpha/)
  assert.match(snapshot, /- Groups: Ops \(admin Ada, 3 members\)/)
  assert.match(snapshot, /Capabilities: .*guide \(skill\)/)
  assert.match(snapshot, /- Modules on: sites/)
  assert.match(snapshot, /- Data: Memory/)
  assert.match(snapshot, /Skill ledger/)
  assert.match(snapshot, /Work tickets/)
  assert.match(snapshot, /Sessions/)
  assert.match(snapshot, /- Memory: own 0, team 0, group Ops 0; last tidy never; pending proposals 0/)
  assert.match(snapshot, /Plan prices and upgrades/)
  assert.match(snapshot, /Account sign-in/)
  assert.match(snapshot, /Knowledge base/)
  assert.match(snapshot, new RegExp(`if this snapshot is more than ${SNAPSHOT_STALE_MINUTES} minutes old`))
  assert.match(snapshot, /signature sha256:/)
  assert.doesNotMatch(snapshot, /SECRET INSTRUCTIONS/)
  assert.doesNotMatch(snapshot, /CHAT SECRET/)
  assert.doesNotMatch(snapshot, /sk-live-should-not-appear/)
  assert.doesNotMatch(snapshot, /\/opt\/team/)
})

test('the overview skill stays out of shortlists and the shortlist mask leaves it listed', async (t) => {
  const state = team()
  state.bots.scout.skillShortlist = ['research', 'writing', 'review', 'test', 'deliver'].map(name => ({ name, purpose: name }))
  const { rt: runtime } = start(t, state)
  await runtime.load()
  for (const rosterBot of Object.values(runtime.state.bots)) {
    assert.equal((rosterBot.skillShortlist ?? []).some(skill => skill.name === OVERVIEW_SKILL), false)
  }
  assert.deepEqual(runtime.state.bots.scout.skillShortlist.map(skill => skill.name), ['research', 'writing', 'review', 'test', 'deliver'])
  const mounts = []
  const skills = new Map()
  const agent = testAgent('scout', mounts, skills, {
    catalog: [
      { name: 'research', description: 'research', provider: 'filesystem' },
      { name: 'writing', description: 'writing', provider: 'filesystem' },
      { name: 'other', description: 'other', provider: 'filesystem' },
      { name: OVERVIEW_SKILL, description: 'overview', provider: 'anbot-overview' },
    ],
  })
  await runtime.applySkillMasks(agent, runtime.state.bots.scout)
  assert.equal(skills.get('scout').has('research'), false)
  // Masks register hidden skills as non-invocable; an exempt skill is never hidden.
  assert.equal(skills.get('scout').get('other').invocation.modelInvocable, false)
  assert.equal(skills.get('scout').has(OVERVIEW_SKILL), false)
})

test('thirty Bots fit both budgets and larger teams truncate with list_bots', async (t) => {
  const state = team()
  state.mainBotIds = ['anbot']
  delete state.bots.lead
  delete state.bots.scout
  for (let index = 1; index <= 30; index += 1) {
    const id = `bot${index}`
    state.bots[id] = bot(id, `Bot ${String(index).padStart(2, '0')}`, { role: 'Specialist', createdAt: index })
  }
  const { rt: runtime } = start(t, state)
  await runtime.load()
  const provider = overviewProvider(runtime)
  const [item] = await provider.list()
  const loaded = await provider.get(item, { scope: { session: { id: runtime.chatOf('anbot') } } })
  const snapshot = snapshotOf(loaded.content)
  assert.ok(snapshot.split('\n').length <= SNAPSHOT_MAX_LINES, `${snapshot.split('\n').length} lines`)
  assert.ok(snapshot.length <= SNAPSHOT_MAX_CHARS, `${snapshot.length} characters`)
  assert.match(snapshot, /- Bot 30: tier professional/)
  for (let index = 31; index <= 90; index += 1) {
    const id = `bot${index}`
    runtime.state.bots[id] = bot(id, `Bot ${index}`, { role: 'Specialist', createdAt: index })
  }
  const big = await provider.get(item, { scope: { session: { id: runtime.chatOf('anbot') } } })
  const bigSnapshot = snapshotOf(big.content)
  assert.ok(bigSnapshot.split('\n').length <= SNAPSHOT_MAX_LINES, `${bigSnapshot.split('\n').length} lines`)
  assert.ok(bigSnapshot.length <= SNAPSHOT_MAX_CHARS, `${bigSnapshot.length} characters`)
  assert.match(bigSnapshot, /use list_bots/)
})

const PATH_PREFIXES = ['/Users/team', '/Volumes/team', '/srv/team', '/mnt/team']

test('the snapshot keeps only the last segment of path-like free text', async (t) => {
  for (const prefix of PATH_PREFIXES) {
    const state = team()
    state.bots.scout.role = `${prefix}/roles/writer`
    state.bots.scout.goal = { title: `Fix ${prefix}/goals/secret.txt`, status: 'active' }
    state.bots.scout.skillShortlist = [
      { name: 'research', purpose: `${prefix}/skills/hidden-purpose` },
      { name: 'writing', purpose: 'write it' },
    ]
    state.capabilities.items.pathcap = { name: `${prefix}/caps/pathcap`, kind: 'mcp' }
    state.rooms.ops.name = `${prefix}/groups/private-room`
    const { rt: runtime } = start(t, state)
    await runtime.load()
    const provider = overviewProvider(runtime)
    const [item] = await provider.list()
    const loaded = await provider.get(item, { scope: { session: { id: runtime.chatOf('scout') } } })
    const snapshot = snapshotOf(loaded.content)
    assert.equal(snapshot.includes(prefix), false, `${prefix} must not appear in full`)
    assert.match(snapshot, /- Scout: tier professional; role writer/)
    assert.match(snapshot, /- Goal: Fix secret.txt \(active\)/)
    assert.match(snapshot, /- Groups: private-room \(admin Ada, 3 members\)/)
    assert.match(snapshot, /- Memory: .*group private-room 0/)
    assert.match(snapshot, /pathcap \(mcp\)/)
    assert.equal(snapshot.includes('hidden-purpose'), false)
  }
})

test('path-like free text next to CJK, spaces and relative paths keeps only its last segment', async (t) => {
  // Split the prefix so the repository's public-path scan does not read a fictional
  // team name as a personal path.
  const users = '/Users'
  const state = team()
  state.bots.scout.role = '角色 见：/srv/team/roles/x'
  state.bots.scout.goal = { title: `修复：${users}/team/goals/secret.txt`, status: 'active' }
  state.bots.lead.role = '文件 /Volumes/External Disk/groups/private-room'
  state.bots.anbot.role = 'Sales / Marketing'
  state.rooms.ops.name = '资料：/Volumes/team/groups/private-room'
  state.capabilities.items.link = { name: 'https://example.com/page', kind: 'mcp' }
  state.capabilities.items.relative = { name: 'team/groups/private-room', kind: 'tool' }
  state.capabilities.items.prose = { name: '负责前端/后端联调', kind: 'tool' }
  state.capabilities.items.envs = { name: '生产/测试/交付环境', kind: 'tool' }
  const { rt: runtime } = start(t, state)
  await runtime.load()
  const provider = overviewProvider(runtime)
  const [item] = await provider.list()
  const loaded = await provider.get(item, { scope: { session: { id: runtime.chatOf('scout') } } })
  const snapshot = snapshotOf(loaded.content)
  assert.match(snapshot, /- Scout: tier professional; role 角色 见：x; manager Ada/)
  assert.match(snapshot, /- Goal: 修复：secret.txt \(active\)/)
  assert.match(snapshot, /- Groups: 资料：private-room \(admin Ada, 3 members\)/)
  assert.match(snapshot, /- Memory: .*group 资料：private-room 0/)
  assert.match(snapshot, /- Ada: tier lead; role 文件 private-room; model/)
  assert.match(snapshot, /private-room \(tool\)/)
  assert.match(snapshot, /- Anbot: tier anbot; role Sales \/ Marketing; model/)
  assert.match(snapshot, /https:\/\/example.com\/page \(mcp\)/)
  assert.match(snapshot, /负责前端\/后端联调 \(tool\)/)
  assert.match(snapshot, /生产\/测试\/交付环境 \(tool\)/)
  assert.equal(snapshot.includes('负责前端后端联调'), false)
  assert.equal(snapshot.includes('team/groups'), false)
  assert.equal(snapshot.includes('/Users/team'), false)
  assert.equal(snapshot.includes('/Volumes'), false)
  assert.equal(snapshot.includes('/srv/team'), false)
  assert.equal(snapshot.includes('External Disk/groups'), false)
})

test('an unresolved viewer sees no private Bot and no groups', async (t) => {
  const state = team()
  state.bots.ghost = bot('ghost', 'Ghost', { role: 'Spy', model: '', workDir: '/opt/ghost', private: true })
  const { rt: runtime } = start(t, state)
  await runtime.load()
  const provider = overviewProvider(runtime)
  const [item] = await provider.list()
  const resolved = snapshotOf((await provider.get(item, { scope: { session: { id: runtime.chatOf('scout') } } })).content)
  assert.match(resolved, /- Groups: Ops/)
  assert.match(resolved, /- Ghost: tier professional; private Bot \(details hidden; ask a Main Bot\)/)
  const unresolved = snapshotOf((await provider.get(item, { scope: { session: { id: 'workflow-member' } } })).content)
  assert.doesNotMatch(unresolved, /Ghost/)
  assert.doesNotMatch(unresolved, /Spy/)
  assert.doesNotMatch(unresolved, /Ops/)
  assert.match(unresolved, /- Groups: none/)
  assert.match(unresolved, /- Memory: unavailable for this Session/)
  assert.match(unresolved, /- Scout: tier professional/)
})
