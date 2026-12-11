import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { install, termQuery } from '../src/features/search/host/chat-index.js'

function runtime(t) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-chat-index-'))
  const events = Array.from({ length: 12 }, (_, seq) => ({ seq, time: seq, text: `message 会议 ${seq}` }))
  const dispose = []
  const rt = {
    home,
    ctx: {
      effect: fn => dispose.push(fn()),
      sessionController: { page: async () => ({ records: events.map(event => ({ event })), hasMore: false }) },
    },
    partsOf: () => [{ sessionId: 's1', number: 1, startedAt: 0 }],
    resolveAgent: async () => ({ session: { seq: events.length } }),
    historyEntry: event => ({ text: event.text, who: 'user', keepAnswers: true }),
    clock: time => String(time),
    warn: (...args) => assert.fail(args.join(' ')),
  }
  t.after(() => { for (const close of dispose) close(); removeHome(home) })
  install(rt)
  return { rt, events, path: join(home, 'chat-index.sqlite') }
}

test('v3 marks and content are rebuilt from logs on the first read', async t => {
  const { rt, path } = runtime(t)
  const old = new DatabaseSync(path)
  old.exec(`
    CREATE VIRTUAL TABLE lines USING fts5(text, session UNINDEXED, seq UNINDEXED, time UNINDEXED, who UNINDEXED, tokenize = 'trigram');
    CREATE TABLE marks (session TEXT PRIMARY KEY, through INTEGER NOT NULL, keep INTEGER NOT NULL, sealed INTEGER NOT NULL, turn INTEGER NOT NULL);
    INSERT INTO lines VALUES ('stale', 's1', 0, 0, 'user');
    INSERT INTO marks VALUES ('s1', 11, 1, 1, -1);
    PRAGMA user_version = 3;
  `)
  old.close()
  const latest = await rt.latestOwnChat('b', { limit: 12 })
  assert.equal(latest.length, 12)
  assert.equal(latest[0], '[#0 · 0] User: message 会议 0')
  const db = new DatabaseSync(path)
  try { assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5) } finally { db.close() }
})

test('v4 index rebuilds to v5 so previously indexed scheduled reminders become searchable', async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsb-chat-index-v4-'))
  const events = [
    { seq: 0, time: 1, type: 'user/message', data: { source: { kind: 'schedule' }, content: [{ type: 'text', text: 'reminder_prompt_json: "Check nightly build status"' }] } },
    { seq: 1, time: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Nightly build is green.' }] } } },
  ]
  const dispose = []
  const { historyEntry } = await import('../src/features/checkpoints/host/parts.js')
  const rt = {
    home,
    ctx: {
      effect: fn => dispose.push(fn()),
      sessionController: { page: async () => ({ records: events.map(event => ({ event })), hasMore: false }) },
    },
    partsOf: () => [{ sessionId: 's1', number: 1, startedAt: 0 }],
    resolveAgent: async () => ({ session: { seq: events.length } }),
    historyEntry: (event, group) => historyEntry(event, group),
    clock: time => String(time),
    warn: (...args) => assert.fail(args.join(' ')),
  }
  t.after(() => { for (const close of dispose) close(); removeHome(home) })
  install(rt)
  const path = join(home, 'chat-index.sqlite')
  const old = new DatabaseSync(path)
  old.exec(`
    CREATE TABLE messages (id INTEGER PRIMARY KEY, session TEXT NOT NULL, seq INTEGER NOT NULL, time INTEGER NOT NULL, who TEXT NOT NULL, text TEXT NOT NULL, UNIQUE (session, seq));
    CREATE VIRTUAL TABLE lines USING fts5(text, content='messages', content_rowid='id', tokenize = 'trigram');
    CREATE TABLE marks (session TEXT PRIMARY KEY, through INTEGER NOT NULL, keep INTEGER NOT NULL, sealed INTEGER NOT NULL, turn INTEGER NOT NULL);
    INSERT INTO marks VALUES ('s1', 1, 0, 1, -1);
    PRAGMA user_version = 4;
  `)
  old.close()
  const found = await rt.searchOwnChat('b', 'Check nightly build status', { limit: 10 })
  assert.equal(found.lines.length, 1)
  assert.match(found.lines[0], /Check nightly build status/)
  const db = new DatabaseSync(path)
  try { assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5) } finally { db.close() }
})

