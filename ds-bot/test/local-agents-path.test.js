import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findExecutable, missingExecutableMessage, probeVersion, refreshSearchDirs, startFailureMessage } from '../src/features/local-agents/host/local-agents/discover.js'

// The PATH the host starts with is the one a dock icon gave it: no shell profile was
// read, so a CLI installed by Homebrew, a version manager or npm may be invisible (#14).
function shellHome(t) {
  const root = mkdtempSync(join(tmpdir(), 'dsb-shell-'))
  t.after(() => removeHome(root))
  return root
}

function setShell(t, root, body) {
  const file = join(root, 'fake-shell')
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
  const previous = process.env.SHELL
  process.env.SHELL = file
  t.after(async () => {
    if (previous === undefined) delete process.env.SHELL
    else process.env.SHELL = previous
    await refreshSearchDirs({ force: true })
  })
}

function executableIn(dir, name) {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  writeFileSync(file, '#!/bin/sh\n')
  chmodSync(file, 0o755)
  return file
}

test('a CLI only the interactive login shell puts on PATH is found (#14)', { skip: process.platform === 'win32' }, async (t) => {
  const root = shellHome(t)
  const interactive = join(root, 'interactive-bin')
  const cli = executableIn(interactive, 'dsb-path-interactive')
  // A login shell reads the profiles; a version manager's line lives in the rc file
  // that only an interactive shell reads.
  setShell(t, root, `if [ "$1" = -i ]; then printf '%s' '${interactive}:/usr/bin'; else printf '%s' '/usr/bin'; fi`)
  await refreshSearchDirs({ force: true })
  assert.equal(findExecutable('dsb-path-interactive'), cli)
})

test('a login shell PATH is still searched when the interactive one fails (#14)', { skip: process.platform === 'win32' }, async (t) => {
  const root = shellHome(t)
  const login = join(root, 'login-bin')
  const cli = executableIn(login, 'dsb-path-login')
  setShell(t, root, `if [ "$1" = -i ]; then exit 3; fi; printf '%s' '${login}:/usr/bin'`)
  await refreshSearchDirs({ force: true })
  assert.equal(findExecutable('dsb-path-login'), cli)
})

test('a greeting before the PATH does not become a folder (#14)', { skip: process.platform === 'win32' }, async (t) => {
  const root = shellHome(t)
  const bin = join(root, 'greeted-bin')
  const cli = executableIn(bin, 'dsb-path-greeted')
  setShell(t, root, `printf 'Last login: today\\n'; printf '%s' '${bin}:/usr/bin'`)
  await refreshSearchDirs({ force: true })
  assert.equal(findExecutable('dsb-path-greeted'), cli)
})

test('a shell that fails neither blocks nor invents a folder (#14)', { skip: process.platform === 'win32' }, async (t) => {
  const root = shellHome(t)
  const bin = join(root, 'unreported-bin')
  executableIn(bin, 'dsb-path-unreported')
  setShell(t, root, 'exit 7')
  const started = Date.now()
  await refreshSearchDirs({ force: true })
  assert.ok(Date.now() - started < 5_000)
  assert.equal(findExecutable('dsb-path-unreported'), undefined)
})

// A first start of a 366 MB CLI can outlast a probe while antivirus software scans it.
test('a version probe that timed out is asked once more (#39)', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsb-version-retry-'))
  t.after(() => removeHome(root))
  const marker = join(root, 'slow-once')
  const script = join(root, 'slow-version.mjs')
  writeFileSync(script, [
    "import { existsSync, writeFileSync } from 'node:fs'",
    "import { setTimeout as sleep } from 'node:timers/promises'",
    `const marker = ${JSON.stringify(marker)}`,
    "if (!existsSync(marker)) { writeFileSync(marker, ''); await sleep(5_000) }",
    "console.log('9.9.9')",
  ].join('\n'))
  const result = await probeVersion(process.execPath, [script], undefined, { timeoutMs: 400, forceKillAfterMs: 150, retryDelayMs: 50 })
  assert.equal(result.ok, true)
  assert.equal(result.version, '9.9.9')
  assert.equal(result.timedOut, false)
})

test('a version probe that keeps timing out says so and stops after one retry (#39)', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsb-version-hang-'))
  t.after(() => removeHome(root))
  const counter = join(root, 'attempts')
  const script = join(root, 'hanging-version.mjs')
  writeFileSync(script, [
    "import { appendFileSync } from 'node:fs'",
    "import { setTimeout as sleep } from 'node:timers/promises'",
    `appendFileSync(${JSON.stringify(counter)}, 'x')`,
    "await sleep(5_000)",
  ].join('\n'))
  const result = await probeVersion(process.execPath, [script], undefined, { timeoutMs: 300, forceKillAfterMs: 100, retryDelayMs: 30 })
  assert.equal(result.ok, false)
  assert.equal(result.version, undefined)
  assert.equal(result.timedOut, true)
  assert.equal(readFileSync(counter, 'utf8').length, 2, 'one probe and one retry')
})

// P8-2: a failed card that names the path and the cause, so nobody reinstalls a CLI
// that is already there.
test('a CLI that was found but could not start names its path and the cause (#39)', () => {
  const timeout = startFailureMessage('Claude Code', '/opt/homebrew/bin/claude', new Error('initialize timed out'), { timeoutMs: 30_000 })
  assert.match(timeout, /^Claude Code is installed at \/opt\/homebrew\/bin\/claude but it did not answer within 30s\./)
  assert.match(timeout, /antivirus/)
  assert.doesNotMatch(timeout, /not installed/)

  const blocked = startFailureMessage('Codex CLI', 'C:\\Users\\me\\AppData\\Roaming\\npm\\codex.cmd', Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }))
  assert.match(blocked, /^Codex CLI is installed at .* but Anbot may not start it \(EACCES\)/)

  const missing = startFailureMessage('Gemini CLI', '/usr/local/bin/gemini', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
  assert.match(missing, /its program or interpreter is missing \(ENOENT\)/)

  const refused = startFailureMessage('Kilo CLI', '/x/kilo', Object.assign(new Error('initialization refused'), { code: -32603 }))
  assert.equal(refused, 'Kilo CLI is installed at /x/kilo but it could not start: initialization refused.')

  const absent = missingExecutableMessage('Kilo CLI', { command: 'kilo' }, { platform: 'darwin', env: { PATH: '/usr/bin' }, dirs: ['/usr/bin'] })
  assert.match(absent, /is not installed/)
})
