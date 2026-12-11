import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { cleanText, install as installDiagnostics, metricsText, reportMarkdown, sessionFileInfo, sessionText } from '../src/features/feedback/host/diagnostics.js'
import { BLOCKING_CODES, failureLine, install as installTurns, turnFailure } from '../src/host/turns.js'
import { errorCode } from '../src/host/channel.js'
import { SOURCE_KIND } from '../src/host/constants.js'

test('cleanText hides keys, tokens and the home folder', () => {
  const home = '/home/user'
  const text = 'key sk-abcdef123456 and Bearer abc.def.ghi.jkl at http://h:1/?token=XYZ123&x=1 in /home/user/.dsh/bot, "api_key": "zzzzzzzzz", saved VALUE1234'
  const out = cleanText(text, { home, redact: value => value.replaceAll('VALUE1234', '[secret:DEMO]') })
  assert.equal(out, 'key sk-[hidden] and Bearer [hidden] at http://h:1/?token=[hidden]&x=1 in ~/.dsh/bot, "api_key": "[hidden]", saved [secret:DEMO]')
  assert.equal(cleanText('C:\\Users\\Shared\\x and C:/Users/Shared/y', { home: 'C:\\Users\\Shared' }), '~\\x and ~/y')
  assert.ok(cleanText('x'.repeat(5000)).length < 2100)
})

test('cleanText hides the folded home folder DSH names a project after', () => {
  // DSH folds the cwd into a project folder name: separators become '-'.
  assert.equal(cleanText('sessions/--Users-casey-DS~0020Bot--/x', { home: '/Users/casey' }), 'sessions/--~-DS~0020Bot--/x')
  assert.equal(cleanText('sessions/--users-CASEY-Code--/x', { home: '/Users/casey' }), 'sessions/--~-Code--/x')
  // A Linux home and a Windows drive are the same folder in folded form.
  assert.equal(cleanText('--home-casey-work--', { home: '/home/casey' }), '--~-work--')
  assert.equal(cleanText('--C-Users-casey-Code--', { home: 'C:\\Users\\casey' }), '--~-Code--')
  // A home with a space or non-ASCII letters: the encoded spelling, and the literal one
  // that a CLI folding without DSH's escaping writes.
  assert.equal(cleanText('--Users-Bob~0020Smith-Clients-Acme--', { home: '/Users/Bob Smith' }), '--~-Clients-Acme--')
  assert.equal(cleanText('--Users-~5F20~4E09-work--', { home: '/Users/\u5F20\u4E09' }), '--~-work--')
  assert.equal(cleanText('--Users-\u5F20\u4E09-Code--', { home: '/Users/\u5F20\u4E09' }), '--~-Code--')
  // A drive right before the folded home, at the start of the text, goes too.
  // The cut keeps the dashes in front; no part of the home is left.
  const cut = cleanText('C--Users-bob-Clients', { home: 'C:\\Users\\bob' })
  assert.doesNotMatch(cut, /Users|bob/i)
  assert.match(cut, /Clients/)
  // A word that merely starts like the home is not a folder and stays.
  assert.equal(cleanText('--Users-another-x--', { home: '/Users/casey' }), '--Users-another-x--')
  assert.equal(cleanText('the file is root-owned and root-writable', { home: '/root' }), 'the file is root-owned and root-writable')
  assert.equal(cleanText('powerUsers-casey-x', { home: '/Users/casey' }), 'powerUsers-casey-x')
})

test('a Session path that DSH names in other shapes keeps only the log file name', () => {
  const outside = ['', 'Volumes', 'Clients', 'Acme'].join('/')
  // The v0 generation is `session.jsonl`.
  assert.equal(cleanText(`(raw log: ${outside}/.dsh/sessions/--Volumes-Clients-Acme--/s1/session.jsonl)`, { home: '/home/runner' }), '(raw log: session.jsonl)')
  // A Session without a cwd lives under `_no-cwd`.
  assert.equal(cleanText(`(raw log: ${outside}/.dsh/sessions/_no-cwd/s1/session.v4.jsonl.zstd)`, { home: '/home/runner' }), '(raw log: session.v4.jsonl.zstd)')
  // A Windows path inside JSON is escaped, so every separator is doubled.
  const escaped = `${['C:', 'Volumes', 'Clients', 'Acme'].join('\\\\')}\\\\sessions\\\\--C-Volumes-Clients-Acme--\\\\s1\\\\session.v4.jsonl.zstd`
  assert.equal(cleanText(`(raw log: ${escaped})`, { home: 'C:\\Users\\runner' }), '(raw log: session.v4.jsonl.zstd)')
  // An address that carries the path keeps its own head.
  assert.equal(cleanText('https://example.com/sessions/--proj--/s1/session.v1.jsonl?x=1', { home: '/home/runner' }), 'https://example.com/session.v1.jsonl?x=1')
})

test('a Session path in a message keeps only the log file name', () => {
  // DSH's own failure names the raw log with its absolute path, project folder included.
  // The path is built at run time so the leak scan does not read the made-up one as real.
  const home = ['', 'Users', 'casey', '.dsh'].join('/')
  assert.equal(
    cleanText(`stored session "x" is corrupt (raw log: ${home}/sessions/--Users-casey-Clients-Acme--/session-4f06/session.v4.jsonl.zstd)`, { home: '/home/runner' }),
    'stored session "x" is corrupt (raw log: session.v4.jsonl.zstd)',
  )
  // A cwd outside the home folder never matches the home rule; the path still goes.
  // Built at run time for the same reason.
  const outside = ['', 'Volumes', 'Clients', 'Acme'].join('/')
  assert.equal(
    cleanText(`(raw log: ${outside}/sessions/--Volumes-Clients-Acme--/session-9/session.v1.jsonl)`, { home: '/home/runner' }),
    '(raw log: session.v1.jsonl)',
  )
  assert.equal(cleanText('C:\\data\\sessions\\--C-Clients-Acme--\\session-1\\session.v4.jsonl.zstd', { home: 'C:\\Users\\runner' }), 'session.v4.jsonl.zstd')
})

test('a corrupt Session log is found by its real directory name and named without the project folder', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-session-'))
  t.after(() => removeHome(root))
  // DSH names the directory after the session id itself, encoded as one path segment;
  // a cwd with a space is encoded the same way (format.ts encodeSegment).
  const id = 'session-4f06a8c1-2e57-4bd3-9a1e-7c2d5b3f9a10'
  const dir = join(root, 'sessions', '--Users-casey-Clients-Acme--', id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'session.v1.jsonl'), 'x'.repeat(2048))
  assert.deepEqual(sessionFileInfo(root, id), { sessionLog: 'session.v1.jsonl', sessionBytes: 2048 })
  assert.equal(sessionFileInfo(root, 'session-gone'), undefined)
  assert.equal(sessionFileInfo(undefined, id), undefined)
  assert.equal(sessionFileInfo('', id), undefined)
  // A stat that fails leaves the entry without the file, never throws.
  assert.equal(sessionFileInfo(root, id, { statOf: () => { throw new Error('EPERM') } }), undefined)
})

