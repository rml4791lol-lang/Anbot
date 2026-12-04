// The full event log of one session, for the star map. Read-only: the client renders the session
// from its own log, and the live window it already subscribes to only covers the tail.
export async function readSessionEvents(ctx, sessionId) {
  const query = ctx.get?.('sessionQuery')
  if (typeof query?.readSession === 'function') {
    const snapshot = await query.readSession(sessionId)
    return { session: snapshot.session ?? null, events: [...(snapshot.events ?? [])] }
  }
  const session = ctx.get?.('sessions')?.get?.(sessionId)
  if (typeof session?.snapshotEvents === 'function') return { session: null, events: session.snapshotEvents() ?? [] }
  throw Object.assign(new Error('This session is not available'), { code: 'bot/not-found' })
}
