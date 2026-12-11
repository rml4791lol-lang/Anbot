// The event log of one session, for the star map. Read-only: the client renders the session
// from its own log, and the live window it already subscribes to only covers the tail.
// One read carries at most STAR_EVENTS_PAGE raw events; the next cursor asks for the rest.
export const STAR_EVENTS_PAGE = 2000
// One read page by page uses one snapshot: the first request reads it, later cursors reuse it,
// and the last page drops it. A new read (cursor 0) always reads fresh.
const SNAPSHOT_TTL_MS = 30_000
const snapshots = new WeakMap()
const cacheOf = rt => {
  let map = snapshots.get(rt)
  if (map === undefined) { map = new Map(); snapshots.set(rt, map) }
  return map
}

export const sessionNotFound = () => Object.assign(new Error('This session is not available'), { code: 'bot/not-found' })

// The group a session belongs to: the group's own session and its earlier parts, the session
// a member speaks from inside the group, or a background task a member runs for it, still
// running or settled.
function roomOfSession(rt, sessionId) {
  const room = rt.roomOf?.(sessionId)
  if (room !== undefined) return room
  const roomId = rt.pastOwners?.get(sessionId)?.roomId ?? rt.groupOwners?.get(sessionId)?.roomId ?? rt.taskOwners?.get(sessionId)?.roomId
  if (roomId === undefined) return undefined
  return rt.roomOf?.(roomId) ?? rt.findRooms?.(roomId)?.find(entry => entry.id === roomId)
}

// The team knows a session: a Bot's own session (also an earlier part), a group's session,
// or a DSH Agent Session the team has adopted.
function ownsSession(rt, sessionId) {
  const botId = rt.selfOf?.(sessionId)
  const bot = botId === undefined ? undefined : rt.botOf?.(botId)
  const room = roomOfSession(rt, sessionId)
  const agent = rt.agentOf?.(sessionId)
  return bot !== undefined || room !== undefined || agent !== undefined
}

// What one Bot may read of the team's sessions, the scope the neighbouring read routes use:
// its own conversation (its chat, the session it speaks from in a group, a background task,
// current or an earlier part), a group's sessions when it is in that group (any group for a
// Main Bot), or a DSH Agent Session the team adopted. Another Bot's own chat is closed to it,
// the same way read_own_chat closes it.
export function mayReadSession(rt, sessionId, botId) {
  if (typeof sessionId !== 'string' || sessionId === '' || botId === undefined) return false
  if (rt.selfOf?.(sessionId) === botId) return true
  const room = roomOfSession(rt, sessionId)
  if (room !== undefined) return rt.isMain?.(botId) === true || room.members?.includes(botId) === true
  return rt.agentOf?.(sessionId) !== undefined
}

export async function readSessionEvents(rt, sessionId, cursor = 0) {
  if (typeof sessionId !== 'string' || sessionId === '' || !ownsSession(rt, sessionId)) throw sessionNotFound()
  const ctx = rt.ctx
  const cache = cacheOf(rt)
  const cached = Number.isInteger(cursor) && cursor > 0 ? cache.get(sessionId) : undefined
  let header = null
  let events
  if (cached !== undefined && Date.now() - cached.at < SNAPSHOT_TTL_MS) {
    header = cached.header
    events = cached.events
  } else {
    const query = ctx.get?.('sessionQuery')
    if (typeof query?.readSession === 'function') {
      const snapshot = await query.readSession(sessionId)
      header = snapshot.session ?? null
      events = [...(snapshot.events ?? [])]
    } else {
      const session = ctx.get?.('sessions')?.get?.(sessionId)
      if (typeof session?.snapshotEvents !== 'function') throw sessionNotFound()
      events = session.snapshotEvents() ?? []
    }
    cache.set(sessionId, { header, events, at: Date.now() })
    if (cache.size > 2) cache.delete(cache.keys().next().value)
  }
  const start = Number.isInteger(cursor) && cursor > 0 ? cursor : 0
  const page = events.slice(start, start + STAR_EVENTS_PAGE)
  const next = start + page.length
  const hasMore = next < events.length
  if (!hasMore) cache.delete(sessionId)
  return { session: header, events: page, hasMore, cursor: hasMore ? next : null }
}