test('the log DSH reads is the highest canonical generation of the directory', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-session-'))
  t.after(() => removeHome(root))
  const id = 'session-4f06a8c1-2e57-4bd3-9a1e-7c2d5b3f9a10'
  const dir = join(root, 'sessions', '--Users-casey--', id)
  mkdirSync(dir, { recursive: true })
  // A migration leaves the generation it read from beside the one it published, and the
  // order readdir returns is not sorted: the older one comes first here.
  writeFileSync(join(dir, 'session.v3.jsonl'), 'y'.repeat(11))
  writeFileSync(join(dir, 'session.v4.jsonl'), 'x'.repeat(22))
  assert.deepEqual(sessionFileInfo(root, id), { sessionLog: 'session.v4.jsonl', sessionBytes: 22 })
  // Version zero keeps the original name, and a compressed store adds its suffix to it.
  rmSync(join(dir, 'session.v3.jsonl'))
  rmSync(join(dir, 'session.v4.jsonl'))
  writeFileSync(join(dir, 'session.jsonl'), 'z'.repeat(33))
  assert.deepEqual(sessionFileInfo(root, id), { sessionLog: 'session.jsonl', sessionBytes: 33 })
  // Canonical names of both encodings in one directory: DSH reads neither, so none is named.
  writeFileSync(join(dir, 'session.jsonl.zstd'), 'w'.repeat(44))
  assert.equal(sessionFileInfo(root, id), undefined)
  rmSync(join(dir, 'session.jsonl'))
  assert.deepEqual(sessionFileInfo(root, id), { sessionLog: 'session.jsonl.zstd', sessionBytes: 44 })
  // Names DSH does not accept as a generation name nothing, whatever they sort next to.
  for (const name of ['session.v0.jsonl', 'session.v04.jsonl', 'session.V4.jsonl', 'session.v4.jsonl.tmp', 'session.v4.jsonl.zstd.tmp']) {
    writeFileSync(join(dir, name), 'q'.repeat(5))
  }
  assert.deepEqual(sessionFileInfo(root, id), { sessionLog: 'session.jsonl.zstd', sessionBytes: 44 })
})

test('an id that lies in two project folders names no file, as DSH reads none', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-session-'))
  t.after(() => removeHome(root))
  const id = 'session-4f06a8c1-2e57-4bd3-9a1e-7c2d5b3f9a10'
  for (const [folder, bytes] of [['--a-old--', 11], ['--z-new--', 22]]) {
    const dir = join(root, 'sessions', folder, id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'session.v4.jsonl'), 'x'.repeat(bytes))
  }
  assert.equal(sessionFileInfo(root, id), undefined)
  // With one of them gone, the other is the one DSH reads.
  rmSync(join(root, 'sessions', '--a-old--'), { recursive: true, force: true })
  assert.deepEqual(sessionFileInfo(root, id), { sessionLog: 'session.v4.jsonl', sessionBytes: 22 })
})

test('cleanText bounds a large input', () => {
  // Plain text with no session path, and a minified JSON error body: both are cut to
  // the same bound. No wall-clock limit is asserted here: it only makes the test
  // flaky on a loaded machine, and the patterns are anchored and bounded.
  const plain = cleanText('a'.repeat(200 * 1024), { home: '/home/runner' })
  assert.ok(plain.length < 2100, `${plain.length}`)
  const json = JSON.stringify({ error: { message: 'x', detail: 'y'.repeat(200) }, lines: Array.from({ length: 4000 }, (_, at) => `sessions and session-${at} path/fragment`) })
  assert.ok(json.length > 100 * 1024, `${json.length}`)
  const out = cleanText(json, { home: '/home/runner' })
  assert.ok(out.length < 2100, `${out.length}`)
  assert.ok(out.startsWith('{"error":{"message":"x"'), out.slice(0, 40))
})

test('a raw log path with a space in the home folder keeps no part of the user name', async (t) => {
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  for (const home of ['/Users/Bob Smith', 'C:\\Users\\Bob Smith']) {
    // The module reads the home it runs with, so the test runs with the same one.
    process.env.HOME = home
    process.env.USERPROFILE = home
    const dir = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
    t.after(() => removeHome(dir))
    const rt = host(dir)
    const raw = `${home}/.dsh/sessions/--Users-Bob~0020Smith-Clients-Acme--/s1/session.v4.jsonl.zstd`
    rt.noteFailure({ source: 'turn', code: 'SESSION_QUERY_CORRUPT_SESSION', text: `stored session "x" is corrupt (raw log: ${raw})` })
    const [entry] = await rt.diagnostics.entries()
    const text = await rt.diagnostics.logText()
    const report = await rt.diagnostics.report()
    // The stop waits for the queued write, so the file is whole when it is read.
    await rt.stop()
    const onDisk = readFileSync(join(dir, 'logs', 'diagnostics.jsonl'), 'utf8')
    for (const shown of [entry.text, text, report.markdown, onDisk]) {
      assert.doesNotMatch(shown, /Bob/, shown)
      assert.match(shown, /raw log: session\.v4\.jsonl\.zstd/, shown)
    }
  }
})

test('cleanText hides standalone credentials it was never given', () => {
  // Synthetic shapes only, built from parts so no string looks like a real key.
  const made = (...parts) => parts.join('')
  const out = cleanText([
    made('ghp_', 'A1'.repeat(12)),
    made('github_pat_', 'B2'.repeat(12)),
    made('AKIA', '0'.repeat(16)),
    made('xoxb-', '1234', '-', 'abcd'.repeat(3)),
    made('AIza', 'C3'.repeat(12)),
    made('eyJ', 'hbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxIn0', '.', 'dGVzdC1zaWduYXR1cmUtcGFydA'),
  ].join(' '), { home: '' })
  assert.equal(out, '[hidden] [hidden] [hidden] [hidden] [hidden] [hidden]')
})

