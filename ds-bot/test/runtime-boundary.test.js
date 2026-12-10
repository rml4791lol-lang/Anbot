// The runtime is a boundary, not a bag: identity fields cannot be repointed by a module, each
// runtime instance owns its own published members, and a group launch that fails while it only
// waits for the room fails its Run instead of escaping as a process-level rejection.
import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntimeNamespace } from '../src/host/runtime.js'
import { createRunCoordinator } from '../src/features/api/host/api/runs.js'

test('a runtime cannot be repointed at another folder to write the team in', () => {
  const runtime = createRuntimeNamespace({ home: '/tmp/one', statePath: '/tmp/one/state.json', ctx: { id: 'ctx' } })
  const { namespace: rt } = runtime
  assert.equal(rt.home, '/tmp/one')
  assert.throws(() => { rt.home = '/tmp/elsewhere' }, TypeError)
  assert.throws(() => { rt.statePath = '/tmp/two/state.json' }, TypeError)
  assert.equal(rt.home, '/tmp/one')
  // Everything else on the runtime stays publishable, because that is how a module hands the
  // others what it built.
  rt.someView = () => 'view'
  assert.equal(rt.someView(), 'view')
})

test('two runtimes in one process share no published member', () => {
  const one = createRuntimeNamespace({ home: '/tmp/one', teamTools: [] })
  const two = createRuntimeNamespace({ home: '/tmp/two', teamTools: [] })
  one.installAll([{ name: 'one-module', install(rt) { rt.save = async () => 'one'; rt.teamTools.push('t') } }])
  assert.equal(typeof one.namespace.save, 'function')
  assert.equal(two.namespace.save, undefined, 'a member must stay on the runtime that published it')
  assert.deepEqual(two.namespace.teamTools, [], 'identity it holds (an array) must not be shared')
  assert.equal(one.installedModules().length, 1)
  assert.equal(two.installedModules().length, 0)
})

test('modules install in the order given, so a wrapper can follow what it wraps', () => {
  const runtime = createRuntimeNamespace({ home: '/tmp/order' })
  const seen = []
  runtime.installAll([
    { install(rt) { rt.value = 1; seen.push('first') } },
    { install(rt) { rt.value = rt.value + 1; seen.push('second') } },
  ])
  assert.deepEqual(seen, ['first', 'second'])
  assert.equal(runtime.namespace.value, 2)
})

function groupHarness(t) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-runtime-boundary-'))
  t.after(() => removeHome(home))
  const warnings = []
  let roomActiveCalls = 0
  const rt = {
    home,
    ctx: {},
    state: {},
    readOnly: () => undefined,
    botOf: id => ({ id, name: id }),
    sessionOfRoom: room => room.sessionId ?? room.id,
    groupOwners: new Map(),
    live: new Map(),
    // The first check only defers (the room looks busy); the retry from the timer is the one
    // that throws, which is the path that used to escape as an unhandled rejection.
    roomActive: () => {
      roomActiveCalls += 1
      if (roomActiveCalls === 1) return true
      throw new Error('the room record vanished')
    },
    sendUser: async () => {},
    warn: (...args) => warnings.push(args),
    save: async () => {},
  }
  const auth = { acquireRunSlot: () => ({ ok: true, release() {} }) }
  return { coordinator: createRunCoordinator(rt, auth), warnings, home }
}

const waitFor = async (check, ms = 3000) => {
  const deadline = Date.now() + ms
  for (;;) {
    const found = check()
    if (found !== undefined) return found
    if (Date.now() >= deadline) return undefined
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

test('a launch that throws while it waits for the room fails its Run instead of rejecting', async t => {
  const rejections = []
  const onRejection = reason => rejections.push(reason)
  process.on('unhandledRejection', onRejection)
  t.after(() => process.off('unhandledRejection', onRejection))

  const { coordinator, warnings } = groupHarness(t)
  const principal = { keyId: 'k', name: 'Token', canAccessBot: () => true, canAccessRoom: () => true }
  const room = { id: 'r1', name: 'Team', members: ['b1', 'b2'], seq: 1 }
  const { run } = await coordinator.startGroupRun({ principal, room, text: 'hello' })

  const failed = await waitFor(() => {
    const current = coordinator.listRunsForPrincipal(principal).find(item => item.runId === run.runId)
    return current?.status === 'failed' ? current : undefined
  })
  assert.ok(failed, 'the run must end failed, not stay queued')
  assert.equal(failed.error?.code, 'api/send-failed')
  // The run is readable through the API, so the internal text stays in the log.
  assert.equal(failed.error?.message, 'The run could not be started')
  assert.equal(JSON.stringify(failed).includes('room record vanished'), false)
  assert.ok(warnings.some(args => String(args[0]).includes('could not be dispatched')))
  // Let the microtask/GC turn that would report a stray rejection happen before checking.
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.deepEqual(rejections, [], 'no launch failure may surface as a process-level rejection')
  assert.equal(warnings.some(args => String(args[0]).includes('after it settled')), false)
})
