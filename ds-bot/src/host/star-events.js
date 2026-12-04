// The event log of one session, for the star map. Read-only: the client renders the session
// from its own log, and the live window it already subscribes to only covers the tail.
// One read carries at most STAR_EVENTS_PAGE raw events; the next cursor asks for the rest.
export const STAR_EVENTS_PAGE = 2000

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
  const query = ctx.get?.('sessionQuery')
  let header = null
  let events
  if (typeof query?.readSession === 'function') {
    const snapshot = await query.readSession(sessionId)
    header = snapshot.session ?? null
    events = [...(snapshot.events ?? [])]
  } else {
    const session = ctx.get?.('sessions')?.get?.(sessionId)
    if (typeof session?.snapshotEvents !== 'function') throw notFound()
    events = session.snapshotEvents() ?? []
  }
  const start = Number.isInteger(cursor) && cursor > 0 ? cursor : 0
  const page = events.slice(start, start + STAR_EVENTS_PAGE)
  const next = start + page.length
  const hasMore = next < events.length
  return { session: header, events: page, hasMore, cursor: hasMore ? next : null }
}