// `stop()` runs the cleanups, as the plugin's stop does.
function host(home, extra = {}) {
  const warnings = []
  const cleanups = []
  const effect = (execute) => {
    const cleanup = execute()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
  const rt = {
    ctx: { logger: { warn: (...args) => warnings.push(args) }, effect },
    home,
    config: {},
    state: { bots: { a: { id: 'a', name: 'Chief', model: 'deepseek/deepseek-chat' } }, mainBotIds: ['a'], rooms: {} },
    readOnly: () => undefined,
    ...extra,
  }
  installDiagnostics(rt)
  rt.stop = () => Promise.all(cleanups.map(cleanup => cleanup()))
  return rt
}

test('warnings are kept, cleaned, written to the log, and read back after a restart', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  const error = Object.assign(new Error(`cannot open ${homedir()}/x with sk-abcdefghij`), { code: 'EACCES' })
  const quiet = t.mock.method(console, 'error', () => {})
  const rt = host(home)
  rt.warn('anbot: state write failed: %s', error)
  rt.noteFailure({ source: 'turn', text: 'Rate limited', code: 'RATE_LIMIT', status: 429, bot: 'Chief', where: 'own chat' })
  const [first, second] = await rt.diagnostics.entries()
  assert.equal(first.level, 'warn')
  assert.equal(first.code, 'EACCES')
  assert.equal(first.text, 'state write failed: cannot open ~/x with sk-[hidden]')
  assert.match(first.stack, /^at TestContext/)
  assert.equal(second.code, 'RATE_LIMIT')

  const report = await rt.diagnostics.report({ client: { surface: 'Web', language: 'zh-CN', userAgent: 'Test/1' }, clientErrors: [{ time: 1, text: 'state: HTTP 502' }] })
  assert.equal(report.issuesUrl, 'https://github.com/rml4791lol-lang/Anbot/issues/new')
  assert.match(report.markdown, /\| Anbot \| \d+\.\d+\.\d+ \|/)
  assert.match(report.markdown, /\| Surface \| Web \|/)
  assert.match(report.markdown, /\| Models \| deepseek\/deepseek-chat \|/)
  assert.match(report.markdown, /WARN host \[EACCES\] state write failed/)
  assert.match(report.markdown, /ERROR turn \(Chief · own chat\) \[RATE_LIMIT 429\] Rate limited/)
  assert.match(report.markdown, /ERROR browser state: HTTP 502/)
  assert.doesNotMatch(report.markdown, /sk-abc|\/home\//)
  assert.equal(report.entries[0].code, 'RATE_LIMIT', 'newest first')

  // Written as JSON lines; a new host reads them back.
  await rt.stop()
  assert.equal(readFileSync(join(home, 'logs', 'diagnostics.jsonl'), 'utf8').trim().split('\n').length, 2)
  const again = host(home)
  assert.deepEqual((await again.diagnostics.entries()).map(entry => entry.code), ['EACCES', 'RATE_LIMIT'])
  assert.match(await again.diagnostics.logText(), /\n {4}at TestContext/)
  await again.diagnostics.clear()
  assert.deepEqual(await again.diagnostics.entries(), [])
  assert.deepEqual(await host(home).diagnostics.entries(), [])
  quiet.mock.restore()
})

test('warnings send only cleaned text to the logger and stderr', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  const values = ['synthetic-api-key-123456', 'synthetic-bearer-token-12345', 'synthetic-query-token-12345']
  const error = new Error(`api_key=${values[0]} Bearer ${values[1]} https://example.invalid/?token=${values[2]}`)
  error.stack = `${error.name}: ${error.message}\n    at fake (https://example.invalid/?token=${values[2]}:1:1)`
  const warnings = []
  const stderr = []
  const quiet = t.mock.method(console, 'error', (...args) => stderr.push(args.join(' ')))
  const rt = host(home, { config: { diagnosticsFile: false } })
  rt.ctx.logger.warn = (...args) => warnings.push(args)
  rt.warn('anbot: warning: %s', error)
  quiet.mock.restore()

  assert.equal(warnings[0][0], '%s')
  assert.match(warnings[0][1], /\[hidden\]/)
  assert.match(stderr[0], /\[hidden\]/)
  assert.match(stderr[0], /at fake/)
  for (const value of values) {
    assert.equal(warnings.flat().join('\n').includes(value), false)
    assert.equal(stderr.join('\n').includes(value), false)
  }
})

test('diagnostics append fallback redacts an error message', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  const value = 'synthetic-api-key-append-123456'
  const stderr = []
  const quiet = t.mock.method(console, 'error', (...args) => stderr.push(args.join(' ')))
  const rt = host(home)
  const originalAppend = fsp.appendFile
  fsp.appendFile = async (path, ...args) => {
    if (path === join(home, 'logs', 'diagnostics.jsonl')) throw new Error(`synthetic append failure api_key=${value}`)
    return originalAppend(path, ...args)
  }
  syncBuiltinESMExports()
  try {
    rt.noteFailure({ text: 'synthetic entry' })
    await rt.diagnostics.clear()
  } finally {
    fsp.appendFile = originalAppend
    syncBuiltinESMExports()
    quiet.mock.restore()
  }
  assert.equal(stderr.join('\n').includes(value), false)
  assert.match(stderr.join('\n'), /api_key=\[hidden\]/)
})

// #226: a test removed `home` right after the stop while a warning was still being
// written there, and the removal failed with ENOTEMPTY.
test('a stop waits for the log writes queued before it, and nothing is written after it', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  t.mock.method(console, 'error', () => {})
  const log = join(home, 'logs', 'diagnostics.jsonl')
  const originalAppend = fsp.appendFile
  let reached
  const appending = new Promise((resolve) => { reached = resolve })
  let release
  const gate = new Promise((resolve) => { release = resolve })
  fsp.appendFile = async (...args) => {
    reached()
    await gate
    return originalAppend(...args)
  }
  syncBuiltinESMExports()
  t.after(() => {
    fsp.appendFile = originalAppend
    syncBuiltinESMExports()
  })
  const rt = host(home)
  rt.warn('anbot: before the stop')
  await appending
  let stopped = false
  const stopping = rt.stop().then(() => { stopped = true })
  await Promise.resolve()
  assert.equal(stopped, false, 'the stop waits for the write in progress')
  release()
  await stopping
  assert.match(readFileSync(log, 'utf8'), /before the stop/)

  rt.warn('anbot: after the stop')
  await rt.diagnostics.clear()
  // A write queued after the stop would be part of what a second stop waits for.
  await rt.stop()
  const lines = readFileSync(log, 'utf8').trim().split('\n')
  assert.equal(lines.length, 1, 'neither the warning nor the clear reached the file')
  assert.match(lines[0], /before the stop/)
  assert.equal((await rt.diagnostics.entries()).length, 0, 'the clear still empties the list in memory')
})

test('reportMarkdown says when nothing went wrong', () => {
  const text = reportMarkdown({ facts: { botVersion: '0.1.0', os: 'linux' } })
  assert.match(text, /No host errors recorded\./)
  assert.doesNotMatch(text, /DSH \|/)
})

test('errorCode tells refusals from Anbot faults', () => {
  assert.equal(errorCode(new Error('Unknown Bot')), 'bot/refused')
  assert.equal(errorCode(new TypeError('x is undefined')), 'bot/internal')
  assert.equal(errorCode(Object.assign(new Error('no'), { code: 'ENOENT' })), 'bot/internal')
  assert.equal(errorCode(Object.assign(new Error('no'), { code: 'ERR_SQLITE_ERROR' })), 'bot/internal')
  assert.equal(errorCode(Object.assign(new Error('no'), { code: 'ERR_INVALID_ARG_TYPE' })), 'bot/internal')
  assert.equal(errorCode(Object.assign(new Error('no'), { code: 'bot/read-only' })), 'bot/read-only')
})

