// Which Bot or room a Session id belongs to. Shared so questions drafts do not import composer.
// The Session a Bot's chat is on now: its current part, else its first part's id.
export const currentPart = bot => bot.sessionId ?? bot.id

// A group's member Sessions, each with the Bot it belongs to: `sessions` is the member's
// current one by Bot id, `segments` its earlier ones. A Session has carried its Bot in its
// own log since bot-identity; the ones made before that are known only from here.
export function memberBotsOf(sessions, segments) {
  const bots = {}
  for (const [botId, sessionId] of Object.entries(sessions ?? {})) bots[sessionId] = botId
  for (const [botId, list] of Object.entries(segments ?? {})) {
    for (const segment of list ?? []) bots[segment.sessionId] = botId
  }
  return bots
}

export function chatOfSession(roster, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  const bots = Object.values(roster?.byId ?? {})
  const rooms = Object.values(roster?.roomsById ?? {})
  const bot = roster?.byId?.[sessionId] ?? bots.find(item => currentPart(item) === sessionId || item.parts?.includes(sessionId))
  if (bot !== undefined) return { id: bot.id, part: currentPart(bot) }
  const room = roster?.roomsById?.[sessionId] ?? rooms.find(item => (item.sessionId ?? item.id) === sessionId || item.ownParts?.includes(sessionId))
  if (room !== undefined) return { id: room.id, part: room.sessionId ?? room.id }
  return undefined
}