test('FTS and indexed history agree, including subsequent catch-up and empty reads', async t => {
  const { rt, events, path } = runtime(t)
  const latest = await rt.latestOwnChat('b', { limit: 12 })
  assert.deepEqual((await rt.aroundOwnChat('b', '#6')).lines, latest)
  for (const query of ['message', '会议', 'message 会议']) {
    assert.deepEqual((await rt.searchOwnChat('b', query, { limit: 12 })).lines, latest)
  }
  assert.deepEqual((await rt.searchOwnChat('b', 'absent')).lines, [])
  assert.deepEqual((await rt.aroundOwnChat('b', '#99')).lines, latest.slice(-6))
  assert.match((await rt.aroundOwnChat('b', 'invalid')).error, /not an anchor/)
  const db = new DatabaseSync(path)
  try {
    db.exec("INSERT INTO lines (lines, rank) VALUES ('integrity-check', 1)")
    assert.equal(db.prepare('SELECT count(*) AS n FROM messages').get().n, 12)
    for (const query of ['message', '会议']) {
      const { sql, args } = termQuery([query], ['s1'], 20)
      assert.equal(db.prepare(sql).all(...args).length, 12)
    }
    const source = readFileSync(new URL('../src/features/search/host/chat-index.js', import.meta.url), 'utf8')
    for (const [name, params] of [['before', ['s1', 6, 6]], ['from', ['s1', 6, 6]], ['between', ['s1', 3, 6, 6]]]) {
      const sql = new RegExp(`${name}: db.prepare\\('([^']+)'\\)`).exec(source)?.[1]
      assert.ok(sql)
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params).map(row => row.detail).join('\n')
      assert.match(plan, /USING INDEX messages_session_seq/)
      assert.doesNotMatch(plan, /SCAN|TEMP B-TREE/)
    }
    events.push({ seq: 12, time: 12, text: 'message 会议 12' })
    const appended = await rt.latestOwnChat('b', { limit: 13 })
    assert.deepEqual(appended, [...latest, '[#12 · 12] User: message 会议 12'])
    assert.deepEqual((await rt.searchOwnChat('b', 'message', { limit: 13 })).lines, appended)
    db.exec("INSERT INTO lines (lines, rank) VALUES ('integrity-check', 1)")
    assert.equal(db.prepare('SELECT count(*) AS n FROM messages').get().n, 13)
  } finally { db.close() }
  rt.partsOf = () => []
  assert.deepEqual(await rt.latestOwnChat('b'), [])
  assert.deepEqual((await rt.searchOwnChat('b', 'message')).lines, [])
})


// Two parts of one Bot's own chat. Part 1 is an earlier part with a throughSeq bound (the
// part moved on mid-turn), part 2 is the part asking, whose open turn is hidden.
function scenario() {
  const cap = [
    { seq: 0, time: 10, type: 'turn/start' },
    { seq: 1, time: 11, who: 'user', text: '部署脚本改好了吗' },
    { seq: 2, time: 12, who: 'you', text: '部署脚本已经改好' },
    { seq: 3, time: 13, who: 'user', text: '明天发版' },
    { seq: 4, time: 14, type: 'turn/start' },
    { seq: 5, time: 15, who: 'user', text: '会话索引有循环依赖' },
    { seq: 6, time: 16, who: 'you', text: '我看一下循环依赖' },
    { seq: 7, time: 17, who: 'user', text: '窗口期要先对齐发版节奏' },
  ]
  const now = [
    { seq: 0, time: 20, who: 'user', text: '帮我查一下部署脚本' },
    { seq: 1, time: 21, who: 'you', text: '好的' },
    { seq: 2, time: 22, type: 'turn/start' },
    { seq: 3, time: 23, who: 'user', text: '隐藏测试词丙' },
  ]
  const parts = [
    { sessionId: 's1', number: 1, startedAt: 10, endedAt: 18, throughSeq: 5 },
    { sessionId: 's2', number: 2, startedAt: 20 },
  ]
  return { parts, logs: { s1: cap, s2: now } }
}

