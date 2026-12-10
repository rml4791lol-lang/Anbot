// The insights module on the host: one line per finished turn, one digest per day, three
// bounded reads. These tests hold the promises that matter: a row carries counts and ids
// rather than words, a key-shaped value is cleaned before it is written, the digest is
// rebuilt from the ledger so it cannot drift, a read is bounded, and a private Bot stays
// private to other Bots. Switched off, the reads go away while the record keeps growing.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { FEATURES } from '../src/host/feature-plugins.js'
import {
  CORRECTIONS, INSIGHTS_DIR, TURN_KEEP_DAYS,
  correctionRecordOf, readTurnDay, turnRecordOf,
} from '../src/features/insights/host/recorder.js'
import { digestOf } from '../src/features/insights/host/digest.js'
import { EXPAND_LEVELS } from '../src/features/insights/host/read.js'
import { install as installInsights } from '../src/features/insights/host.js'
import { taskDay } from '../src/features/tasks/host.js'
import { correctionKind } from '../src/features/self-repair/host/self-repair.js'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const TIME_ZONE = 'UTC'

function freshHome() {
  return mkdtempSync(join(tmpdir(), 'anbot-insights-'))
}

function stub(dir, { enabled = true, warn = () => {}, isPrivate, isProtectedBot } = {}) {
  const rt = {
    home: dir,
    config: { timeZone: TIME_ZONE },
    warn,
    featureEnabled: () => enabled,
    diagnostics: { entries: async () => [] },
    ...(isPrivate === undefined ? {} : { isPrivate }),
    ...(isProtectedBot === undefined ? {} : { isProtectedBot }),
  }
  installInsights(rt)
  return rt
}

const today = (now = Date.now()) => taskDay(now, TIME_ZONE)
const turn = (over = {}) => ({
  at: Date.parse('2026-12-10T10:00:00Z'),
  since: Date.parse('2026-12-10T09:59:00Z'),
  botId: 'a',
  sessionId: 'dm-a',
  outcome: 'ok',
  model: 'relay/deepseek-v4.1-flash',
  tokensIn: 1200,
  tokensOut: 300,
  contextTokens: 40_000,
  tools: 5,
  ...over,
})

test('a turn row carries counts and ids, not words', () => {
  const allowed = new Set(['at', 'bot', 'code', 'ctx', 'day', 'ms', 'model', 'out', 'sid', 'tin', 'tools', 'tout'])
  const record = turnRecordOf({ ...turn(), text: 'the user asked about A/B tests' }, { timeZone: TIME_ZONE })
  assert.deepEqual(Object.keys(record).sort(), ['at', 'bot', 'ctx', 'day', 'model', 'ms', 'out', 'sid', 'tin', 'tools', 'tout'].sort())
  assert.equal(Object.keys(record).every(key => allowed.has(key)), true)
  assert.ok(Object.keys(record).length <= 12)
  assert.equal(record.ms, 60_000)
  assert.equal(record.day, '2026-12-10')
  for (const gone of ['text', 'since', 'botId', 'sessionId', 'tokensIn', 'contextTokens']) {
    assert.equal(gone in record, false, `${gone} must not be in a row`)
  }
})

test('an outcome stays inside its closed set and unknown values are left out', () => {
  assert.equal(turnRecordOf(turn({ outcome: 'weird' }), { timeZone: TIME_ZONE }).out, 'ok')
  assert.equal(turnRecordOf(turn({ outcome: 'failed' }), { timeZone: TIME_ZONE }).out, 'failed')
  assert.equal(turnRecordOf(turn({ outcome: 'cancelled' }), { timeZone: TIME_ZONE }).out, 'cancelled')
  const bare = turnRecordOf({ at: Date.parse('2026-12-10T10:00:00Z'), outcome: 'ok' }, { timeZone: TIME_ZONE })
  assert.equal('tin' in bare, false)
  assert.equal('ms' in bare, false)
  assert.equal('code' in bare, false)
})

