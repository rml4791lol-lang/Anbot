import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import {
  builtPackages, checksums, copyName, downloadBlock, formatSize, PACKAGES, packageName, releaseRepository, REPO, undescribedPackages, withDownloads,
} from '../scripts/release-notes.mjs'

const script = fileURLToPath(new URL('../scripts/release-notes.mjs', import.meta.url))
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const names = version => PACKAGES.map(entry => packageName(version, entry))
const MB = 1024 ** 2

// The catalogue only describes which rows a release *can* have; what a release publishes is
// decided by builtPackages below. Asserting this list is not asserting that Windows ships.
test('the catalogue names the desktop packages, and copies drop the version', () => {
  assert.match(read('../electron-builder.yml'), /^artifactName: Anbot-\$\{version\}-\$\{os\}-\$\{arch\}\.\$\{ext\}$/mu)
  assert.deepEqual(names('0.2.3'), [
    'Anbot-0.2.3-win-x64.exe',
    'Anbot-0.2.3-mac-arm64.zip',
    'Anbot-0.2.3-mac-x64.zip',
    'Anbot-0.2.3-android.apk',
  ])
  assert.deepEqual(PACKAGES.map(copyName), [
    'Anbot-win-x64.exe',
    'Anbot-mac-arm64.zip',
    'Anbot-mac-x64.zip',
    'Anbot-android.apk',
  ])
})

test('sizes are whole megabytes, as GitHub shows them', () => {
  assert.equal(formatSize(222_174_558), '212 MB')
  assert.equal(formatSize(10), '1 MB')
})

test('the independent repository is the only accepted release identity', () => {
  assert.equal(REPO, 'rml4791lol-lang/Anbot')
  assert.equal(releaseRepository(REPO), REPO)
  assert.equal(releaseRepository(''), REPO)
  assert.equal(releaseRepository(undefined), REPO)
  assert.throws(() => releaseRepository('Fei2411/DS-Bot'), /rml4791lol-lang\/Anbot/u)
})

test('the table lists only the packages this release built', () => {
  // v0.0.7 builds no Windows installer: the table has three rows and no Windows link.
  const built = ['mac-arm64.zip', 'mac-x64.zip', 'android.apk']
  const sizes = Object.fromEntries(built.map((file, index) => [`Anbot-0.2.3-${file}`, (index + 1) * 100 * MB]))
  const block = downloadBlock({ version: '0.2.3', sizes })
  const rows = block.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| System'))
  assert.equal(rows.length, 3)
  assert.match(rows[0], /^\| macOS, Apple chip .*mac-arm64\.zip.*\| 100 MB \|$/u)
  assert.match(rows[1], /^\| macOS, Intel .*mac-x64\.zip.*\| 200 MB \|$/u)
  assert.match(rows[2], /^\| Android .*android\.apk.*\| 300 MB \|$/u)
  assert.doesNotMatch(block, /win-x64|Windows/u)
})