test('turnFailure drops AUTH messages and keeps the facts', () => {
  assert.deepEqual(turnFailure({ code: 'AUTH', message: 'bad key sk-12***34', status: 401 }), { code: 'AUTH', message: '', status: 401 })
  assert.deepEqual(turnFailure({ code: 'RATE_LIMIT', message: ' slow down ', requestId: 'r1' }), { code: 'RATE_LIMIT', message: 'slow down', requestId: 'r1' })
  assert.deepEqual(turnFailure(undefined), { code: 'UNKNOWN', message: '' })
  assert.equal(failureLine({ code: 'SERVER', status: 503, message: 'busy' }), 'SERVER 503: busy')
})

test('a 403 content audit is not an AUTH failure, and keeps its body and request id', () => {
  const body = 'upstream 403 request-id=00000000-0000-4000-8000-000000000000: {"error":{"message":"内容审计命中风险规则，请调整输入后重试","type":"content_policy_violation"}}'
  assert.deepEqual(turnFailure({ code: 'AUTH', status: 403, message: body }), {
    code: 'CONTENT_POLICY',
    message: body,
    status: 403,
    requestId: '00000000-0000-4000-8000-000000000000',
  })
  // A real auth failure keeps AUTH and still loses the provider text.
  assert.deepEqual(turnFailure({ code: 'AUTH', status: 401, message: 'invalid api key' }), { code: 'AUTH', message: '', status: 401 })
  // A 403 without an audit body stays as DSH classified it.
  assert.deepEqual(turnFailure({ code: 'AUTH', status: 403, message: 'forbidden' }), { code: 'AUTH', message: '', status: 403 })
  // A structured request id wins over one found in the text.
  assert.equal(turnFailure({ code: 'AUTH', status: 403, message: body, requestId: 'r1' }).requestId, 'r1')
})

function turnsHost() {
  let listener
  const delivered = []
  const noted = []
  const rt = {
    ctx: { on: (name, fn) => { if (name === 'session/event') listener = fn } },
    state: { exchangeTurns: {}, questions: {} },
    bots: { a: { id: 'a', name: 'Chief' }, b: { id: 'b', name: 'Writer' } },
    isBotSession: () => true,
    roomOf: () => undefined,
    groupOwners: new Map(),
    chatOwners: new Map(),
    botOf: id => rt.bots[id],
    selfOf: id => id,
    save: async () => {},
    deliver: async (args) => { delivered.push(args) },
    noteFailure: entry => noted.push(entry),
    warn() {},
    switchJobs: () => [],
    userWrote() {},
  }
  installTurns(rt)
  let seq = 0
  const emit = (id, type, data, session) => listener(session ?? { id }, { type, seq: ++seq, data })
  return { rt, emit, delivered, noted }
}

const failed = { kind: 'error', error: { code: 'SERVER', message: 'upstream busy', status: 503 } }

test('a failed reply to message_bot tells the sender instead of leaving it waiting', () => {
  const { emit, delivered, noted } = turnsHost()
  emit('b', 'turn/start', { turn: 1 })
  emit('b', 'user/message', { content: [{ type: 'text', text: 'hi' }], source: { kind: SOURCE_KIND, role: 'request', senderSessionId: 'a', exchangeId: 'x1' } })
  emit('b', 'turn/end', { turn: 1, reason: failed })
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].toId, 'a')
  assert.equal(delivered[0].role, 'reply')
  assert.equal(delivered[0].replyTo, 'x1')
  assert.match(delivered[0].text, /^Writer could not answer your message: its model call failed \(SERVER 503: upstream busy\)/)
  assert.deepEqual(noted.map(entry => [entry.source, entry.code, entry.bot, entry.where]), [['turn', 'SERVER', 'Writer', 'own chat']])
})

test('a failed group turn fails its waiter; a stopped one counts as no answer', () => {
  const { rt, emit } = turnsHost()
  rt.roomWaiters.set('r1', { resolve: () => assert.fail('resolved'), fail: failure => rt.roomWaiters.failed = failure })
  emit('b', 'turn/start', { turn: 1 })
  emit('b', 'user/message', { content: [], source: { kind: SOURCE_KIND, role: 'room', exchangeId: 'r1' } })
  emit('b', 'turn/end', { turn: 1, reason: failed })
  assert.deepEqual(rt.roomWaiters.failed, { code: 'SERVER', message: 'upstream busy', status: 503 })

  let value
  rt.roomWaiters.set('r2', { resolve: reply => { value = reply }, fail: () => assert.fail('failed') })
  emit('b', 'turn/start', { turn: 2 })
  emit('b', 'user/message', { content: [], source: { kind: SOURCE_KIND, role: 'room', exchangeId: 'r2' } })
  emit('b', 'turn/end', { turn: 2, reason: { kind: 'aborted', reason: { kind: 'user' } } })
  assert.equal(value, null)
})

// The failures the repair card is for, as the client reads them from `bot.blocked`.
test('the failures that block a Bot are the ones only the user can fix', () => {
  assert.deepEqual([...BLOCKING_CODES], ['MISSING_CREDENTIAL', 'INVALID_CREDENTIAL', 'AUTH', 'QUOTA', 'ACCOUNT_QUOTA', 'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_SIGNED_OUT', 'ACCOUNT_TOKEN_INVALID', 'LOCAL_AGENT_MISSING', 'LOCAL_AGENT_SIGNIN', 'LOCAL_AGENT_QUOTA', 'LOCAL_AGENT_EXIT', 'LOCAL_AGENT_ERROR'])
})

test('a local-agent error is reported and blocks the Bot', () => {
  const { rt, emit, noted } = turnsHost()
  const session = { id: 'b', requestHeader: () => ({ config: { provider: 'local-acp-fake', model: 'default' } }) }
  const error = { code: 'LOCAL_AGENT_ERROR', message: 'the local agent failed' }
  emit('b', 'turn/start', { turn: 1 }, session)
  emit('b', 'turn/end', { turn: 1, reason: { kind: 'error', error } }, session)
  assert.deepEqual(noted.map(entry => [entry.code, entry.text]), [[error.code, error.message]])
  assert.equal(rt.bots.b.blocked?.code, error.code)
  assert.equal(rt.bots.b.blocked?.provider, 'local-acp-fake')
})