test('a correction row keeps its kind and nothing said', () => {
  const row = correctionRecordOf({ at: 1, kind: 'resend', botId: 'a', sessionId: 'dm-a' }, { timeZone: TIME_ZONE })
  assert.deepEqual(Object.keys(row).sort(), ['at', 'bot', 'corr', 'day', 'sid'].sort())
  assert.equal(row.corr, 'resend')
  assert.equal(correctionRecordOf({ kind: 'not-a-kind' }, { timeZone: TIME_ZONE }), undefined)
  assert.deepEqual([...CORRECTIONS], ['explicit', 'resend', 'abandon'])
})

test('a turn is appended to the day file and read back oldest first', () => {
  const dir = freshHome()
  const rt = stub(dir)
  rt.noteTurnRecord(turn({ at: Date.parse('2026-12-10T10:00:00Z'), botId: 'a' }))
  rt.noteTurnRecord(turn({ at: Date.parse('2026-12-10T10:05:00Z'), botId: 'b' }))
  const rows = readTurnDay(rt, '2026-12-10')
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map(row => row.bot), ['a', 'b'])
  assert.equal(rows[0].out, 'ok')
})

test('a key-shaped value is cleaned before it is written', () => {
  const dir = freshHome()
  const rt = stub(dir)
  rt.noteTurnRecord(turn({ at: Date.parse('2026-12-10T10:00:00Z'), code: 'sk-abcdef123456' }))
  const text = readFileSync(join(dir, INSIGHTS_DIR, 'turns-2026-12-10.jsonl'), 'utf8')
  assert.match(text, /sk-\[hidden\]/)
  assert.doesNotMatch(text, /sk-abcdef123456/)
})

test('one day file keeps the last thirty days', () => {
  const dir = freshHome()
  mkdirSync(join(dir, INSIGHTS_DIR), { recursive: true })
  for (let day = 1; day <= 31; day += 1) {
    writeFileSync(join(dir, INSIGHTS_DIR, `turns-2026-01-${String(day).padStart(2, '0')}.jsonl`), '')
  }
  const rt = stub(dir)
  rt.noteTurnRecord(turn({ at: Date.parse('2026-12-10T10:00:00Z') }))
  const names = readdirSync(join(dir, INSIGHTS_DIR)).filter(name => name.startsWith('turns-')).sort()
  assert.equal(names.length, TURN_KEEP_DAYS)
  assert.equal(names.includes('turns-2026-01-01.jsonl'), false)
  assert.equal(names.at(-1), 'turns-2026-12-10.jsonl')
})

test('a home that cannot hold the folder is warned about, not thrown from', () => {
  const dir = freshHome()
  const blocked = join(dir, 'not-a-folder')
  writeFileSync(blocked, 'x')
  const warned = []
  const rt = stub(blocked, { warn: message => warned.push(message) })
  assert.doesNotThrow(() => rt.noteTurnRecord(turn()))
  assert.ok(warned.length > 0)
})

test('the digest counts turns and corrections apart, and names what is slow and full', () => {
  const rows = [
    { at: 1, day: '2026-12-10', bot: 'a', out: 'ok', ms: 30_000, ctx: 10 },
    { at: 2, day: '2026-12-10', bot: 'b', out: 'failed', code: 'MAX_TOKENS', ms: 90_000, ctx: 50 },
    { at: 3, day: '2026-12-10', bot: 'b', out: 'cancelled', code: 'STUCK_TURN', ms: 5_000 },
    { at: 4, day: '2026-12-10', bot: 'a', out: 'failed', code: 'MAX_TOKENS', ms: 1_000 },
    { at: 5, day: '2026-12-10', bot: 'a', corr: 'explicit' },
    { at: 6, day: '2026-12-10', bot: 'a', corr: 'resend' },
  ]
  const digest = digestOf(rows, { day: '2026-12-10', now: 9, timeZone: TIME_ZONE })
  assert.equal(digest.turns, 4)
  assert.equal(digest.ok, 1)
  assert.equal(digest.failed, 2)
  assert.equal(digest.cancelled, 1)
  assert.equal(digest.stuck, 1)
  assert.deepEqual(digest.failedByCode, [{ code: 'MAX_TOKENS', n: 2 }])
  assert.deepEqual(digest.slowest, { bot: 'b', sid: null, ms: 90_000, out: 'failed' })
  assert.deepEqual(digest.contextTop, { bot: 'b', sid: null, ctx: 50, out: 'failed' })
  assert.deepEqual(digest.corrections, { explicit: 1, resend: 1, abandon: 0 })
  assert.deepEqual(digest.quota, { known: false })
})

