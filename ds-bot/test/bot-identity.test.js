import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as dshSession from '@deepseek-ai/dsh-session'
import { fakeContext } from './fake-ctx.js'
import {
  BOT_IDENTITY_EVENT, BOT_IDENTITY_KEY, BOT_IDENTITY_VERSION, anbotBotProjection, botIdentityValue, install, markBotSession,
} from '../src/features/team/host/bot-identity.js'

const nativePluginRecords = {
  skip: typeof dshSession.appendPluginRecord !== 'function' && 'Runtime predates native Session plugin records',
}

const scout = {
  id: 'scout', name: ' Scout ', role: 'Research', color: 'teal',
  avatar: { shape: 'anbot', image: 'data:image/png;base64,AAAA' },
}

function fold(events, init = anbotBotProjection.init({}, 0)) {
  let state = init
  for (const event of events) state = anbotBotProjection.apply(state, event)
  return state
}

function runtimeFor(sessions) {
  const flushed = []
  const warnings = []
  const handles = []
  return {
    flushed,
    warnings,
    handles,
    rt: {
      isMain: id => id === 'chief',
      warn: (message, ...args) => { warnings.push([message, ...args]) },
      ctx: {
        get: name => (name === 'sessions' ? { get: matched => sessions.get(matched), flush: async session => { flushed.push(session.id) } } : undefined),
      },
    },
  }
}