const cut = sessionId => (events) => ({
  source: 'prepared',
  header: { id: sessionId },
  inheritedEventCount: 0,
  cursor: events.at(-1)?.seq ?? -1,
  events,
  retain() { return this },
  [Symbol.dispose]() {},
})

// The same chat served two ways: DSH's session query service (what the host mounts), or
// the pages chat-index used to stitch together itself.
function chatRuntime(t, { parts, logs }, { native }) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-chat-index-native-'))
  const dispose = []
  const calls = { page: 0, observe: 0, read: 0, events: 0 }
  const observation = (sessionId) => {
    const events = (logs[sessionId] ?? []).map(event => ({ ...event }))
    return {
      source: 'prepared',
      header: { id: sessionId },
      inheritedEventCount: 0,
      cursor: events.at(-1)?.seq ?? -1,
      get events() { calls.events += 1; return events },
      retain() { return this },
      [Symbol.dispose]() {},
    }
  }
  const query = {
    observeSession: async (sessionId) => { calls.observe += 1; return observation(sessionId) },
    readSession: async (sessionId) => {
      calls.read += 1
      return { session: { id: sessionId }, inheritedEventCount: 0, events: (logs[sessionId] ?? []).map(event => ({ ...event })) }
    },
  }
  const rt = {
    home,
    ctx: {
      effect: fn => dispose.push(fn()),
      get: name => (name === 'sessionQuery' ? query : undefined),
      sessionController: {
        page: async ({ address }) => {
          calls.page += 1
          return { records: (logs[address.sessionId] ?? []).map(event => ({ event: { ...event } })), hasMore: false }
        },
      },
    },
    partsOf: () => parts,
    partsOfThread: () => parts,
    historyEntry: (event) => (event.type === 'turn/start' ? undefined : { text: event.text, who: event.who, keepAnswers: true }),
    clock: time => String(time),
    warn: (...args) => assert.fail(args.join(' ')),
  }
  const close = () => {
    for (const stop of dispose.splice(0)) stop()
  }
  const reopen = () => {
    install(rt)
    if (!native) rt.ctx.get = () => undefined
  }
  t.after(() => { close(); removeHome(home) })
  reopen()
  return { rt, calls, close, reopen }
}

test('a catch-up reads the part through DSH session query, not pages of our own', async t => {
  const { rt, calls } = chatRuntime(t, scenario(), { native: true })
  const found = await rt.searchOwnChat('b', '部署脚本', { askingId: 's2', limit: 10 })
  assert.ok(found.lines.length > 0)
  assert.equal(calls.observe, 2)
  assert.equal(calls.page, 0)
  assert.equal(calls.read, 0)
  // Nothing new on the next read: the cut is not copied again.
  const before = calls.events
  await rt.searchOwnChat('b', '部署脚本', { askingId: 's2', limit: 10 })
  assert.equal(calls.observe, 4)
  assert.equal(calls.events, before)
  assert.equal(calls.page, 0)
})

test('readSession alone is enough for a catch-up', async t => {
  const { rt, calls } = chatRuntime(t, scenario(), { native: true })
  const { logs } = scenario()
  rt.ctx.get = name => (name === 'sessionQuery' ? {
    readSession: async (sessionId) => {
      calls.read += 1
      return { session: { id: sessionId }, inheritedEventCount: 0, events: (logs[sessionId] ?? []).map(event => ({ ...event })) }
    },
  } : undefined)
  assert.ok((await rt.searchOwnChat('b', '会话索引', { limit: 10 })).lines.length > 0)
  assert.equal(calls.read, 2)
  assert.equal(calls.page, 0)
})