test('the digest is rebuilt from the ledger, so a stale file never wins', async () => {
  const dir = freshHome()
  const rt = stub(dir)
  const now = Date.parse('2026-12-10T12:00:00Z')
  rt.noteTurnRecord(turn({ at: now - 60_000, outcome: 'failed', code: 'BOOM' }))
  mkdirSync(join(dir, INSIGHTS_DIR), { recursive: true })
  writeFileSync(join(dir, INSIGHTS_DIR, `digest-${today(now)}.json`), JSON.stringify({ day: today(now), turns: 999, failed: 0 }))
  const digest = await rt.insightDigest(now)
  assert.equal(digest.turns, 1)
  assert.equal(digest.failed, 1)
  const written = JSON.parse(readFileSync(join(dir, INSIGHTS_DIR, `digest-${today(now)}.json`), 'utf8'))
  assert.equal(written.turns, 1)
})

test('a read is bounded and a target it does not serve says so', () => {
  const dir = freshHome()
  const rt = stub(dir)
  const now = Date.now()
  // Appended in the order turns happen, oldest first, as a real Session writes them.
  for (let i = 59; i >= 0; i -= 1) rt.noteTurnRecord(turn({ at: now - i * 1000, botId: 'a' }))
  const level1 = rt.insightsView.expand({ target: 'bot', id: 'a', level: 1 })
  const level2 = rt.insightsView.expand({ target: 'bot', id: 'a', level: 2 })
  assert.equal(level1.rows.length, EXPAND_LEVELS[1])
  assert.equal(level2.rows.length, EXPAND_LEVELS[2])
  assert.equal(level1.truncated, true)
  assert.equal(level1.rows[0].at > level1.rows.at(-1).at, true)
  const unsupported = rt.insightsView.expand({ target: 'matter', id: 'x' })
  assert.equal(unsupported.unsupported, true)
  assert.deepEqual(unsupported.rows, [])
})

test('a private Bot is hidden from a Bot reader and shown to the user', () => {
  const dir = freshHome()
  const rt = stub(dir, { isPrivate: id => id === 'private-one', isProtectedBot: () => false })
  const now = Date.now()
  rt.noteTurnRecord(turn({ at: now - 1000, botId: 'private-one' }))
  rt.noteTurnRecord(turn({ at: now - 2000, botId: 'open-one' }))
  const forUser = rt.insightsView.expand({ target: 'bot', id: 'private-one', level: 1, reader: 'user' })
  const forBot = rt.insightsView.expand({ target: 'bot', id: 'private-one', level: 1, reader: 'bot' })
  assert.equal(forUser.rows.length, 1)
  assert.equal(forBot.rows.length, 0)
})

test('switched off, the reads are empty while the record keeps growing', async () => {
  const dir = freshHome()
  const rt = stub(dir, { enabled: false })
  rt.noteTurnRecord(turn({ at: Date.parse('2026-12-10T10:00:00Z') }))
  assert.equal(readTurnDay(rt, '2026-12-10').length, 1)
  assert.deepEqual(await rt.insightsView.summary(), { enabled: false })
  assert.deepEqual(rt.insightsView.expand({ target: 'bot', id: 'a' }).rows, [])
  assert.deepEqual(rt.insightsView.raw({ kind: 'turns' }).files, [])
})

