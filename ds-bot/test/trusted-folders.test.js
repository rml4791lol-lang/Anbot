// Work is handed out only into folders the user trusts (ADR-018). The record is
// `projects.json` in the data folder, not a file inside a project, so a cloned folder
// cannot trust itself. Trust comes from the user: approving a folder a Bot asked to work
// in, or setting a Bot's or a group's folder in the settings. A team from before this
// version has its folders entered once.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { PROJECTS_FILE, folderIsTrusted, install, normalizeFolder, readProjects, readProjectsState, trustedFoldersOf } from '../src/host/trusted-folders.js'
import { startTicketHost, team } from './ticket-host.mjs'

// A folder outside every data root, made for the test and removed after it.
function folder(t, name) {
  const path = join(tmpdir(), `ds-bot-trust-${name}-${process.pid}-${Math.random().toString(36).slice(2)}`)
  mkdirSync(path, { recursive: true })
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
const recordIn = (home) => JSON.parse(readFileSync(join(home, PROJECTS_FILE), 'utf8'))
const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const GOAL = 'Draft the release note'
const refusedIn = (path, bot = 'Writer') => new RegExp(`Not sent: ${bot} would work in ${escapeRe(path)}, which the user has not trusted`)
// A record from a team whose folders were all entered before: nothing new is trusted by it.
const settledRecord = { version: 1, migratedAt: 1, projects: [] }
const approvalFor = () => ({ name: 'working_directory', agent: { id: 'writer', session: { id: 'writer' } }, callId: 'c1' })
const who = { en: 'Writer', zh: 'Writer' }

test('the record reads a saved file, and a missing or damaged one as empty', (t) => {
  const home = folder(t, 'read')
  assert.deepEqual(readProjects(join(home, 'nope')), { version: 1, projects: [] })
  writeFileSync(join(home, PROJECTS_FILE), '{not json')
  assert.deepEqual(readProjects(home), { version: 1, projects: [] })
  writeFileSync(join(home, PROJECTS_FILE), JSON.stringify({
    version: 1, migratedAt: 7,
    projects: [
      { id: 'p1', name: 'one', folders: [{ path: '/nowhere/one', trust: 'trusted', at: 1, by: 'user' }, { path: '/nowhere/off', trust: 'untrusted', at: 2, by: 'user' }, { path: 5 }] },
      { id: 'p2', folders: 'not a list' },
      { folders: [] },
    ],
  }))
  const record = readProjects(home)
  assert.deepEqual([record.version, record.migratedAt], [1, 7])
  assert.deepEqual(record.projects.map(project => project.id), ['p1'])
  assert.deepEqual(trustedFoldersOf(record), [normalizeFolder(resolve('/nowhere/one'))])
})

test('a folder the user approved is trusted and written to projects.json', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const path = folder(t, 'approved')
  assert.equal(host.rt.isTrustedFolder(path), false)
  await host.rt.approveFolder(approvalFor(), { path, botId: 'writer', who })
  assert.equal(host.rt.isTrustedFolder(path), true)
  const record = recordIn(host.home)
  // The record keeps one normalized spelling of the folder.
  const real = realpathSync.native(path)
  const key = normalizeFolder(real)
  const [project] = record.projects.filter(entry => entry.folders.some(item => item.path === key))
  assert.equal(typeof project.id, 'string')
  assert.equal(project.name, basename(key))
  assert.deepEqual(project.folders, [{ path: key, trust: 'trusted', at: project.folders[0].at, by: 'user' }])
  assert.equal(typeof project.folders[0].at, 'number')
  // A second approval of the same folder adds no second record.
  await host.rt.approveFolder(approvalFor(), { path, botId: 'writer', who })
  assert.equal(recordIn(host.home).projects.length, 1)
})

test('a folder nobody approved is not trusted, and a link to a trusted one is the same folder', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const path = folder(t, 'linked')
  await host.rt.approveFolder(approvalFor(), { path, botId: 'writer', who })
  const link = `${path}-link`
  symlinkSync(path, link)
  t.after(() => rmSync(link, { recursive: true, force: true }))
  assert.equal(host.rt.isTrustedFolder(link), true)
  // What lies inside a trusted folder is trusted with it; a sibling is not.
  assert.equal(host.rt.isTrustedFolder(join(path, 'docs')), true)
  assert.equal(host.rt.isTrustedFolder(`${path}-sibling`), false)
  assert.equal(host.rt.isTrustedFolder('relative/path'), false)
  assert.equal(host.rt.isTrustedFolder(undefined), false)
})