test('Chinese search, the hidden turn, bounds and around read the same through sessionQuery', async t => {
  const paged = chatRuntime(t, scenario(), { native: false })
  const native = chatRuntime(t, scenario(), { native: true })
  const queries = ['部署', '部署脚本', '明天', '发版', '循环依赖', '会话索引', '窗口期', '隐藏测试词丙', 'absent']
  const seen = []
  for (const query of queries) {
    for (const askingId of [undefined, 's2']) {
      const expected = await paged.rt.searchOwnChat('b', query, { askingId, limit: 10 })
      const actual = await native.rt.searchOwnChat('b', query, { askingId, limit: 10 })
      assert.deepEqual(actual, expected, 'search ' + JSON.stringify(query) + ' asking ' + askingId)
      seen.push([query, askingId, expected.lines.length])
    }
    assert.deepEqual(await native.rt.latestOwnChat('b', { askingId: 's2', limit: 10 }), await paged.rt.latestOwnChat('b', { askingId: 's2', limit: 10 }))
  }
  for (const anchor of ['#6', 'part 1 #5', 'part 2 #3', '#99']) {
    assert.deepEqual(await native.rt.aroundOwnChat('b', anchor, 's2'), await paged.rt.aroundOwnChat('b', anchor, 's2'), 'around ' + anchor)
  }
  // What those assertions must cover: Chinese text found, the asking turn kept out, and
  // the bounded earlier part trimmed at its throughSeq.
  const count = (query, askingId) => seen.find(([q, a]) => q === query && a === askingId)[2]
  assert.ok(count('部署脚本', undefined) > 0, 'Chinese hit across parts')
  assert.ok(count('明天', undefined) > 0, 'two-character Chinese term hits')
  assert.ok(count('会话索引', undefined) > 0, 'bounded part is searchable inside its bound')
  assert.equal(count('窗口期', undefined), 0, 'bounds keeps seq beyond throughSeq out')
  // The row the bound trimmed is in the index all the same, so the bound is what hides it.
  const rows = new DatabaseSync(join(paged.rt.home, 'chat-index.sqlite'))
  try {
    assert.equal(rows.prepare("SELECT count(*) AS n FROM messages WHERE text LIKE '%窗口期%'").get().n, 1)
    assert.equal(rows.prepare("SELECT count(*) AS n FROM messages WHERE text LIKE '%隐藏测试词丙%'").get().n, 1)
  } finally { rows.close() }
  assert.ok(count('隐藏测试词丙', undefined) > 0, 'the asking turn is indexed')
  assert.equal(count('隐藏测试词丙', 's2'), 0, 'hidden keeps the asking turn out')
})

test('a part whose stored log is damaged adds nothing and the others still read', async t => {
  const { rt, calls } = chatRuntime(t, scenario(), { native: true })
  const { logs } = scenario()
  rt.ctx.get = name => (name === 'sessionQuery' ? {
    observeSession: async (sessionId) => {
      calls.observe += 1
      if (sessionId === 's1') throw Object.assign(new Error('stored session "s1" is corrupt: bad frame'), { code: 'SESSION_QUERY_CORRUPT_SESSION' })
      return cut(sessionId)(logs[sessionId].map(event => ({ ...event })))
    },
  } : undefined)
  const found = await rt.searchOwnChat('b', '部署脚本', { limit: 10 })
  assert.ok(found.lines.length > 0)
  assert.ok(found.lines.every(line => !line.includes('已经改好')))
  assert.equal(calls.page, 0)
})

test('a missing part adds nothing, as a missing page already did', async t => {
  const { rt, calls } = chatRuntime(t, scenario(), { native: true })
  const { logs } = scenario()
  rt.ctx.get = name => (name === 'sessionQuery' ? {
    observeSession: async (sessionId) => {
      calls.observe += 1
      if (sessionId === 's1') throw Object.assign(new Error('session "s1" not found'), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' })
      return cut(sessionId)(logs[sessionId].map(event => ({ ...event })))
    },
  } : undefined)
  assert.ok((await rt.searchOwnChat('b', '部署脚本', { limit: 10 })).lines.length > 0)
  assert.equal(calls.page, 0)
})

test('a deleted index file is still rebuilt from the logs read through sessionQuery', async t => {
  const { rt, calls, close, reopen } = chatRuntime(t, scenario(), { native: true })
  const path = join(rt.home, 'chat-index.sqlite')
  await rt.latestOwnChat('b', { limit: 3 })
  // Windows cannot unlink an open file, so the index is closed before it is deleted.
  close()
  for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true })
  reopen()
  assert.ok((await rt.searchOwnChat('b', '循环依赖', { limit: 10 })).lines.length > 0)
  assert.ok(calls.observe >= 4)
  assert.equal(calls.page, 0)
})