test('a failure only the user can fix blocks its Bot with the facts, never the message, until a turn completes', () => {
  const { rt, emit } = turnsHost()
  const fail = (turn, error, session) => {
    emit('b', 'turn/start', { turn }, session)
    emit('b', 'turn/end', { turn, reason: { kind: 'error', error } }, session)
  }
  rt.bots.b.appliedModel = 'deepseek-official/deepseek-v4-flash'
  fail(1, { code: 'AUTH', message: 'bad key sk-12***34', status: 401, requestId: 'r1' })
  const { at, ...facts } = rt.bots.b.blocked
  assert.deepEqual(facts, { code: 'AUTH', status: 401, requestId: 'r1', provider: 'deepseek-official' })
  assert.equal(typeof at, 'number')
  // The route of the request that failed names the provider.
  const account = { id: 'b', requestHeader: () => ({ config: { provider: 'deepseek-account', model: 'deepseek-v4-flash' } }) }
  fail(2, { code: 'ACCOUNT_TOKEN_INVALID', message: '' }, account)
  assert.deepEqual(Object.keys(rt.bots.b.blocked), ['code', 'provider', 'at'])
  assert.equal(rt.bots.b.blocked.provider, 'deepseek-account')
  // A failure a retry can fix, or a stopped turn, leaves the block as it is.
  fail(3, { code: 'SERVER', message: 'busy', status: 503 })
  emit('b', 'turn/start', { turn: 4 })
  emit('b', 'turn/end', { turn: 4, reason: { kind: 'aborted', reason: { kind: 'user' } } })
  assert.equal(rt.bots.b.blocked.code, 'ACCOUNT_TOKEN_INVALID')
  emit('b', 'turn/start', { turn: 5 })
  emit('b', 'turn/end', { turn: 5, reason: { kind: 'completed' } })
  assert.equal(rt.bots.b.blocked, undefined)
})

test('a greeting a key, a sign-in or a balance stopped is held again; one that failed otherwise is not', () => {
  const { rt, emit } = turnsHost()
  const held = []
  rt.chatOwners.set('b', 'b')
  rt.holdKickoffAgain = id => held.push(id)
  rt.userAnswered = () => {}
  const greet = (turn, error) => {
    emit('b', 'turn/start', { turn })
    emit('b', 'user/message', { content: [{ type: 'text', text: '[Bot team setup]\nhi' }], source: { kind: SOURCE_KIND, role: 'kickoff', exchangeId: `k${turn}` } })
    emit('b', 'turn/end', { turn, reason: { kind: 'error', error } })
  }
  greet(1, { code: 'QUOTA', message: 'Insufficient Balance', status: 402 })
  greet(2, { code: 'SERVER', message: 'busy', status: 503 })
  assert.deepEqual(held, ['b'])
})

test('a completed turn the user opened, or a Retry, answers the message a greeting was held for', () => {
  const { rt, emit } = turnsHost()
  const answered = []
  rt.chatOwners.set('b', 'b')
  rt.userAnswered = id => answered.push(id)
  const run = (turn, source) => {
    emit('b', 'turn/start', { turn })
    emit('b', 'user/message', { content: [{ type: 'text', text: 'hi' }], source })
    emit('b', 'turn/end', { turn, reason: { kind: 'completed' } })
  }
  run(1, { kind: 'user' })
  run(2, { kind: SOURCE_KIND, role: 'request', senderSessionId: 'a', exchangeId: 'x1' })
  run(3, { kind: SOURCE_KIND, role: 'continue', exchangeId: 'c1' })
  assert.deepEqual(answered, ['b', 'b'])
})

test('a key lifts the key failures of the providers that read it, a sign-in the account ones, nothing a balance', () => {
  const { rt } = turnsHost()
  const blocked = {
    official: { code: 'AUTH', provider: 'deepseek-official' },
    stepfun: { code: 'MISSING_CREDENTIAL', provider: 'stepfun' },
    unknown: { code: 'INVALID_CREDENTIAL' },
    keyless: { code: 'AUTH', provider: 'ollama' },
    account: { code: 'ACCOUNT_TOKEN_INVALID', provider: 'deepseek-account' },
    lapsed: { code: 'ACCOUNT_SIGNED_OUT', provider: 'deepseek-account' },
    balance: { code: 'QUOTA', provider: 'deepseek-official' },
    accountBalance: { code: 'ACCOUNT_QUOTA', provider: 'deepseek-account' },
  }
  const reset = () => {
    rt.state.bots = Object.fromEntries(Object.entries(blocked).map(([id, facts]) => [id, { id, name: id, blocked: { ...facts, at: 1 } }]))
  }
  const released = []
  rt.releaseKickoff = async (bot) => { released.push(bot.id); return false }
  rt.keyRefs = () => new Map([['deepseek-official', 'DEEPSEEK_API_KEY'], ['stepfun', 'STEPFUN_API_KEY']])
  const still = () => Object.values(rt.state.bots).filter(bot => bot.blocked !== undefined).map(bot => bot.id)

  reset()
  rt.unblockBots({ ref: 'DEEPSEEK_API_KEY' })
  assert.deepEqual(released, ['official', 'unknown', 'keyless'])
  assert.deepEqual(still(), ['stepfun', 'account', 'lapsed', 'balance', 'accountBalance'])

  released.length = 0
  reset()
  rt.unblockBots({ signedIn: true })
  assert.deepEqual(released, ['account', 'lapsed'])

  // With no provider map to read, any key may be the fix.
  released.length = 0
  reset()
  rt.keyRefs = () => { throw new Error('no settings') }
  rt.unblockBots({ ref: 'DEEPSEEK_API_KEY' })
  assert.deepEqual(released, ['official', 'stepfun', 'unknown', 'keyless'])

  // A provider listed with its key again lifts only what its missing key blocked.
  released.length = 0
  reset()
  rt.unblockBots({ keyed: new Set(['stepfun', 'deepseek-official', 'ollama']) })
  assert.deepEqual(released, ['stepfun'])

  released.length = 0
  reset()
  rt.unblockBots()
  assert.deepEqual(released, [])
  assert.equal(still().length, Object.keys(blocked).length)
})