// The Windows rules are checked here, on every platform: the same folder written with
// either separator, either case, a trailing separator or the \\?\ prefix is one folder;
// another folder is not.
test('a Windows folder is one folder however it is written', () => {
  const win = text => normalizeFolder(text, { platform: 'win32' })
  const folder = win('C:\\Users\\someone\\project')
  assert.equal(folder, 'c:\\users\\someone\\project')
  assert.equal(win('c:\\users\\someone\\project\\'), folder)
  assert.equal(win(folder.replace(/\\/g, '/')), folder)
  assert.equal(win('\\\\?\\C:\\Users\\someone\\project'), folder)
  assert.equal(win('\\\\?\\UNC\\server\\share\\project'), win('\\\\server\\share\\project'))
  assert.notEqual(folder, win('C:\\Users\\someone\\project2'))
  assert.notEqual(folder, win('C:\\Users\\someone\\projects'))
  assert.notEqual(folder, win('D:\\Users\\someone\\project'))
  assert.equal(win('c:project'), undefined)
  assert.equal(win('project'), undefined)
  assert.equal(win(''), undefined)
  assert.equal(win(undefined), undefined)
})

test('a Windows trusted folder trusts the same folder written another way, and no other', () => {
  const folder = 'C:\\Users\\someone\\project'
  const trusted = [normalizeFolder(folder, { platform: 'win32' })]
  const winTrusted = path => folderIsTrusted(path, { trusted, platform: 'win32' })
  assert.equal(winTrusted('c:\\users\\someone\\project\\'), true)
  assert.equal(winTrusted(folder.replace(/\\/g, '/')), true)
  assert.equal(winTrusted(`${folder.replace(/\\/g, '/')}/docs`), true)
  assert.equal(winTrusted('\\\\?\\C:\\Users\\someone\\project'), true)
  assert.equal(winTrusted('C:\\Users\\someone\\project2'), false)
  assert.equal(winTrusted('C:\\Users\\someone\\projects'), false)
  assert.equal(winTrusted('D:\\Users\\someone\\project'), false)
  assert.equal(winTrusted('relative\\path'), false)
})

test('a POSIX folder keeps its case and its separators', () => {
  const posixFolder = text => normalizeFolder(text, { platform: 'posix' })
  assert.equal(posixFolder('/srv/app/'), '/srv/app')
  assert.equal(posixFolder('/srv//app/'), '/srv/app')
  assert.notEqual(posixFolder('/srv/App'), posixFolder('/srv/app'))
  assert.notEqual(posixFolder('/srv/app'), posixFolder('/srv/app2'))
})

test('a trailing space is part of a folder name on either platform', () => {
  assert.notEqual(normalizeFolder('/srv/notes ', { platform: 'posix' }), normalizeFolder('/srv/notes', { platform: 'posix' }))
  assert.notEqual(normalizeFolder('C:\\Users\\someone\\notes ', { platform: 'win32' }), normalizeFolder('C:\\Users\\someone\\notes', { platform: 'win32' }))
})

test('the team workspace, and a folder inside it, are trusted without a project entry', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workspace = folder(t, 'workspace')
  mkdirSync(join(workspace, 'project'), { recursive: true })
  host.rt.state.workspaceId = 'w1'
  host.ctx.workspaceRegistry.get = () => ({ id: 'w1', path: workspace })
  assert.equal(host.rt.isTrustedFolder(workspace), true)
  assert.equal(host.rt.isTrustedFolder(join(workspace, 'project')), true)
  // The one-time marker is on disk, but the workspace needs no folder entry.
  const record = recordIn(host.home)
  assert.equal(typeof record.migratedAt, 'number')
  assert.deepEqual(record.projects, [])
})

