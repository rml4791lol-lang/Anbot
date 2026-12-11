// Draft text rescued across a reload or a question card. Shared by composer and questions.
const SEPARATOR = '\n\n'

const normalizePieces = (value) => {
  const list = Array.isArray(value) ? value : [value]
  const out = []
  for (const item of list) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed !== '') out.push(trimmed)
  }
  return out
}

const alreadyAtEnd = (base, piece) => {
  const tail = base.trimEnd()
  return tail === piece || tail.endsWith(SEPARATOR + piece) || tail.endsWith('\n' + piece)
}

export function mergeRescuedDraft(existing, rescued) {
  const pieces = normalizePieces(rescued)
  let current = typeof existing === 'string' ? existing : ''
  for (const piece of pieces) {
    if (current.trim() === '') {
      current = piece
    } else if (!alreadyAtEnd(current, piece)) {
      current = current.trimEnd() + SEPARATOR + piece
    }
  }
  return current
}

export function readRescuedForChat(map, chatId, sessionId) {
  if (!map || typeof map !== 'object') return ''
  const first = typeof chatId === 'string' && chatId !== '' ? map[chatId] : ''
  const second = typeof sessionId === 'string' && sessionId !== '' && sessionId !== chatId ? map[sessionId] : ''
  return mergeRescuedDraft(first ?? '', second ?? '')
}