test('the table lists the desktop and phone packages', () => {
  const sizes = Object.fromEntries(names('0.2.3').map((name, index) => [name, (index + 1) * 100 * MB]))
  const block = downloadBlock({ version: '0.2.3', sizes })
  const rows = block.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| System'))
  assert.equal(rows.length, 4)
  assert.match(rows[0], /^\| \*\*Windows 10\/11 \(64-bit \/ 64 位\)\*\*<br>Double-click to install \/ 双击安装 \| \[Anbot-0\.2\.3-win-x64\.exe\]\(https:\/\/github\.com\/rml4791lol-lang\/Anbot\/releases\/download\/v0\.2\.3\/Anbot-0\.2\.3-win-x64\.exe\) \| 100 MB \|$/u)
  assert.match(rows[1], /^\| macOS, Apple chip .*mac-arm64\.zip.*\| 200 MB \|$/u)
  assert.match(rows[2], /^\| macOS, Intel .*mac-x64\.zip.*\| 300 MB \|$/u)
  assert.match(rows[3], /^\| Android .*android\.apk.*\| 400 MB \|$/u)
  assert.match(block, /^## Download \/ 下载$/mu)
  assert.match(block, /The `\.blockmap`, `latest\*\.yml` and source code archives are for updates and the repository/u)
  assert.match(block, /Android.*Anbot-0\.2\.3-android\.apk/u)
  assert.doesNotMatch(block, /DS-Bot-|Fei2411/u)
  assert.match(block, /\[SHA256SUMS\.txt\]\(https:\/\/github\.com\/rml4791lol-lang\/Anbot\/releases\/download\/v0\.2\.3\/SHA256SUMS\.txt\)/u)
  assert.doesNotMatch(block, /Mirror/u)
})

test('a mirror adds a second link to the same Anbot release asset', () => {
  const sizes = Object.fromEntries(names('0.2.3').map(name => [name, MB]))
  const block = downloadBlock({ version: '0.2.3', sizes, mirror: 'https://mirror.example/anbot/v0.2.3/' })
  assert.match(block, /\| Anbot-0\.2\.3-win-x64\.exe: \[Mirror \/ 国内镜像\]\(https:\/\/mirror\.example\/anbot\/v0\.2\.3\/Anbot-0\.2\.3-win-x64\.exe\) · \[GitHub\]\(https:\/\/github\.com\/rml4791lol-lang\/Anbot\/releases\/download\/v0\.2\.3\/Anbot-0\.2\.3-win-x64\.exe\) \|/u)
  assert.doesNotMatch(block, /someone\/DS-Bot/u)
})

test('SHA256SUMS.txt lists only the packages this release built', () => {
  const hashes = { 'Anbot-0.2.3-mac-arm64.zip': 'a'.repeat(64), 'Anbot-0.2.3-android.apk': 'b'.repeat(64) }
  const lines = checksums('0.2.3', hashes).split('\n')
  assert.equal(lines.pop(), '')
  assert.deepEqual(lines, [
    `${'a'.repeat(64)}  Anbot-0.2.3-mac-arm64.zip`,
    `${'a'.repeat(64)}  Anbot-mac-arm64.zip`,
    `${'b'.repeat(64)}  Anbot-0.2.3-android.apk`,
    `${'b'.repeat(64)}  Anbot-android.apk`,
  ])
})

test('SHA256SUMS.txt lists each desktop package under both of its names', () => {
  const hashes = Object.fromEntries(names('0.2.3').map((name, index) => [name, String(index).repeat(64)]))
  const lines = checksums('0.2.3', hashes).split('\n')
  assert.equal(lines.pop(), '')
  assert.equal(lines.length, 8)
  assert.equal(lines[0], `${'0'.repeat(64)}  Anbot-0.2.3-win-x64.exe`)
  assert.equal(lines[1], `${'0'.repeat(64)}  Anbot-win-x64.exe`)
  assert.equal(lines[6], `${'3'.repeat(64)}  Anbot-0.2.3-android.apk`)
  assert.equal(lines[7], `${'3'.repeat(64)}  Anbot-android.apk`)
})

test('the release lists the packages it built, and other files do not count', () => {
  const present = ['Anbot-0.2.3-win-x64.exe', 'Anbot-0.2.3-win-x64.exe.blockmap', 'Anbot-mac-arm64.zip', 'Anbot-0.2.2-mac-x64.zip',
    'Anbot-0.2.3-android.apk', 'latest.yml', 'ds-bot-0.2.3.tgz', 'Anbot-0.2.3-mac-arm64.zip.sig']
  assert.deepEqual(builtPackages('0.2.3', present).map(entry => packageName('0.2.3', entry)),
    ['Anbot-0.2.3-win-x64.exe', 'Anbot-0.2.3-android.apk'])
  assert.deepEqual(builtPackages('0.2.3', names('0.2.3')), PACKAGES)
  // A release that builds no package at all is not a release; v0.0.7 has no Windows installer and
  // is still one, so the other platforms alone have to count.
  assert.deepEqual(builtPackages('0.2.3', ['Anbot-0.2.3-mac-arm64.zip', 'Anbot-0.2.3-mac-x64.zip', 'Anbot-0.2.3-android.apk']),
    [PACKAGES[1], PACKAGES[2], PACKAGES[3]])
  assert.deepEqual(builtPackages('0.2.3', []), [])
})

test('a package of this release that no download row describes is reported', () => {
  assert.deepEqual(undescribedPackages('0.2.3', [
    'Anbot-0.2.3-win-x64.exe', 'Anbot-0.2.3-mac-arm64.zip', 'Anbot-0.2.2-win-x64.exe',
    'Anbot-0.2.3-win-x64.exe.blockmap', 'Anbot-0.2.3-mac-arm64.zip.sig', 'ds-bot-0.2.3.tgz', 'latest.yml',
  ]), [])
  assert.deepEqual(undescribedPackages('0.2.3', ['Anbot-0.2.3-win-arm64.exe', 'Anbot-0.2.3-linux-arm64.zip']),
    ['Anbot-0.2.3-linux-arm64.zip', 'Anbot-0.2.3-win-arm64.exe'])
})

test('the table goes on top of the notes, and a second run replaces it', () => {
  const sizes = Object.fromEntries(names('0.2.3').map(name => [name, MB]))
  const block = downloadBlock({ version: '0.2.3', sizes })
  const once = withDownloads('## What changed\r\n\r\n- Fixed it\r\n', block)
  assert.ok(once.startsWith(`${block}\n\n## What changed`))
  assert.equal(withDownloads(once, block), once)
  const bigger = downloadBlock({ version: '0.2.3', sizes: Object.fromEntries(names('0.2.3').map(name => [name, 2 * MB])) })
  const again = withDownloads(once, bigger)
  assert.ok(again.startsWith(`${bigger}\n\n## What changed`))
  assert.equal(again.split('## Download / 下载').length, 2)
  assert.equal(withDownloads('', block), `${block}\n`)
})

test('the script hashes and copies the desktop packages and prints the notes', (t) => {
  const work = mkdtempSync(join(tmpdir(), 'anbot-release-notes-'))
  t.after(() => { rmSync(work, { recursive: true, force: true }) })
  const from = join(work, 'packages')
  const to = join(work, 'attach')
  mkdirSync(from)
  for (const name of names('0.2.3')) writeFileSync(join(from, name), `package ${name}`)
  writeFileSync(join(from, 'Anbot-0.2.3-win-x64.exe.blockmap'), 'map')
  writeFileSync(join(work, 'notes.md'), '- Fixed it\n')
  const env = { ...process.env, GITHUB_REPOSITORY: REPO, MIRROR_BASE: '' }
  const run = spawnSync(process.execPath, [script, '0.2.3', from, to, join(work, 'notes.md')], { encoding: 'utf8', env })
  assert.equal(run.status, 0, run.stderr)
  assert.ok(run.stdout.startsWith('<!-- downloads -->\n## Download / 下载\n'))
  assert.ok(run.stdout.endsWith('<!-- /downloads -->\n\n- Fixed it\n'))
  assert.match(run.stdout, /\/rml4791lol-lang\/Anbot\/releases\/download\/v0\.2\.3\/Anbot-0\.2\.3-win-x64\.exe/u)
  assert.deepEqual(readdirSync(to).sort(), [...PACKAGES.map(copyName), 'SHA256SUMS.txt'].sort())
  const sums = readFileSync(join(to, 'SHA256SUMS.txt'), 'utf8')
  for (const entry of PACKAGES) {
    const name = packageName('0.2.3', entry)
    const hash = createHash('sha256').update(`package ${name}`).digest('hex')
    assert.ok(sums.includes(`${hash}  ${name}\n`) && sums.includes(`${hash}  ${copyName(entry)}\n`), name)
    assert.equal(readFileSync(join(to, copyName(entry)), 'utf8'), `package ${name}`)
  }
})

test('a release with no Windows installer writes its table from what it built', (t) => {
  const work = mkdtempSync(join(tmpdir(), 'anbot-release-notes-'))
  t.after(() => { rmSync(work, { recursive: true, force: true }) })
  const from = join(work, 'packages')
  const to = join(work, 'attach')
  mkdirSync(from)
  // v0.0.7: the two macOS zips, the phone APK and the plugin tarball. No Windows installer.
  for (const name of names('0.2.3').slice(1)) writeFileSync(join(from, name), `package ${name}`)
  writeFileSync(join(from, 'ds-bot-0.2.3.tgz'), 'plugin')
  const run = spawnSync(process.execPath, [script, '0.2.3', from, to], {
    encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: REPO, MIRROR_BASE: '' },
  })
  assert.equal(run.status, 0, run.stderr)
  const rows = run.stdout.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| System'))
  assert.equal(rows.length, 3, run.stdout)
  assert.doesNotMatch(run.stdout, /win-x64|Windows/u)
  assert.deepEqual(readdirSync(to).sort(), ['Anbot-android.apk', 'Anbot-mac-arm64.zip', 'Anbot-mac-x64.zip', 'SHA256SUMS.txt'].sort())
  const sums = readFileSync(join(to, 'SHA256SUMS.txt'), 'utf8')
  assert.equal(sums.trimEnd().split('\n').length, 6)
  assert.doesNotMatch(sums, /win-x64/u)
})

