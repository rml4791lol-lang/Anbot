// What a Session measured, and how to read it: the projection DSH's token meter keeps for
// it. The run record's token count and the engine's budget gate are one measurement, so
// both read a Session through here.

// A Session's usage is its four buckets added.
export const usageTokens = usage => ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
  .reduce((sum, key) => sum + (Number.isFinite(usage?.[key]) ? usage[key] : 0), 0)

// The usage of one Session, or `undefined` when DSH has none for it.
export async function usageOfSession(ctx, sessionId) {
  const query = ctx.get?.('sessionQuery')
  if (typeof query?.observeSession === 'function') {
    const observation = await query.observeSession(sessionId, { projectionMode: 'all' })
    try {
      return observation.projections?.values?.tokenUsage
    } finally {
      observation[Symbol.dispose]?.()
    }
  }
  const session = ctx.get?.('sessions')?.get?.(sessionId)
  return session === undefined ? undefined : ctx.get?.('sessionProjections')?.snapshot?.(session, new Set(['tokenUsage']))?.values?.tokenUsage
}