test('the record lives in DSH\'s plugin namespace at stateVersion 1', () => {
  assert.equal(BOT_IDENTITY_EVENT, 'plugin:anbot/bot')
  assert.match(BOT_IDENTITY_EVENT, /^plugin:[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/)
  assert.equal(anbotBotProjection.key, BOT_IDENTITY_KEY)
  assert.equal(anbotBotProjection.key, 'anbotBot')
  assert.equal(anbotBotProjection.stateVersion, BOT_IDENTITY_VERSION)
  assert.equal(anbotBotProjection.stateVersion, 1)
  assert.equal(anbotBotProjection.init({}, 0), null)
})

test('the value carries what a row and a chip need and leaves the image out', () => {
  const value = botIdentityValue(scout, false)
  assert.deepEqual(value, {
    botId: 'scout', name: 'Scout', role: 'Research', main: false, avatar: { shape: 'anbot', color: 'teal' },
  })
  assert.equal(JSON.stringify(value).includes('data:image'), false, 'the avatar image stays in the roster')
  assert.deepEqual(botIdentityValue({ id: 'chief', name: 'Chief' }, true), { botId: 'chief', name: 'Chief', role: '', main: true })
  assert.equal(botIdentityValue(undefined), null)
  assert.equal(botIdentityValue({ id: '   ' }), null)
  // Both a Main Bot flag and the roster's own answer are accepted: the caller may hold either.
  assert.deepEqual(botIdentityValue({ id: 'plain', name: 'Plain', color: 'red' }), { botId: 'plain', name: 'Plain', role: '', main: false, avatar: { color: 'red' } })
})

test('the schema accepts the value and a restored null, and refuses anything else', () => {
  const value = botIdentityValue(scout, true)
  assert.deepEqual(anbotBotProjection.stateSchema.parse(value), value)
  assert.equal(anbotBotProjection.stateSchema.parse(null), null)
  assert.equal(anbotBotProjection.wire.viewSchema.parse(value).botId, 'scout')
  assert.throws(() => anbotBotProjection.stateSchema.parse({ name: 'Scout' }), /anbotBot is not a Bot identity/)
  assert.throws(() => anbotBotProjection.stateSchema.parse('scout'), /anbotBot is not a Bot identity/)
  // A stored value carries only the fields the read uses, so a client never sees trail data.
  assert.deepEqual(anbotBotProjection.stateSchema.parse({ botId: 'scout', name: 'Scout', extra: true }), { botId: 'scout', name: 'Scout', role: '', main: false })
})

test('the fold keeps the last Bot record and ignores every other event', () => {
  const first = { type: BOT_IDENTITY_EVENT, seq: 0, time: 1, data: { botId: 'scout', name: 'Scout' } }
  const unrelated = { type: 'user/message', seq: 1, time: 2, data: { text: 'hi' } }
  const second = { type: BOT_IDENTITY_EVENT, seq: 2, time: 3, data: { botId: 'chef', name: 'Chef', main: true } }
  assert.deepEqual(fold([first, unrelated]), { botId: 'scout', name: 'Scout', role: '', main: false })
  assert.deepEqual(fold([first, unrelated, second]), { botId: 'chef', name: 'Chef', role: '', main: true })
  // A record with no Bot id cannot name anything, so it leaves the state alone.
  assert.deepEqual(fold([first, { type: BOT_IDENTITY_EVENT, seq: 3, time: 4, data: { name: 'Nobody' } }]), { botId: 'scout', name: 'Scout', role: '', main: false })
})

test('markBotSession records the Bot on a live Session and folds it once', nativePluginRecords, async () => {
  const session = dshSession.Session.create(dshSession.SessionId('scout-chat'))
  const { rt, flushed } = runtimeFor(new Map([['scout-chat', session]]))
  const written = await markBotSession(rt, 'scout-chat', scout)
  assert.deepEqual(written, { botId: 'scout', name: 'Scout', role: 'Research', main: false, avatar: { shape: 'anbot', color: 'teal' } })
  assert.deepEqual(flushed, ['scout-chat'])
  const event = session.snapshotEvents().at(-1)
  assert.equal(event.type, BOT_IDENTITY_EVENT)
  assert.equal(event.ignorable, true, 'DSH restores a Session only when it may ignore the record')
  assert.deepEqual(event.data, written)
  assert.deepEqual(fold(session.snapshotEvents()), written)
})

test('a Main Bot is recorded as one', nativePluginRecords, async () => {
  const session = dshSession.Session.create(dshSession.SessionId('chief-chat'))
  const { rt } = runtimeFor(new Map([['chief-chat', session]]))
  await markBotSession(rt, 'chief-chat', { id: 'chief', name: 'Chief' })
  assert.equal(fold(session.snapshotEvents()).main, true)
})

test('a Session the store no longer holds is left alone', async () => {
  const { rt, flushed, warnings } = runtimeFor(new Map())
  assert.equal(await markBotSession(rt, 'gone', scout), null)
  assert.deepEqual(flushed, [])
  assert.deepEqual(warnings, [])
})

test('install registers the unit once and hands the team a marker', async () => {
  const session = dshSession.Session.create(dshSession.SessionId('scout-chat'))
  const services = { sessions: { get: id => (id === 'scout-chat' ? session : undefined), flush: async () => {} } }
  const ctx = fakeContext({ services })
  const registered = []
  services.sessionProjections = {
    register(definition) {
      ctx.effect(() => { registered.push(definition); return () => {} }, 'sessionProjections.register()')
      return {
        stateOf: target => fold(target.snapshotEvents()),
        dispose: async () => {},
      }
    },
  }
  const rt = { ctx, warn() {} }
  install(rt)
  assert.equal(typeof rt.markBotSession, 'function')
  assert.equal(registered.length, 1)
  assert.equal(registered[0], anbotBotProjection)
  assert.equal(rt.botIdentityHandle.stateOf(session), null)
  await rt.markBotSession('scout-chat', scout)
  assert.equal(rt.botIdentityHandle.stateOf(session).botId, 'scout')
})

test('a runtime without projections still marks, and a refused unit does not stop it', async () => {
  const session = dshSession.Session.create(dshSession.SessionId('scout-chat'))
  const services = { sessions: { get: () => session, flush: async () => {} } }
  const ctx = fakeContext({ services })
  const rt = { ctx, warn() {} }
  install(rt)
  assert.equal(rt.botIdentityHandle, undefined)
  assert.equal((await rt.markBotSession('scout-chat', scout)).botId, 'scout')

  const warnings = []
  services.sessionProjections = { register: () => Promise.reject(new Error('key taken')) }
  install({ ctx, warn: (message, ...args) => { warnings.push([message, ...args]) } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(warnings.length, 1)
  assert.match(warnings[0][0], /Bot identity projection did not register/)
})