test('the script stops when it built no package, or one its table cannot describe, or the repository is wrong', (t) => {
  const work = mkdtempSync(join(tmpdir(), 'anbot-release-notes-'))
  t.after(() => { rmSync(work, { recursive: true, force: true }) })
  const run = (dir, repo = REPO) => spawnSync(process.execPath, [script, '0.2.3', dir, join(work, 'attach')], {
    encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: repo },
  })

  // Nothing to publish: a version with no package at all is still an error.
  const empty = join(work, 'empty')
  mkdirSync(empty)
  writeFileSync(join(empty, 'ds-bot-0.2.3.tgz'), 'plugin')
  const none = run(empty)
  assert.equal(none.status, 1)
  assert.match(none.stderr, /has no package of 0\.2\.3/u)

  // A package of this release that no row describes would vanish from the notes and the sums.
  const odd = join(work, 'odd')
  mkdirSync(odd)
  for (const name of names('0.2.3').slice(1)) writeFileSync(join(odd, name), name)
  writeFileSync(join(odd, 'Anbot-0.2.3-win-arm64.exe'), 'arm')
  const undescribed = run(odd)
  assert.equal(undescribed.status, 1)
  assert.match(undescribed.stderr, /Anbot-0\.2\.3-win-arm64\.exe, which no download row describes/u)

  const wrongRepo = run(odd, 'Fei2411/DS-Bot')
  assert.equal(wrongRepo.status, 1)
  assert.match(wrongRepo.stderr, /rml4791lol-lang\/Anbot/u)
})

