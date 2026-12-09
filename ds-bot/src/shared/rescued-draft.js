// Draft text rescued across a reload or a question card. Shared by composer and questions.
export function mergeRescuedDraft(existing, rescued) {
  const pieces = normalizePieces(rescued)
  let current = typeof existing === 'string' ? existing : ''
  for (const piece of pieces) {
    if (current.trim() === '') {
      current = piece
    } else if (!alreadyAtEnd(current, piece)) {
      current = `${current.trimEnd()}${SEPARATOR}${piece}`
    }
  }
  return current
}

/**
 * Read pending rescued draft text for a chat (checking chatId first, then sessionId).
 * @param {Record<string, string> | undefined} map
 * @param {string | undefined} chatId
 * @param {string | undefined} sessionId
 * @returns {string}
 */
export function readRescuedForChat(map, chatId, sessionId) {
  if (!map || typeof map !== 'object') return ''
  const first = typeof chatId === 'string' && chatId !== '' ? map[chatId] : ''
  const second = typeof sessionId === 'string' && sessionId !== '' && sessionId !== chatId ? map[sessionId] : ''
  return mergeRescuedDraft(first ?? '', second ?? '')
}

/**
 * Shared identity extractor for DSH blocking question cards and sessionStatus
 * pendingInteraction snapshots so both sides always match on the same key.
 * @param {object | null | undefined} pending
 * @returns {string}
 */