test('Retry adds no turn while a greeting is on its way or a turn runs in the Bot\'s chat', async () => {
  const { rt, emit, delivered } = turnsHost()
  rt.chatOf = id => id
  rt.releaseKickoff = async () => false
  let out = true
  rt.greetingOut = () => out
  await rt.resumeBot(rt.bots.b)
  out = false
  emit('b', 'turn/start', { turn: 1 })
  await rt.resumeBot(rt.bots.b)
  assert.equal(delivered.length, 0)
  emit('b', 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  await rt.resumeBot(rt.bots.b)
  assert.deepEqual(delivered.map(args => args.role), ['continue'])
})

// #637: the route a refused turn ran on is read from the Session's request header,
// not from the Bot's record — a group Session may carry another Bot's route.
test('a turn refused for not being a model endpoint refuses that route', () => {
  const { rt, emit } = turnsHost()
  const calls = []
  rt.routeRefused = async (ref, bot) => { calls.push([ref, bot?.id]) }
  const session = { id: 'b', requestHeader: () => ({ config: { provider: 'external', model: 'default' } }) }
  emit('b', 'turn/start', { turn: 1 }, session)
  emit('b', 'turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'HOSTED_ENGINE_ROUTE', message: 'provider "external" is a hosted loop engine route, not a model endpoint' } } }, session)
  assert.deepEqual(calls, [['external/default', 'b']])
  // An ordinary failure takes no such path.
  emit('b', 'turn/start', { turn: 2 }, session)
  emit('b', 'turn/end', { turn: 2, reason: failed }, session)
  assert.equal(calls.length, 1)
})

test('issueUrl fills the issue form, keeps the versions when the errors are too long, and falls back to the clipboard', async () => {
  const { issueUrl } = await import('../src/features/feedback/client/diagnostics.js')
  const base = 'https://github.com/rml4791lol-lang/Anbot/issues/new'
  const short = issueUrl(base, { what: 'Writer failed\nin the group', diagnostics: '| Anbot | 0.1.0 |' })
  assert.equal(short.inline, true)
  const params = new URL(short.url).searchParams
  assert.equal(params.get('template'), 'bug.yml')
  assert.equal(params.get('title'), 'Writer failed')
  assert.equal(params.get('what'), 'Writer failed\nin the group')
  assert.equal(params.get('diagnostics'), '| Anbot | 0.1.0 |')
  const long = issueUrl(base, { diagnostics: '错误'.repeat(2000) })
  assert.equal(long.inline, false)
  assert.ok(long.url.length < 7000)
  assert.match(new URL(long.url).searchParams.get('diagnostics'), /clipboard/)
  assert.equal(new URL(long.url).searchParams.has('title'), false)
  const table = '| | |\n|---|---|\n| Anbot | 0.1.2 |\n| DSH | 0.2.0 |'
  const errors = issueUrl(base, { what: 'Writer failed', diagnostics: `${table}\n\nRecent host errors:\n${'错误'.repeat(2000)}` })
  assert.equal(errors.inline, false)
  assert.ok(errors.url.length < 7000)
  const kept = new URL(errors.url).searchParams.get('diagnostics')
  assert.ok(kept.startsWith(`${table}\n\n`))
  assert.match(kept, /clipboard: paste them below this line/)
  assert.doesNotMatch(kept, /错误/)
})

test('a browser error is noted once, repeats are counted, and clear empties the list', async () => {
  const { noteClientError, markNoted, clientErrors, clearClientErrors } = await import('../src/features/feedback/client/diagnostics.js')
  clearClientErrors()
  const shown = markNoted(new Error('Could not reach DSH.'))
  noteClientError('menu', shown)
  assert.equal(clientErrors().length, 0)
  const failed = new Error('HTTP 502')
  noteClientError('state', failed)
  noteClientError('menu', failed)
  noteClientError('state', new Error('HTTP 502'))
  assert.deepEqual(clientErrors().map(entry => entry.text), ['state: HTTP 502 (×2)'])
  clearClientErrors()
  assert.equal(clientErrors().length, 0)
})

test('a repeat never rewrites the log, and a summary line says how often it happened', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  t.mock.method(console, 'error', () => {})
  mkdirSync(join(home, 'logs'), { recursive: true })
  const log = join(home, 'logs', 'diagnostics.jsonl')
  const old = Array.from({ length: 200 }, (_, at) => JSON.stringify({ time: at + 1, level: 'error', source: 'host', text: `old ${at}` })).join('\n') + '\n'
  writeFileSync(log, old)
  const rt = host(home, { config: { dedupeWindowMs: 40 } })
  const error = Object.assign(new Error('the skill loader is disabled'), { code: 'EBUSY' })
  for (let at = 0; at < 100; at += 1) rt.warnOnce('session-1', 'skill-mask', 'anbot: skill mask for %s is unavailable: %s', 'session-1', error)
  // Another writer shares the DSH home and appends its own line while this one runs.
  const foreign = JSON.stringify({ time: 500, level: 'error', source: 'host', text: 'from the other process' })
  writeFileSync(log, `${readFileSync(log, 'utf8')}${foreign}\n`)
  await rt.stop()
  const lines = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const text = 'skill mask for session-1 is unavailable: the skill loader is disabled'
  assert.equal(lines.filter(line => line.text === text).length, 1, 'the plain failure is written once')
  assert.equal(lines.find(line => line.text === 'from the other process')?.time, 500, 'the other writer\'s line is kept')
  // The 200 old lines, the first failure, the other writer's line, and one summary.
  assert.equal(lines.length, 203, 'append-only: every line that was there stays')
  const summary = lines.at(-1)
  assert.equal(summary.count, 99)
  assert.match(summary.text, /repeated 99 more times/)
  assert.equal(lines.filter(line => line.text.startsWith('old ')).length, 200, 'old lines are never rewritten')
})

test('a counted burst reads as its real number in the entries, the log text and the report', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  t.mock.method(console, 'error', () => {})
  const rt = host(home, { config: { dedupeWindowMs: 10_000 } })
  const error = Object.assign(new Error('the skill loader is disabled'), { code: 'EBUSY' })
  for (let at = 0; at < 100; at += 1) rt.warnOnce('session-1', 'skill-mask', 'anbot: skill mask for %s is unavailable: %s', 'session-1', error)
  const text = 'skill mask for session-1 is unavailable: the skill loader is disabled'
  // While the window is open, the first line stands for the one occurrence it was written for.
  const [open] = (await rt.diagnostics.entries()).filter(entry => entry.text === text)
  assert.equal(open.count, undefined)
  await rt.stop()
  const shown = (await rt.diagnostics.entries()).filter(entry => entry.text.startsWith(text))
  assert.deepEqual(shown.map(entry => [entry.text, entry.count ?? 1]), [[text, 1], [`${text} (repeated 99 more times)`, 99]])
  // The two lines together stand for the 100 occurrences, not for 199.
  assert.equal(shown.reduce((sum, entry) => sum + (entry.count ?? 1), 0), 100)
  for (const lines of [(await rt.diagnostics.logText()).split('\n'), (await rt.diagnostics.report()).markdown.split('\n')]) {
    // Entry lines only: the report also names the text in its stack block.
    const mine = lines.filter(line => /^\d{4}-\d{2}-\d{2}T/.test(line) && line.includes(text))
    assert.equal(mine.length, 2, mine.join('\n'))
    assert.doesNotMatch(mine[0], /×/, mine[0])
    assert.match(mine[1], /\(repeated 99 more times\) \(×99\)$/, mine[1])
  }
})

test('a single repeat reads in the singular', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  t.mock.method(console, 'error', () => {})
  const rt = host(home, { config: { dedupeWindowMs: 10_000 } })
  const error = Object.assign(new Error('busy'), { code: 'EBUSY' })
  rt.warnOnce('s1', 'skill-mask', 'anbot: skill mask for %s: %s', 's1', error)
  rt.warnOnce('s1', 'skill-mask', 'anbot: skill mask for %s: %s', 's1', error)
  await rt.stop()
  const [, summary] = (await rt.diagnostics.entries()).filter(entry => entry.text.startsWith('skill mask for s1'))
  assert.equal(summary.text, 'skill mask for s1: busy (repeated 1 more time)')
  assert.equal(summary.count, 1)
})