// A package the builds produced but the release lacks must fail the run; a platform this version
// does not build must not. The check reads the produced files and the release's assets, so adding
// or dropping a platform needs no edit here.
test('the release fails on a built asset that did not reach it, not on a platform it skipped', () => {
  const workflow = YAML.parse(read('../../.github/workflows/release.yml'))
  const steps = workflow.jobs.downloads.steps
  const check = steps.find(step => step.name === 'Check the assets the builds produced are on the release')
  assert.ok(check, 'the downloads job checks the built assets against the release')
  assert.match(check.run, /ls -1 "\$RUNNER_TEMP\/packages"/u)
  assert.match(check.run, /gh release view "\$TAG" --json assets/u)
  assert.match(check.run, /comm -23/u)
  assert.match(check.run, /exit 1/u)
  // It has to run before the release is marked Latest, and it must not name one platform.
  const at = steps.indexOf(check)
  const latest = steps.findIndex(step => step.name === 'Mark the release as Latest')
  assert.ok(at < latest, 'the asset check runs before Latest')
  assert.doesNotMatch(check.run, /win-x64|Windows|mac-arm64/u)
})

test('the Anbot workflow attaches its own packages and cannot publish to upstream npm', () => {
  const text = read('../../.github/workflows/release.yml')
  const workflow = YAML.parse(text)
  assert.equal(workflow.permissions.contents, 'write')
  assert.equal(workflow.permissions['id-token'], undefined)
  assert.doesNotMatch(text, /npm\s+publish|id-token|npmjs\.com|Trusted Publishing/u)
  assert.doesNotMatch(text, /legacy-release-assets|DeepSeek-Bot|DS-Bot-/u)
  assert.match(text, /rml4791lol-lang\/Anbot/u)
  assert.match(text, /APP_REPOSITORY: rml4791lol-lang\/Anbot/u)
  assert.match(text, /name: Anbot-win-x64/u)
  assert.match(text, /name: Anbot-mac-\$\{\{ matrix\.arch \}\}/u)

})

