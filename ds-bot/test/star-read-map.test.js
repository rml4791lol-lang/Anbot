import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { teamActivityOf } from '../src/client/tool-activity.js'
import { isWorkTool } from '../src/host/constants.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

// The agent's entry to the star map: a Bot reads a conversation as its map, in the same words a
// person copies from the page, or as the structured summary. One real session log stands in for
// what the host reads back.
const events = JSON.parse(readFileSync(new URL('./fixtures/star-map/session-events.json', import.meta.url), 'utf8'))
const TEAM = {
  version: 1,
  mainBotIds: ['m1'],
  revision: 1,
  bots: {
    m1: { id: 'm1', sessionId: 'm1', name: 'Chief', role: 'Chief of Staff', instructions: '', createdAt: 1 },
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}
// Two Bots in one group, and a third that is in none: what a Bot may read of the team's sessions.
const TEAM_TWO = {
  version: 1,
  mainBotIds: ['m1'],
  revision: 1,
  bots: {
    m1: { id: 'm1', sessionId: 'm1', name: 'Chief', role: 'Chief of Staff', instructions: '', createdAt: 1 },
    m2: { id: 'm2', sessionId: 'm2', name: 'Writer', role: 'Writer', instructions: '', createdAt: 2 },
    m3: { id: 'm3', sessionId: 'm3', name: 'Outside', role: 'Outside', instructions: '', createdAt: 3 },
  },
  rooms: {
    r1: { id: 'r1', sessionId: 'r1', name: 'Launch', named: true, members: ['m1', 'm2'], admin: 'm1', mode: 'admin', createdAt: 4, sessions: { m1: 'g1', m2: 'g2' } },
  },
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

// The same team with what a long conversation leaves behind: a Bot's earlier part, a room's
// earlier part, and a DSH Agent Session the team adopted. No Main Bot is in this group.
const TEAM_PARTS = {
  version: 1,
  mainBotIds: ['m1'],
  revision: 1,
  bots: {
    m1: { id: 'm1', sessionId: 'm1', name: 'Chief', role: 'Chief of Staff', instructions: '', createdAt: 1 },
    m2: { id: 'm2', sessionId: 'm2', name: 'Writer', role: 'Writer', instructions: '', createdAt: 2, segments: [{ sessionId: 'm2-part1', endedAt: 5 }] },
    m3: { id: 'm3', sessionId: 'm3', name: 'Outside', role: 'Outside', instructions: '', createdAt: 3 },
  },
  rooms: {
    r1: { id: 'r1', sessionId: 'r1', name: 'Launch', named: true, members: ['m2', 'm3'], admin: 'm2', mode: 'admin', createdAt: 4, sessions: { m2: 'g2', m3: 'g3' }, parts: [{ sessionId: 'r1-part1', endedAt: 6 }] },
  },
  agents: { a1: { id: 'a1', name: 'DSH Agent', sessions: ['agent-1'], createdAt: 7 } },
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

function setup(t, { read = async () => ({ session: { id: 'm1', title: '修复文本工具测试并补文档' }, events }), team = TEAM } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-star-read-map-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  const reads = []
  const ctx = fakeContext({ services: { sessionQuery: { readSession: async sessionId => { reads.push(sessionId); return read(sessionId) } } } })
  const rt = createRuntime(ctx, { home })
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const tool = rt.teamTools.find(item => item.name === 'read_star_map')
  const call = (args, sessionId = 'm1') => tool.execute(args, { agent: { id: sessionId } })
  return { home, rt, call, tool, reads }
}

test('a Bot reads its own conversation as the brief a person copies', async t => {
  const { call, tool } = setup(t)
  assert.ok(tool, 'the star map is a tool a Bot has')
  assert.deepEqual(Object.keys(tool.parameters.properties), ['session_id', 'format', 'turns'])
  // The map is context: the brief names each turn's request and what the agent did at each step.
  const brief = await call({})
  assert.match(brief, /^第 1 轮 · 请求：跑一下测试，把挂的那个修好/)
  assert.match(brief, /1\.1 为了：/)
  assert.match(brief, /做了：/)
  assert.match(brief, /结果：/)
  assert.match(brief, /第 4 轮 · 请求：查一下官方文档，把出处写进 README/)
  // Asking for the last turn only is the same text, shorter.
  const last = await call({ turns: 1 })
  assert.equal(last.match(/^第 \d+ 轮/gm)?.length, 1)
  assert.match(last, /^\(only the last 1 turn is shown; 3 earlier turns are omitted\)\n第 4 轮/)
  assert.ok(last.length < brief.length)
})

test('the structured form answers what happened, and parses as JSON', async t => {
  const { call } = setup(t)
  const summary = JSON.parse(await call({ format: 'json' }))
  assert.equal(summary.version, 1)
  assert.equal(summary.session.title, '修复文本工具测试并补文档')
  assert.equal(summary.stats.turns, 4)
  assert.equal(summary.stats.steps, 62)
  assert.equal(summary.turns[0].request, '跑一下测试，把挂的那个修好')
  assert.equal(summary.turns[0].steps.length, 18)
  assert.ok(summary.places.length > 0)
  // Every place is named, and a step and its place point at each other.
  for (const place of summary.places) assert.ok(place.name.length > 0)
  const step = summary.turns[2].steps.find(item => item.places.length > 0)
  assert.ok(step, 'a step names the place it went')
  assert.ok(summary.places.some(place => place.id === step.places[0]))
})

test('a whole long log is walked page by page', async t => {
  const long = []
  let seq = 0
  for (let n = 1; n <= 60; n += 1) {
    long.push({ type: 'turn/start', seq: seq++, time: n, data: { turn: n } })
    long.push({ type: 'user/message', seq: seq++, time: n, data: { content: [{ type: 'text', text: '第 ' + n + ' 轮' }] } })
    long.push({ type: 'step/start', seq: seq++, time: n, data: { turn: n, step: 1 } })
    for (let call = 0; call < 40; call += 1) {
      long.push({ type: 'tool/call', seq: seq++, time: n, data: { callId: 'c' + n + '-' + call, name: 'read_file', arguments: JSON.stringify({ path: 'docs/' + n + '/' + call + '.md' }) } })
      long.push({ type: 'tool/result', seq: seq++, time: n, data: { message: { toolCallId: 'c' + n + '-' + call, content: [{ type: 'text', text: 'ok' }] } } })
    }
    long.push({ type: 'turn/end', seq: seq++, time: n, data: { turn: n, reason: { kind: 'completed' } } })
  }
  // 60 turns of 82 lines is 4,920 events: three pages of the 2,000 the host reads at a time.
  assert.ok(long.length > 2 * 2000)
  let reads = 0
  const { call } = setup(t, { read: async () => { reads += 1; return { session: { id: 'm1' }, events: long } } })
  const summary = JSON.parse(await call({ format: 'json' }))
  // Every turn is in the map although the log is longer than one page of the host's read; the
  // pages come from one snapshot, so the log is read once.
  assert.equal(summary.stats.turns, 60)
  assert.equal(reads, 1, 'one snapshot, walked page by page')
  assert.equal(summary.turns.at(-1).request, '第 60 轮')
})

test('a Bot reads only its own sessions, the groups it is in, and what the team adopted', async t => {
  const { call, reads } = setup(t, { team: TEAM_TWO })
  // Another Bot's own chat is closed to it, the Main Bot included, and the refusal
  // comes before the log is read.
  const closed = await call({ session_id: 'm2' }, 'm1')
  assert.match(closed, /not one you can read/)
  assert.doesNotMatch(closed, /第 1 轮/)
  assert.deepEqual(reads, [], 'the refused session was never read')
  // Its own conversation is its own.
  assert.match(await call({}, 'm2'), /第 1 轮/)
  // A group it is in: the group's own session, and the session its members speak from.
  assert.match(await call({ session_id: 'r1' }, 'm2'), /第 1 轮/)
  assert.match(await call({ session_id: 'g1' }, 'm2'), /第 1 轮/)
  // A group it is not in is closed to it.
  assert.match(await call({ session_id: 'r1' }, 'm3'), /not one you can read/)
  assert.match(await call({ session_id: 'g1' }, 'm3'), /not one you can read/)
})

test('a Main Bot reads any group, a member reads a room and its own earlier parts, and an adopted DSH Agent Session is open', async t => {
  const { call } = setup(t, { team: TEAM_PARTS })
  // A Main Bot reads a group it is not in.
  assert.match(await call({ session_id: 'r1' }, 'm1'), /第 1 轮/)
  // A Bot's own earlier part is its own conversation.
  assert.match(await call({ session_id: 'm2-part1' }, 'm2'), /第 1 轮/)
  // A room's earlier part belongs to the group, for a member of it.
  assert.match(await call({ session_id: 'r1-part1' }, 'm2'), /第 1 轮/)
  // A DSH Agent Session the team adopted is open to the team.
  assert.match(await call({ session_id: 'agent-1' }, 'm3'), /第 1 轮/)
})

test("a member reads another member's background task in the group, running or settled", async t => {
  const { call, rt } = setup(t, { team: TEAM_PARTS })
  await rt.load()
  // What the store indexes for a Bot's tasks: a running one under chatOwners and taskOwners, a
  // settled one under pastOwners, each with the group it ran for. (A running task in state.json
  // would be settled by the restart reconcile before the read.)
  rt.chatOwners.set('t2-room-running', 'm2')
  rt.taskOwners.set('t2-room-running', { botId: 'm2', taskId: 'k1', roomId: 'r1' })
  rt.pastOwners.set('t3-room-settled', { botId: 'm3', roomId: 'r1' })
  rt.chatOwners.set('t2-own-running', 'm2')
  rt.taskOwners.set('t2-own-running', { botId: 'm2', taskId: 'k2' })
  // What a member's background task does in a group is in the group log read_group_chat reads,
  // so the session it runs in belongs to the group, running or settled.
  assert.match(await call({ session_id: 't2-room-running' }, 'm3'), /第 1 轮/)
  assert.match(await call({ session_id: 't3-room-settled' }, 'm2'), /第 1 轮/)
  // A task outside any group is that Bot's own conversation, closed to the others.
  assert.match(await call({ session_id: 't2-own-running' }, 'm3'), /not one you can read/)
})

test('the structured form says how much of the log it read', async t => {
  const { call } = setup(t)
  const summary = JSON.parse(await call({ format: 'json' }))
  assert.equal(summary.read.complete, true)
  assert.equal(summary.read.events, events.length)
  // A log longer than the read bound is cut, and the JSON says so.
  const long = []
  let seq = 0
  for (let n = 1; n <= 10_001; n += 1) {
    long.push({ type: 'turn/start', seq: seq++, time: n, data: { turn: n } })
    long.push({ type: 'turn/end', seq: seq++, time: n, data: { turn: n, reason: { kind: 'completed' } } })
  }
  assert.ok(long.length > 10 * 2000)
  const { call: readLong } = setup(t, { read: async () => ({ session: { id: 'm1' }, events: long }) })
  const cut = JSON.parse(await readLong({ format: 'json' }))
  assert.equal(cut.read.complete, false)
  assert.equal(cut.read.events, 10 * 2000)
  // The brief says the same in words.
  assert.match(await readLong({}), /\(This session is longer than the read bound: only the first 20000 records were read\.\)/)
})

test('the tool says what is optional, what a cut read means, and what it may read', async t => {
  const { tool, call } = setup(t, { team: TEAM_TWO })
  assert.match(tool.description, /dir and pages only when the place has them/)
  assert.match(tool.description, /advisor only when the request carried one/)
  assert.match(tool.description, /complete: false means the map is cut/)
  assert.match(tool.description, /events: log records read/)
  assert.match(tool.description, /earlier parts included/)
  assert.match(tool.description, /any group for a Main Bot/)
  // The refusal states the same scope.
  const closed = await call({ session_id: 'm2' }, 'm1')
  assert.match(closed, /not one you can read/)
  assert.match(closed, /earlier parts included/)
  assert.match(closed, /any group for a Main Bot/)
})

test('a star map read has an activity row', () => {
  // While a Bot reads a map its status says so, as it does for the other reads; without a row
  // the tool's name falls through to the generic phrase for a file read.
  assert.deepEqual(teamActivityOf('read_star_map', () => undefined, () => undefined), { key: 'Looking back through the chat', params: {}, state: 'searching' })
})

test('reading a star map is not external work', () => {
  // A read of the team's own conversation must not clear a room's idle or zero-work streaks,
  // nor mark a delegated work item as worked, the way the other inspection reads do not.
  assert.equal(isWorkTool('read_star_map'), false)
  assert.equal(isWorkTool('read_group_chat'), false)
  assert.equal(isWorkTool('read_browser'), true)
})

test('a session this Bot cannot read says so, and nothing is invented', async t => {
  const { call } = setup(t, { read: async () => { throw Object.assign(new Error('no such session'), { code: 'bot/not-found' }) } })
  const said = await call({ session_id: 'not-mine' })
  assert.match(said, /not one you can read/)
  assert.doesNotMatch(said, /第 1 轮/)
  // A read that fails some other way is reported, not swallowed into an empty map.
  const { call: other } = setup(t, { read: async () => { throw new Error('disk gone') } })
  assert.match(await other({}), /could not be read: disk gone/)
})