test('the summary line comes out when the window ends, once', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  t.mock.method(console, 'error', () => {})
  const rt = host(home, { config: { dedupeWindowMs: 30 } })
  const error = Object.assign(new Error('busy'), { code: 'EBUSY' })
  for (let at = 0; at < 3; at += 1) rt.warnOnce('s1', 'skill-mask', 'anbot: skill mask for %s: %s', 's1', error)
  const file = join(home, 'logs', 'diagnostics.jsonl')
  const count = () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).length : 0)
  const until = Date.now() + 2000
  while (count() < 2 && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(count(), 2, 'the first failure and one summary')
  const lines = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(lines[1].count, 2)
  await rt.stop()
  assert.equal(count(), 2, 'the stop adds nothing once the window has closed')
})

test('two different warnings on one Session are written as two lines', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  t.mock.method(console, 'error', () => {})
  const rt = host(home)
  const error = Object.assign(new Error('busy'), { code: 'EBUSY' })
  rt.warnOnce('s1', 'skill-mask', 'anbot: skill mask for %s failed: %s', 's1', error)
  rt.warnOnce('s1', 'model-selection', 'anbot: the model selection of %s was not read: %s', 's1', error)
  await rt.stop()
  const lines = readFileSync(join(home, 'logs', 'diagnostics.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(lines.length, 2, 'the label is part of the key')
  assert.match(lines[0].text, /skill mask/)
  assert.match(lines[1].text, /model selection/)
})

test('a cleared log stops counting the key it was counting', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  t.mock.method(console, 'error', () => {})
  const rt = host(home, { config: { dedupeWindowMs: 10_000 } })
  const error = Object.assign(new Error('busy'), { code: 'EBUSY' })
  rt.warnOnce('s1', 'skill-mask', 'anbot: skill mask for %s: %s', 's1', error)
  rt.warnOnce('s1', 'skill-mask', 'anbot: skill mask for %s: %s', 's1', error)
  await rt.diagnostics.clear()
  rt.warnOnce('s1', 'skill-mask', 'anbot: skill mask for %s: %s', 's1', error)
  await rt.stop()
  const lines = readFileSync(join(home, 'logs', 'diagnostics.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  assert.equal(lines.length, 1, 'after the clear, the next occurrence is a first one again')
  assert.equal(lines[0].count, undefined)
})

test('a no-op turn records the turn count, tool count and what the model spent', () => {
  const { rt, emit, noted } = turnsHost()
  emit('b', 'turn/start', { turn: 3 })
  emit('b', 'user/message', { content: [{ type: 'text', text: 'routine' }], source: { kind: 'schedule' } })
  emit('b', 'turn/end', { turn: 3, reason: { kind: 'completed' } })
  const entry = noted.find(item => item.code === 'internalNoOp')
  assert.ok(entry, 'the no-op is in the diagnostics')
  assert.match(entry.text, /schedule turn completed with no output/)
  assert.match(entry.detail, /turns: 3, toolCount: 0/)
  assert.deepEqual(rt.state.exchangeTurns.b, [3])
})

test('a scheduled turn that only acknowledges is hidden, not logged as a no-op', () => {
  const { rt, emit, noted } = turnsHost()
  const run = (turn, tools) => {
    emit('b', 'turn/start', { turn })
    emit('b', 'user/message', { content: [{ type: 'text', text: 'routine' }], source: { kind: 'schedule' } })
    for (let at = 0; at < tools; at += 1) emit('b', 'tool/call', { callId: `c${turn}-${at}`, name: 'read_file', arguments: '{}' })
    emit('b', 'assistant/message', { message: { content: [{ type: 'text', text: '收到' }] } })
    emit('b', 'turn/end', { turn, reason: { kind: 'completed' } })
  }
  run(4, 2)
  run(5, 0)
  // The turn wrote its text, and with tools it may still be handed on: nothing about
  // it belongs in the log, where a routine acknowledgement is not a warning to read.
  assert.deepEqual(noted.filter(item => item.code === 'internalNoOp'), [])
  assert.deepEqual(rt.state.exchangeTurns.b, [4, 5])
})

test('a corrupt Session in a failed turn is logged with its log file and bytes, never the project folder', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-corrupt-'))
  t.after(() => removeHome(home))
  const sid = 'session-b2e4c1d9-70af-4e58-8f3c-1d6a2b9e4c07'
  const dir = join(home, 'sessions', '--Users-casey-Clients-Acme--', sid)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'session.v4.jsonl.zstd'), 'x'.repeat(4096))
  const { rt, emit, noted } = turnsHost()
  rt.dshHome = home
  const error = { code: 'SESSION_QUERY_CORRUPT_SESSION', message: `stored session "${sid}" is corrupt: tool/result is outside an open turn (${dir}/session.v4.jsonl.zstd)` }
  emit(sid, 'turn/start', { turn: 1 })
  emit(sid, 'turn/end', { turn: 1, reason: { kind: 'error', error } })
  const entry = noted.find(item => item.code === 'SESSION_QUERY_CORRUPT_SESSION')
  assert.equal(entry.sessionLog, 'session.v4.jsonl.zstd')
  assert.equal(entry.sessionBytes, 4096)
  assert.equal(entry.sessionId, sid)
  assert.equal(JSON.stringify(entry).includes('Clients'), false, 'the project folder is never in the entry')
  // An ordinary failure carries no Session file.
  emit(sid, 'turn/start', { turn: 2 })
  emit(sid, 'turn/end', { turn: 2, reason: failed })
  assert.equal('sessionLog' in noted.find(item => item.code === 'SERVER'), false)
})

test('a corrupt Session whose only log is the version-zero one is logged with it', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-corrupt-'))
  t.after(() => removeHome(home))
  const sid = 'session-7c1f0a22-3b44-4d55-9e66-0f1a2b3c4d5e'
  const dir = join(home, 'sessions', '--Users-casey--', sid)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'session.jsonl'), 'x'.repeat(512))
  const { rt, emit, noted } = turnsHost()
  rt.dshHome = home
  // A migration that fails before it publishes a generation leaves the version-zero log
  // as the only one there, and that is the corrupt case.
  const error = { code: 'SESSION_QUERY_CORRUPT_SESSION', message: `stored session "${sid}" is corrupt: tool/result is outside an open turn (raw log: ${dir}/session.jsonl)` }
  emit(sid, 'turn/start', { turn: 1 })
  emit(sid, 'turn/end', { turn: 1, reason: { kind: 'error', error } })
  const entry = noted.find(item => item.code === 'SESSION_QUERY_CORRUPT_SESSION')
  assert.equal(entry.sessionLog, 'session.jsonl')
  assert.equal(entry.sessionBytes, 512)
})