test('raw names the files and never returns what is in them', () => {
  const dir = freshHome()
  const rt = stub(dir)
  rt.noteTurnRecord(turn({ at: Date.parse('2026-12-10T10:00:00Z') }))
  const turns = rt.insightsView.raw({ kind: 'turns' })
  assert.equal(turns.files.length, 1)
  assert.deepEqual(Object.keys(turns.files[0]).sort(), ['bytes', 'day', 'name', 'path'].sort())
  assert.equal(turns.files[0].day, '2026-12-10')
  assert.ok(turns.files[0].bytes > 0)
  assert.equal(JSON.stringify(turns).includes('sk-'), false)
  assert.equal(rt.insightsView.raw({ kind: 'nothing' }).unsupported, true)
})

test('the feature is one row, per Bot, and owns no tool yet', () => {
  const row = FEATURES.find(feature => feature.id === 'anbot:insights')
  assert.ok(row)
  assert.equal(row.perBot, true)
  assert.equal(row.defaultEnabled, undefined)
  assert.equal(row.toolPrefixes, undefined)
  assert.equal(row.zh, '运行自省')
})

test('a summary is served only when the feature is on', async () => {
  const dir = freshHome()
  const on = stub(dir)
  const now = Date.now()
  on.noteTurnRecord(turn({ at: now - 1000, outcome: 'failed', code: 'BOOM' }))
  const summary = await on.insightsView.summary()
  assert.equal(summary.enabled, true)
  assert.equal(summary.digest.turns, 1)
  assert.equal(summary.digest.failed, 1)
})

test('the module puts its own ledger on the storage page, where nothing deletes it', async () => {
  const { rt, home } = runtime()
  const provider = rt.storage.get('insights:turn-ledger')
  assert.ok(provider, 'the insights provider is registered')
  assert.equal(provider.category, 'runtime')
  assert.equal(provider.clean, undefined)
  assert.match(provider.noCleanBecause, /30 days/)
  assert.equal(provider.revealPath, join(home, INSIGHTS_DIR))
  // No ledger yet: the row measures as nothing instead of failing.
  assert.deepEqual(await provider.measure(), { bytes: 0, items: 0 })
  rt.noteTurnRecord({ at: Date.now(), botId: 'a', sessionId: 'dm-a', outcome: 'ok' })
  const measured = await provider.measure()
  assert.ok(measured.bytes > 0)
  assert.equal(measured.items, 1)
  // The record is written whether or not the switch is on, so its space is on the page either way.
  rt.state.plugins.enabled['anbot:insights'] = false
  assert.ok(rt.storage.get('insights:turn-ledger'))
  removeHome(home)
})

// ---- the host hook, the correction words, and the switch a Bot may read ----------------

const TEAM = {
  version: 1,
  mainBotIds: ['a'],
  bots: {
    a: { id: 'a', name: 'Chief', role: '', instructions: '', sessionId: 'dm-a', createdAt: 1 },
    b: { id: 'b', name: 'Helper', role: '', instructions: '', sessionId: 'dm-b', createdAt: 2 },
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
  works: {},
  prefs: {},
  revision: 1,
}

function runtime() {
  const home = freshHome()
  writeFileSync(join(home, 'state.json'), JSON.stringify(TEAM))
  const ctx = fakeContext()
  const rt = createRuntime(ctx, { home })
  const emit = (session, event) => {
    for (const listener of ctx.listeners.get('session/event') ?? []) listener(session, event)
  }
  return { rt, ctx, home, emit }
}

test('a watched turn reaches the ledger through the host hook', () => {
  const { rt, home, emit } = runtime()
  const session = {
    id: 'dm-a',
    snapshotEvents: () => [],
    requestHeader: () => ({ config: { provider: 'relay', model: 'deepseek-v4.1-flash' } }),
  }
  const start = Date.parse('2026-12-10T10:00:00Z')
  const end = Date.parse('2026-12-10T10:00:42Z')
  emit(session, { type: 'turn/start', data: { turn: 1 }, time: start })
  emit(session, { type: 'turn/end', data: { reason: { kind: 'completed' } }, time: end })
  const rows = rt.turnsOnDay('2026-12-10')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].out, 'ok')
  assert.equal(rows[0].bot, 'a')
  assert.equal(rows[0].sid, 'dm-a')
  assert.equal(rows[0].ms, 42_000)
  assert.equal(rows[0].model, 'relay/deepseek-v4.1-flash')
  removeHome(home)
})