test('work is not handed to a Bot whose working folder the user has not trusted', async (t) => {
  const path = folder(t, 'untrusted')
  const state = team()
  state.bots.writer.workDir = path
  const host = await startTicketHost(t, { state, files: { [PROJECTS_FILE]: settledRecord } })
  const answer = await host.tool('delegate_work', { to: 'Writer', goal: GOAL }, 'lead')
  assert.match(answer, refusedIn(path))
  assert.match(answer, /Ask the user to approve that folder/)
  assert.equal(host.agentOf('writer').calls.length, 0)
  assert.equal(Object.values(host.rt.state.works).length, 0)
  // A Bot with no folder of its own works in the team workspace, and is delegated to as before.
  assert.match(await host.tool('delegate_work', { to: 'Coder', goal: GOAL }, 'lead'), /Delegated/)
})

test('an extra folder the user has not trusted stops the work too', async (t) => {
  const path = folder(t, 'extra')
  const state = team()
  state.bots.coder.extraDirs = [path]
  const host = await startTicketHost(t, { state, files: { [PROJECTS_FILE]: settledRecord } })
  assert.match(await host.tool('delegate_work', { to: 'Coder', goal: GOAL }, 'lead'), refusedIn(path, 'Coder'))
  assert.equal(host.agentOf('coder').calls.length, 0)
})

test('once the user approves that folder, the same work is handed over', async (t) => {
  const path = folder(t, 'late-trust')
  const state = team()
  state.bots.writer.workDir = path
  const host = await startTicketHost(t, { state, files: { [PROJECTS_FILE]: settledRecord } })
  assert.match(await host.tool('delegate_work', { to: 'Writer', goal: GOAL }, 'lead'), refusedIn(path))
  await host.rt.approveFolder(approvalFor(), { path, botId: 'writer', who })
  assert.match(await host.tool('delegate_work', { to: 'Writer', goal: GOAL }, 'lead'), /Delegated/)
})

test('a team from before trust was recorded has its folders entered once, and only once', async (t) => {
  const workDir = folder(t, 'migrated-work')
  const extra = folder(t, 'migrated-extra')
  const state = team()
  state.bots.writer.workDir = workDir
  state.bots.coder.extraDirs = [extra]
  const host = await startTicketHost(t, { state })
  assert.match(await host.tool('delegate_work', { to: 'Writer', goal: GOAL }, 'lead'), /Delegated/)
  assert.match(await host.tool('delegate_work', { to: 'Coder', goal: GOAL }, 'lead'), /Delegated/)
  const record = recordIn(host.home)
  assert.equal(typeof record.migratedAt, 'number')
  assert.deepEqual(record.projects.flatMap(project => project.folders).map(entry => [entry.path, entry.by]).sort(),
    [[realpathSync(extra), 'migration'], [realpathSync(workDir), 'migration']].sort())
  // The migration ran once: a folder that reaches the roster afterwards without the
  // user is not trusted by it.
  const later = folder(t, 'later')
  host.rt.state.bots.writer.extraDirs = [later]
  assert.match(await host.tool('delegate_work', { to: 'Writer', goal: GOAL }, 'lead'), refusedIn(later))
})

test('the user setting a Bot’s working folder in the settings trusts it', async (t) => {
  const path = folder(t, 'settings')
  const host = await startTicketHost(t, { state: team(), files: { [PROJECTS_FILE]: settledRecord } })
  const answer = await host.call('update-bot', { id: 'writer', workDir: path })
  assert.equal(answer.ok, true, JSON.stringify(answer))
  assert.equal(host.rt.isTrustedFolder(path), true)
  assert.equal(recordIn(host.home).projects[0].folders[0].by, 'user')
  assert.match(await host.tool('delegate_work', { to: 'Writer', goal: GOAL }, 'lead'), /Delegated/)
})

test('the user setting a group’s folder trusts it for the members there', async (t) => {
  const path = folder(t, 'room')
  const host = await startTicketHost(t, { state: team(), files: { [PROJECTS_FILE]: settledRecord } })
  const answer = await host.call('update-room', { id: 'r1', workDir: path })
  assert.equal(answer.ok, true, JSON.stringify(answer))
  assert.equal(host.rt.state.rooms.r1.workDir, realpathSync.native(path))
  assert.deepEqual(host.rt.untrustedFoldersOf({ botId: 'writer', roomId: 'r1' }), [])
  assert.deepEqual(host.rt.untrustedFoldersOf({ botId: 'writer' }), [])
})

