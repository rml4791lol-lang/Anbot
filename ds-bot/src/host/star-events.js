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

const notFound = () => Object.assign(new Error('This session is not available'), { code: 'bot/not-found' })

// The same ownership the neighbouring read routes use: a Bot's own session (also an earlier
// part), a group's session, or a DSH Agent Session the team has adopted.
function ownsSession(rt, sessionId) {
  const botId = rt.selfOf?.(sessionId)
  const bot = botId === undefined ? undefined : rt.botOf?.(botId)
  const room = rt.roomOf?.(sessionId) ?? rt.roomOf?.(rt.pastOwners?.get(sessionId)?.roomId)
  const agent = rt.agentOf?.(sessionId)
  return bot !== undefined || room !== undefined || agent !== undefined
}

export async function readSessionEvents(rt, sessionId, cursor = 0) {
  if (typeof sessionId !== 'string' || sessionId === '' || !ownsSession(rt, sessionId)) throw notFound()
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
      if (typeof session?.snapshotEvents !== 'function') throw notFound()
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
