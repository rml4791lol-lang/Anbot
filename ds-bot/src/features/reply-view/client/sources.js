// -------------------------------------------------------------------------
// Small observable sources for the inject `hooks` compartment.

// The factory is the shell's too (client/themes.js keeps its registry in one).
export { createSource } from '../../../client/store.js'
// The request key is shared with the cards the shell draws (client/widget-cell.js).
export { heldCardKey } from '../../ui-kit/client.card-key.js'
export const EMPTY_ROSTER = { revision: -1, mainBotId: null, mainBotIds: [], bots: [], rooms: [], agents: [], sections: [], exchangeTurns: {}, questions: {}, views: {}, btwCards: {}, sideChats: {}, learning: {}, secrets: [], capabilities: [], capabilityStatuses: {}, phone: null, secretRequests: {}, connectorRequests: {}, mailRequests: {}, models: [], defaultModel: null, modelsKey: null, prefs: {}, proposals: {}, byId: {}, roomsById: {}, agentsById: {}, agentOf: {}, memberBotOf: {}, ready: false }
// Any Main Bot holds the Main Bot powers; `mainBotId`, the first one, is the sidebar tile.
export const isMainOf = (roster, id) => id !== undefined && (roster.mainBotIds ?? []).includes(id)

// A Bot's chat is a chain of Sessions ("parts"): the Bot id is its first part's id
// and `sessionId` its current one. Every part id finds the Bot; Session state
// (running, unread, turns) is read from the current part, team state from the Bot id.
export function indexRoster(value) {
  const byId = {}
  for (const bot of value.bots) {
    // Background tasks map back to their Bot so when a busy foreground moves to
    // background, the main view automatically follows the Bot's new foreground sessionId.
    const tasks = (bot.tasks ?? []).flatMap(task => [task.sessionId, ...(task.parts ?? [])])
    for (const id of [...(bot.parts ?? []), ...tasks, bot.sessionId ?? bot.id, bot.id]) byId[id] = bot
  }
  const roomsById = {}
  // A group's own Session is a chain of parts like a Bot's chat: `room.id` is its
  // first part's id and `sessionId` its current one; every part id finds the room.
  // A member's Session is not the member Bot's chat: it is listed apart, with the Bot
  // it belongs to, and only while that Bot is in the roster.
  const memberBotOf = {}
  for (const room of value.rooms) {
    for (const id of [room.id, room.sessionId, ...(room.ownParts ?? [])]) roomsById[id] = room
    for (const [sessionId, botId] of Object.entries(room.sessionBots ?? {})) {
      if (byId[botId] !== undefined) memberBotOf[sessionId] = botId
    }
  }
  // The DSH Agent is not a Bot: it indexes by its own id and by each Session it owns.
  const agentsById = {}
  const agentOf = {}
  for (const agent of value.agents ?? []) {
    agentsById[agent.id] = agent
    for (const sessionId of agent.sessions ?? []) agentOf[sessionId] = agent.id
  }
  return { ...value, agents: value.agents ?? [], sections: value.sections ?? [], byId, roomsById, agentsById, agentOf, memberBotOf, ready: true }
}

// Put the live grade letters from an unchanged poll onto the roster's Bot rows, both
// `bots` and the `byId` aliases the column reads. A letter that is gone removes the
// `grade` key, so the ring disappears. Other Bot fields and other roster slices stay
// as they were; a roster whose letters did not move returns null and nothing is set.
export function withGrades(roster, grades = {}) {
  if (!roster?.ready || !Array.isArray(roster.bots)) return null
  const changed = roster.bots.some(bot => (bot.grade ?? undefined) !== (grades[bot.id] ?? undefined))
  if (!changed) return null
  const bots = roster.bots.map(bot => {
    const { grade: _grade, ...rest } = bot
    return grades[bot.id] === undefined ? rest : { ...rest, grade: grades[bot.id] }
  })
  const next = indexRoster({ ...roster, bots })
  return { bots: next.bots, byId: next.byId }
}

// Whether a main-view Session id belongs to the team's DSH Agent: the conversation
// group then stays withdrawn while the shell keeps the sidebar. Before the roster
// arrives, the ids cached from the last pull answer.
export function isAgentSession(roster, cache, sessionId) {
  if (sessionId === undefined || sessionId === null || sessionId === '') return false
  if (roster.ready) return roster.agentOf[sessionId] !== undefined
  return cache.has(sessionId)
}

// A request can reuse a call id; question and secret ids belong to separate kinds.


// Per Session, how many mounted cells draw or hold each card; 0 drops the entry.
export function countCards(state, sessionId, callIds, delta) {
  const own = { ...state[sessionId] }
  for (const callId of callIds) {
    const count = (own[callId] ?? 0) + delta
    if (count > 0) own[callId] = count
    else delete own[callId]
  }
  return { ...state, [sessionId]: own }
}