test('the gate reads what a Bot or a group declares, and names only what is not trusted', async (t) => {
  const own = folder(t, 'own')
  const memberDir = folder(t, 'memberdir')
  const state = team()
  state.bots.writer.workDir = own
  state.rooms.r1.memberDirs = { coder: memberDir }
  state.bots.coder.extraDirs = [own]
  const host = await startTicketHost(t, { state })
  // The folders were on the roster at the upgrade: the migration entered them.
  assert.deepEqual(host.rt.untrustedFoldersOf({ botId: 'writer' }), [])
  assert.deepEqual(host.rt.untrustedFoldersOf({ botId: 'coder', roomId: 'r1' }), [])
  // A group's folder outranks a member's own pick there.
  assert.deepEqual(host.rt.untrustedFoldersOf({ botId: 'writer', roomId: 'r1' }), [])
  // One added after the upgrade is named, and only that one.
  const later = folder(t, 'later-declared')
  host.rt.state.bots.coder.extraDirs = [...host.rt.state.bots.coder.extraDirs, later]
  assert.deepEqual(host.rt.untrustedFoldersOf({ botId: 'coder' }), [later])
})

test('a host that only reads the team writes no trust record', async (t) => {
  const path = folder(t, 'readonly')
  const state = team()
  state.bots.writer.workDir = path
  const host = await startTicketHost(t, { state })
  host.rt.readOnly = () => 'Another host holds the team.'
  host.rt.isTrustedFolder(path)
  assert.equal(existsSync(join(host.home, PROJECTS_FILE)), false)
})

// A runtime with just the facts the trust record reads, so a test can restart it over
// the same home without a DSH host.
function trustRuntime({ home, bots = {}, rooms = {}, loaded = true }) {
  const warnings = []
  const rt = {
    home,
    state: { bots, rooms },
    hasLoaded: () => loaded,
    readOnly: () => undefined,
    warn: (...args) => warnings.push(args),
  }
  install(rt)
  return { rt, warnings }
}

test('the migration marker is written even when the roster names no folder', (t) => {
  const home = folder(t, 'marker')
  const first = trustRuntime({ home })
  first.rt.isTrustedFolder(join(home, 'team'))
  // The old team had no folders at the first read, and that fact is on disk.
  const record = recordIn(home)
  assert.equal(typeof record.migratedAt, 'number')
  assert.deepEqual(record.projects, [])
  // A restart that finds a folder on the roster does not trust it by migration.
  const later = folder(t, 'later')
  const second = trustRuntime({ home, bots: { writer: { id: 'writer', workDir: later } } })
  assert.equal(second.rt.isTrustedFolder(later), false)
  assert.deepEqual(trustedFoldersOf(recordIn(home)), [])
})

test('a damaged record is not a fresh one: no folder is trusted by migration', (t) => {
  const home = folder(t, 'damaged')
  writeFileSync(join(home, PROJECTS_FILE), '{not json')
  const path = folder(t, 'damaged-folder')
  const run = trustRuntime({ home, bots: { writer: { id: 'writer', workDir: path } } })
  assert.equal(run.rt.isTrustedFolder(path), false)
  assert.equal(run.rt.isTrustedFolder(join(home, 'team')), false)
  assert.equal(run.warnings.length, 1)
  assert.match(String(run.warnings[0][0]), /trusted folders record is damaged/)
  // The damaged file is left for the user to recover, not overwritten as migrated.
  assert.equal(readFileSync(join(home, PROJECTS_FILE), 'utf8'), '{not json')
  const state = readProjectsState(home)
  assert.deepEqual([state.missing, state.damaged], [false, true])
  assert.deepEqual(readProjectsState(join(home, 'absent')).record, { version: 1, projects: [] })
  assert.deepEqual([readProjectsState(join(home, 'absent')).missing, readProjectsState(join(home, 'absent')).damaged], [true, false])
})