// A releases/latest link must never reach a release whose files are still being attached,
// and no installer asset may be uploaded to the release before the builds succeed.
test('the release becomes Latest last, after every build and publish job', () => {
  const workflow = YAML.parse(read('../../.github/workflows/release.yml'))
  const runs = job => (job.steps ?? []).map(step => step.run ?? '').join('\n')
  const latest = Object.entries(workflow.jobs).filter(([, job]) => /gh release edit "\$TAG" --latest/u.test(runs(job)))
  assert.equal(latest.length, 1)
  const [name, job] = latest[0]
  const before = (jobName, seen = new Set()) => {
    for (const need of [workflow.jobs[jobName].needs ?? []].flat()) if (!seen.has(need)) before(need, seen.add(need))
    return seen
  }
  const producers = Object.keys(workflow.jobs).filter((other) => {
    if (other === name) return false
    const steps = workflow.jobs[other].steps ?? []
    return /gh release upload/u.test(runs(workflow.jobs[other]))
      || steps.some(step => typeof step.uses === 'string' && step.uses.startsWith('actions/upload-artifact@'))
  })
  assert.ok(producers.length >= 4, `expected the build and publish jobs before ${name}, found ${producers.join(', ')}`)
  for (const producer of producers) assert.ok(before(name).has(producer), `${name} must come after ${producer}`)
  // No app build job may attach assets directly to the GitHub release before every build succeeds.
  for (const [other, cfg] of Object.entries(workflow.jobs)) {
    if (other === name || other === 'publish') continue
    assert.doesNotMatch(runs(cfg), /gh release upload/u, `${other} must not upload directly to the release before the builds pass`)
  }
  assert.match(job.steps.at(-1).run, /^gh release edit "\$TAG" --latest$/u)
  assert.match(runs(job), /node scripts\/release-notes\.mjs /u)
})

test('the desktop README links only the Anbot release', () => {
  const text = read('../README.md')
  assert.match(text, /\(https:\/\/github\.com\/rml4791lol-lang\/Anbot\/releases\/latest\)/u)
  assert.doesNotMatch(text, /Fei2411\/DS-Bot\/releases|DS-Bot#v\d/u)
})

test('both READMEs link the latest release and do not hard-code release version numbers', () => {
  for (const file of ['../../README.md', '../../README.zh.md']) {
    const text = read(file)
    assert.match(text, /\(https:\/\/github\.com\/(?:rml4791lol-lang\/Anbot|Fei-Craft\/DS-Bot|Fei2411\/DS-Bot)\/releases\/latest\)/u, file)
    assert.doesNotMatch(text, /ds-bot-\d+\.\d+\.\d+\.tgz|DS-Bot#v\d/u, file)
  }
})