test('a corrupt Session whose log is not on disk is still logged, and another corrupt-sounding failure names no file', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-corrupt-'))
  t.after(() => removeHome(home))
  const { rt, emit, noted } = turnsHost()
  rt.dshHome = home
  const gone = 'session-0badc0de-1111-4222-8333-444455556666'
  const error = { code: 'SESSION_QUERY_CORRUPT_SESSION', message: `stored session "${gone}" is corrupt (raw log: ${home}/sessions/--proj--/${gone}/session.v4.jsonl.zstd)` }
  emit(gone, 'turn/start', { turn: 1 })
  emit(gone, 'turn/end', { turn: 1, reason: { kind: 'error', error } })
  const entry = noted.find(item => item.code === 'SESSION_QUERY_CORRUPT_SESSION')
  assert.ok(entry, 'the failure is recorded even with no file to name')
  assert.equal('sessionLog' in entry, false)
  assert.equal(entry.status, undefined)
  // A failure that is not a corrupt stored Session log names no file, even where one exists.
  const other = 'session-1badc0de-2222-4333-9444-555566667777'
  const dir = join(home, 'sessions', '--proj--', other)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'session.v4.jsonl.zstd'), 'x'.repeat(10))
  emit(other, 'turn/start', { turn: 2 })
  emit(other, 'turn/end', { turn: 2, reason: { kind: 'error', error: { code: 'RESUME_CORRUPT', message: 'The journal of run r1 does not verify' } } })
  assert.equal('sessionLog' in noted.find(item => item.code === 'RESUME_CORRUPT'), false)
})

test('the metrics of an entry are only the numbers it has', () => {
  assert.equal(metricsText({ metrics: { turns: 2, tools: 0, calls: 1, outputTokens: 0 } }), ' {turns=2 tools=0 calls=1 outputTokens=0}')
  assert.equal(metricsText({ metrics: { turns: 1 } }), ' {turns=1}')
  assert.equal(metricsText({}), '')
  assert.equal(metricsText({ metrics: { turns: 1, note: 'x' } }), ' {turns=1}')
  assert.equal(metricsText({ metrics: { turns: 'two' } }), '')
})

test('the stored log of an entry is only the facts it has', () => {
  assert.equal(sessionText({ sessionLog: 'session.v4.jsonl.zstd', sessionBytes: 4096 }), ' {log=session.v4.jsonl.zstd bytes=4096}')
  assert.equal(sessionText({ sessionLog: 'session.jsonl' }), ' {log=session.jsonl}')
  assert.equal(sessionText({ sessionBytes: 0 }), ' {bytes=0}')
  assert.equal(sessionText({}), '')
  assert.equal(sessionText({ sessionLog: '', sessionBytes: 'many' }), '')
  assert.equal(sessionText(undefined), '')
})

test('the numbers an entry carries reach the log text and the report', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  t.mock.method(console, 'error', () => {})
  const rt = host(home)
  rt.noteFailure({ source: 'turn', code: 'X', text: 'short', metrics: { turns: 2, tools: 0, calls: 1, outputTokens: 0 } })
  assert.match(await rt.diagnostics.logText(), /short \{turns=2 tools=0 calls=1 outputTokens=0\}/)
  assert.match((await rt.diagnostics.report()).markdown, /short \{turns=2 tools=0 calls=1 outputTokens=0\}/)
  // Only the numbers that are there are shown.
  rt.noteFailure({ source: 'turn', code: 'X', text: 'one', metrics: { turns: 1 } })
  assert.match(await rt.diagnostics.logText(), /one \{turns=1\}/)
  await rt.stop()
})

test('the stored log an entry names reaches the log text and the report', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  t.mock.method(console, 'error', () => {})
  const rt = host(home)
  rt.noteFailure({ source: 'turn', code: 'SESSION_QUERY_CORRUPT_SESSION', text: 'stored session is corrupt', sessionLog: 'session.v4.jsonl.zstd', sessionBytes: 4096 })
  const line = 'stored session is corrupt {log=session.v4.jsonl.zstd bytes=4096}'
  const text = await rt.diagnostics.logText()
  assert.ok(text.includes(line), text)
  assert.ok((await rt.diagnostics.report()).markdown.includes(line))
  // An entry that names no stored log shows nothing of it.
  rt.noteFailure({ source: 'turn', code: 'X', text: 'plain' })
  assert.doesNotMatch(await rt.diagnostics.logText(), /plain \{/)
  await rt.stop()
})

test('the browser shows the numbers an entry carries', async () => {
  const { metricsText } = await import('../src/features/feedback/client/diagnostics.js')
  assert.equal(metricsText({ metrics: { turns: 2, tools: 0, calls: 1, outputTokens: 0 } }), ' {turns=2 tools=0 calls=1 outputTokens=0}')
  assert.equal(metricsText({ metrics: { turns: 1 } }), ' {turns=1}')
  assert.equal(metricsText({}), '')
  assert.equal(metricsText({ metrics: { turns: 1, note: 'x' } }), ' {turns=1}')
})

test('the browser shows the stored log an entry names', async () => {
  const { sessionText: clientSessionText } = await import('../src/features/feedback/client/diagnostics.js')
  assert.equal(clientSessionText({ sessionLog: 'session.v4.jsonl.zstd', sessionBytes: 4096 }), ' {log=session.v4.jsonl.zstd bytes=4096}')
  assert.equal(clientSessionText({}), '')
})

test('every new entry carries the schema version, the app version and its process', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  t.mock.method(console, 'error', () => {})
  const saved = process.env.ANBOT_APP_VERSION
  t.after(() => {
    if (saved === undefined) delete process.env.ANBOT_APP_VERSION
    else process.env.ANBOT_APP_VERSION = saved
  })
  process.env.ANBOT_APP_VERSION = '9.8.7'
  const rt = host(home)
  rt.noteFailure({ source: 'turn', text: 'Rate limited', code: 'RATE_LIMIT' })
  const [entry] = await rt.diagnostics.entries()
  assert.equal(entry.v, 1)
  assert.equal(entry.app, '9.8.7')
  assert.equal(entry.proc, 'host')
  await rt.stop()

  // A plain DSH sets no app version: the entry still has its own fields, without `app`.
  delete process.env.ANBOT_APP_VERSION
  const plain = host(home)
  plain.noteFailure({ text: 'no app version here' })
  const [last] = (await plain.diagnostics.entries()).slice(-1)
  assert.equal(last.v, 1)
  assert.equal(last.proc, 'host')
  assert.equal('app' in last, false)
  await plain.stop()

  const { noteClientError, clientErrors, clearClientErrors } = await import('../src/features/feedback/client/diagnostics.js')
  clearClientErrors()
  noteClientError('menu', new Error('HTTP 502'))
  const [browser] = clientErrors()
  assert.equal(browser.v, 1)
  assert.equal(browser.proc, 'browser')
  clearClientErrors()
})

test('a log written before the fields existed is still read', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-diag-'))
  t.after(() => removeHome(home))
  mkdirSync(join(home, 'logs'), { recursive: true })
  writeFileSync(join(home, 'logs', 'diagnostics.jsonl'), `${JSON.stringify({ time: 1, level: 'error', source: 'host', text: 'old line' })}\n`)
  const rt = host(home)
  const entries = await rt.diagnostics.entries()
  assert.deepEqual(entries.map(entry => entry.text), ['old line'])
  assert.equal(entries[0].v, undefined)
  assert.match(await rt.diagnostics.logText(), /old line/)
  await rt.stop()
})
