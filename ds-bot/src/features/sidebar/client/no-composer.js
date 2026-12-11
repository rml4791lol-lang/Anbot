// A professional Bot's conversation is the user's to read, not to write to: the message
// input and the row of controls under it are not drawn there. The marker follows the
// conversation that is open, so the input comes back with any other one.

import { useLayoutEffect } from 'react'
import { chatOfSession } from '../../../shared/chat-of-session.js'
import { tierOf } from '../../../shared/left-column.js'

// The attribute the conversation's styles read.
const MARK = 'btNoComposer'

// Whether the conversation on screen belongs to a professional Bot. A lead's and
// Anbot's own conversations, a group chat and a DSH Agent's are not one: the user
// writes in all of them.
export function readOnlyChatOf(roster, sessionId) {
  const chat = chatOfSession(roster, sessionId)
  if (chat === undefined) return false
  const bot = roster?.byId?.[chat.id]
  if (bot === undefined) return false
  return tierOf(roster, bot.id) === 'professional'
}

// Marks the document while a professional Bot's conversation is open. The mark is
// taken off when the column goes, so a window without the column has its input.
export function useNoComposer(roster, sessionId) {
  const readOnly = readOnlyChatOf(roster, sessionId)
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return undefined
    const root = document.documentElement
    if (readOnly) root.dataset[MARK] = '1'
    else delete root.dataset[MARK]
    return () => { delete root.dataset[MARK] }
  }, [readOnly])
  return readOnly
}