test('a failed turn reaches the ledger with its code', () => {
  const { rt, home, emit } = runtime()
  const session = {
    id: 'dm-a',
    snapshotEvents: () => [],
    requestHeader: () => ({ config: { provider: 'relay', model: 'm' } }),
  }
  const at = Date.parse('2026-12-10T11:00:00Z')
  emit(session, { type: 'turn/start', data: { turn: 2 }, time: at - 5000 })
  emit(session, { type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'MAX_TOKENS', message: 'cut off' } } }, time: at })
  const rows = rt.turnsOnDay('2026-12-10')
  assert.equal(rows.at(-1).out, 'failed')
  assert.equal(rows.at(-1).code, 'MAX_TOKENS')
  removeHome(home)
})

test('the correction words are the ones people use, and only those', () => {
  assert.equal(correctionKind('不对，你算错了'), 'explicit')
  assert.equal(correctionKind('这个不是我要的，重做'), 'explicit')
  assert.equal(correctionKind('please try again'), 'explicit')
  assert.equal(correctionKind('好的，继续'), undefined)
  assert.equal(correctionKind('   '), undefined)
  assert.equal(correctionKind(undefined), undefined)
})

test('a Bot can read which switches are off for it, and loses no tool it never had', () => {
  const { rt, home } = runtime()
  const own = rt.featureStatesFor('a')
  const insights = own.find(feature => feature.id === 'anbot:insights')
  assert.ok(insights, 'the feature is registered')
  assert.equal(insights.on, true)
  assert.equal(insights.offForBot, false)
  assert.deepEqual(insights.tools, [])

  // Switched off for everyone: the Bot sees it off, with the tools that follow.
  rt.state.plugins.enabled['anbot:memory'] = false
  const memory = rt.featureStatesFor('a').find(feature => feature.id === 'anbot:memory')
  assert.equal(memory.on, false)
  assert.equal(memory.tools.includes('bot_remember'), true)

  // Switched off for one Bot only.
  rt.state.plugins.offFor['anbot:memory'] = ['a']
  const perBot = rt.featureStatesFor('a').find(feature => feature.id === 'anbot:memory')
  assert.equal(perBot.offForBot, true)
  assert.equal(perBot.on, false)
  const other = rt.featureStatesFor('b').find(feature => feature.id === 'anbot:memory')
  assert.equal(other.offForBot, false)
  removeHome(home)
})

test('the channel serves the three reads, and each one is shaped for a page', async () => {
  const { rt, home, emit } = runtime()
  const session = {
    id: 'dm-a',
    snapshotEvents: () => [],
    requestHeader: () => ({ config: { provider: 'relay', model: 'm' } }),
  }
  // The reads answer for today, so the turn has to be today's: a fixed date passed only on
  // the day it was written.
  const at = Date.now()
  emit(session, { type: 'turn/start', data: { turn: 1 }, time: at - 1000 })
  emit(session, { type: 'turn/end', data: { reason: { kind: 'completed' } }, time: at })

  const summary = await rt.channelCall('insight-summary', {})
  assert.equal(summary.ok, true)
  assert.equal(summary.value.enabled, true)
  assert.equal(summary.value.digest.turns, 1)
  assert.equal(summary.value.digest.day, taskDay(at))

  const expand = await rt.channelCall('insight-expand', { target: 'bot', id: 'a', level: 2 })
  assert.equal(expand.ok, true)
  assert.equal(expand.value.rows.length, 1)
  assert.equal(expand.value.rows[0].bot, 'a')

  const raw = await rt.channelCall('insight-raw', { kind: 'turns', limit: 3 })
  assert.equal(raw.ok, true)
  assert.equal(raw.value.files.length, 1)
  assert.equal(typeof raw.value.files[0].path, 'string')
  removeHome(home)
})
