// Which Bot a Session belongs to, carried in the Session's own log.
//
// A native Session row knows only a session id; the team roster knows which Bot
// it is, but it is one file behind one host and a row may be drawn before the
// roster arrives. Recording the Bot on its Session lets a client surface name
// the row from what it already holds, and keeps naming it after the Bot leaves
// the roster.
//
// The record lives in DSH's plugin namespace on purpose: DSH refuses to restore
// a Session that holds an event type it does not know, unless the event is
// marked ignorable — which only plugin records are.
import * as dshSession from '@deepseek-ai/dsh-session'

export const BOT_IDENTITY_EVENT = 'plugin:anbot/bot'
export const BOT_IDENTITY_KEY = 'anbotBot'
export const BOT_IDENTITY_VERSION = 1

const text = value => (typeof value === 'string' ? value.trim() : '')
const object = value => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined)

// What a row and a chip need. The custom avatar image stays out: it is a data
// URL of up to 120 KB, every Session of the Bot would carry a copy, and the
// roster already holds the image for the faces that draw it.
export function botIdentityValue(bot, main = false) {
  const botId = text(bot?.id)
  if (botId === '') return null
  const avatar = object(bot.avatar)
  const shape = text(avatar?.shape)
  const color = text(bot.color)
  return {
    botId,
    name: text(bot.name) || botId,
    role: text(bot.role),
    main: main === true,
    ...(shape === '' && color === ''
      ? {}
      : { avatar: { ...(shape === '' ? {} : { shape }), ...(color === '' ? {} : { color }) } }),
  }
}

const normalize = value => {
  const botId = text(object(value)?.botId)
  if (botId === '') return null
  const entry = object(value)
  const avatar = object(entry.avatar)
  const shape = text(avatar?.shape)
  const color = text(avatar?.color)
  return {
    botId,
    name: text(entry.name) || botId,
    role: text(entry.role),
    main: entry.main === true,
    ...(shape === '' && color === ''
      ? {}
      : { avatar: { ...(shape === '' ? {} : { shape }), ...(color === '' ? {} : { color }) } }),
  }
}

// The fold validates what a restored checkpoint hands it, and the wire schema
// hands the client the same plain value.
export const botIdentitySchema = {
  parse(value) {
    if (value === null) return null
    const identity = normalize(value)
    if (identity === null) throw new Error('anbotBot is not a Bot identity')
    return identity
  },
}

export const anbotBotProjection = {
  key: BOT_IDENTITY_KEY,
  stateVersion: BOT_IDENTITY_VERSION,
  stateSchema: botIdentitySchema,
  init() {
    return null
  },
  apply(state, event) {
    if (event?.type !== BOT_IDENTITY_EVENT) return state
    return normalize(event.data) ?? state
  },
  // A Session summary carries this unit, so a list row names its Bot without
  // opening the Session. The value is already plain data.
  wire: { viewSchema: botIdentitySchema, view: state => state },
}

/**
 * Record the Bot on a Session and fold the unit once, so the value is there for
 * the rest of this turn rather than at the client's next read.
 * @param {object} rt - the plugin runtime.
 * @param {string} sessionId - the Session that belongs to the Bot.
 * @param {object} bot - the roster record of the Bot.
 * @returns {Promise<object|null>} the identity written, or null when it could not be.
 */
export async function markBotSession(rt, sessionId, bot) {
  const value = botIdentityValue(bot, rt.isMain?.(bot?.id) === true)
  if (value === null) return null
  const sessions = rt.ctx?.get?.('sessions') ?? rt.ctx?.sessions
  const session = sessions?.get?.(sessionId)
  if (session === undefined || session === null) return null
  if (typeof dshSession.appendPluginRecord !== 'function') return null
  try {
    dshSession.appendPluginRecord(session, BOT_IDENTITY_EVENT, value)
  } catch (error) {
    rt.warn?.('anbot: could not record the Bot on Session "%s": %s', sessionId, error?.message ?? error)
    return null
  }
  try {
    await sessions?.flush?.(session)
  } catch (error) {
    rt.warn?.('anbot: flushing the Bot record on Session "%s" failed: %s', sessionId, error?.message ?? error)
  }
  try {
    rt.botIdentityHandle?.stateOf?.(session)
  } catch (error) {
    rt.warn?.('anbot: folding the Bot record on Session "%s" failed: %s', sessionId, error?.message ?? error)
  }
  return value
}

export function install(rt) {
  rt.markBotSession = (sessionId, bot) => markBotSession(rt, sessionId, bot)
  const register = projections => {
    if (typeof projections?.register !== 'function') return
    // The real registry registers through the fiber and answers a promise; a
    // refused unit must not stop the team from creating Sessions.
    let handle
    try {
      handle = projections.register(anbotBotProjection)
    } catch (error) {
      rt.warn?.('anbot: the Bot identity projection did not register: %s', error?.message ?? error)
      return
    }
    if (typeof handle?.then !== 'function') { rt.botIdentityHandle = handle; return }
    handle.then(
      resolved => { rt.botIdentityHandle = resolved },
      error => rt.warn?.('anbot: the Bot identity projection did not register: %s', error?.message ?? error),
    )
  }
  if (typeof rt.ctx?.inject === 'function') {
    rt.ctx.inject(['sessionProjections'], projectionCtx => register(projectionCtx.sessionProjections))
    return
  }
  register(rt.ctx?.get?.('sessionProjections'))
}
