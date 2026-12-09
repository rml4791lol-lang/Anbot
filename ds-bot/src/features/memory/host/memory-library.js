// The memory library (#158): one read of the whole team's memory for its page — every
// Bot's own layer, every group chat's and the team's — with the check #42 asks for: what
// each conversation froze into its prompt, what it recalled last, and how much of each
// layer's size is in use. It only reads: the layers come from the memory panel's view and
// the notes memory.js keeps, and the page's actions stay on the memory endpoints.
import { MEMORY_LIMITS } from '../../../shared/memory-entries.js'
import { estimateTokens } from '../../../host/text.js'

const OWN_HEADING = '## Your memory (MEMORY.md)'
const TEAM_HEADING = '## Team memory'
// An entry as the prompt shows it: `- text [id · MM-DD]`, the day left out when unknown.
const SHOWN = /^- (.+) \[([0-9a-f]{4,6})(?: · \d{2}-\d{2})?\]$/
const LEFT = /^\((\d+) more entries are saved here; bot_recall finds them\.\)$/
const NOTHING = { shown: [], left: 0, tokens: 0 }

// The entries one frozen part shows, as their ids; how many the window's 2% left out;
// and what the shown ones take of the prompt, by the estimate the cap itself uses.
function frozenPart(text) {
  const shown = []
  let left = 0
  let tokens = 0
  for (const line of String(text ?? '').split('\n')) {
    const entry = SHOWN.exec(line)
    if (entry !== null) {
      shown.push(entry[2])
      tokens += estimateTokens(line)
    } else if (LEFT.test(line)) left += Number(LEFT.exec(line)[1])
  }
  return { shown, left, tokens }
}

// A Bot's own section, as its conversation froze it: its own memory, then the team's. The
// rules above the first heading are bullets too, so only the two parts are read.
export function frozenLayers(text) {
  const whole = String(text ?? '')
  const ownAt = whole.indexOf(OWN_HEADING)
  if (ownAt === -1) return { own: NOTHING, team: NOTHING }
  const teamAt = whole.indexOf(TEAM_HEADING, ownAt)
  return {
    own: frozenPart(whole.slice(ownAt, teamAt === -1 ? undefined : teamAt)),
    team: teamAt === -1 ? NOTHING : frozenPart(whole.slice(teamAt)),
  }
}

// The group memory a member's conversation froze, a message of its own.
export function frozenGroupLayer(text) {
  return frozenPart(text)
}

const latestOf = (notes) => (notes.length === 0 ? null : notes.reduce((latest, note) => (latest.at > note.at ? latest : note)))

// What a Bot froze into its prompt and recalled last, over the conversations that carry
// its memory. The frozen section is the newest one; the count says how many hold one.
function botCheck(sessionIds, notes) {
  const own = sessionIds.map(sessionId => notes.get(sessionId)).filter(Boolean)
  const froze = latestOf(own.map(note => note.frozen).filter(Boolean))
  const recall = latestOf(own.map(note => note.recall).filter(Boolean))
  return {
    frozen: froze === null ? null : { at: froze.at, sessions: own.filter(note => note.frozen).length, layers: frozenLayers(froze.text), ...(froze.failed === undefined ? {} : { failed: froze.failed }) },
    recall: recall === null ? null : { at: recall.at, hits: recall.hits },
  }
}

// The same for a group chat, over its members' conversations there: the group memory is
// a message each member's conversation froze, and a recall names the member that made it.
function roomCheck(sessions, notes) {
  const own = [...sessions].map(([, sessionId]) => notes.get(sessionId)).filter(Boolean)
  const froze = latestOf(own.map(note => note.group).filter(Boolean))
  const recalled = latestOf(sessions.filter(([, sessionId]) => notes.get(sessionId)?.recall).map(([botId, sessionId]) => ({ at: notes.get(sessionId).recall.at, botId, hits: notes.get(sessionId).recall.hits })))
  return {
    frozen: froze === null ? null : { at: froze.at, sessions: own.filter(note => note.group).length, layers: { group: frozenGroupLayer(froze.text) } },
    recall: recalled === null ? null : { at: recalled.at, by: recalled.botId, hits: recalled.hits },
  }
}

export function install(rt) {
  // The team overview reads each owner's memory through the memory panel's view.
  rt.memoryView = body => rt.memoryEndpoint('memory-view', body)

  rt.memoryLibraryView = async () => {
    if (rt.memoryEnabled === false) throw new Error('Memory is turned off on this host')
    const { state } = rt
    const bots = Object.values(state.bots ?? {})
    const rooms = Object.values(state.rooms ?? {})
    // A Bot's memory rides in its own chat, its Sessions in group chats and its running
    // tasks; a group's memory in its members' Sessions there.
    const sessionsOfBot = bot => [...new Set([
      rt.chatOf(bot.id),
      ...(rt.groupSessionsOf(bot.id) ?? []),
      ...[...(rt.taskOwners ?? new Map())].filter(([, owner]) => owner?.botId === bot.id).map(([sessionId]) => sessionId),
    ])]
    const sessionsOfRoom = room => Object.entries(room.sessions ?? {})
    const notes = new Map((rt.memoryInjection?.([
      ...bots.flatMap(sessionsOfBot),
      ...rooms.flatMap(room => sessionsOfRoom(room).map(([, sessionId]) => sessionId)),
    ]) ?? []).map(note => [note.sessionId, note]))

    const read = async (body) => {
      try {
        return { view: await rt.memoryEndpoint('memory-view', body) }
      } catch (failure) {
        return { failed: failure?.message ?? String(failure) }
      }
    }
    const layerOf = (view, scope) => ({
      entries: view.entries.filter(entry => entry.scope === scope),
      size: view.sizes[scope] ?? 0,
      limit: view.limits[scope] ?? MEMORY_LIMITS[scope],
    })
    const botReads = await Promise.all(bots.map(bot => read({ botId: bot.id })))
    const roomReads = await Promise.all(rooms.map(room => read({ roomId: room.id })))

    // The sizes the user set, whichever owner's view carries them.
    const limits = { bot: MEMORY_LIMITS.bot, group: MEMORY_LIMITS.group, team: MEMORY_LIMITS.team, topic: MEMORY_LIMITS.topic, topics: MEMORY_LIMITS.topics }
    for (const { view } of [...botReads, ...roomReads]) {
      if (view === undefined) continue
      for (const scope of ['bot', 'group', 'team']) {
        if (Number.isFinite(view.limits[scope])) limits[scope] = view.limits[scope]
      }
    }
    const layer = (read, scope, fallback) => (read.view === undefined ? { entries: [], size: 0, limit: fallback } : layerOf(read.view, scope))

    const owners = [
      ...bots.map((bot, at) => ({
        kind: 'bot', id: bot.id, name: bot.name, main: rt.isMain(bot.id), private: bot.private === true,
        // What one layer may take of this Bot's prompt (2% of its model's window); unknown
        // until one of its conversations has asked for the window.
        cap: rt.memoryWindowCap?.(bot.id) ?? null,
        ...layer(botReads[at], 'own', limits.bot),
        ...botCheck(sessionsOfBot(bot), notes),
        ...(botReads[at].failed === undefined ? {} : { failed: botReads[at].failed }),
      })),
      ...rooms.map((room, at) => ({
        kind: 'room', id: room.id, name: room.name, members: [...room.members ?? []], admin: room.admin ?? null,
        ...layer(roomReads[at], 'group', limits.group),
        ...roomCheck(sessionsOfRoom(room), notes),
        ...(roomReads[at].failed === undefined ? {} : { failed: roomReads[at].failed }),
      })),
    ]

    // The team's layer is every Bot's to read: the first Bot whose memory could be read shows it.
    const via = botReads.findIndex(({ view }) => view !== undefined)
    const team = via === -1 ? null : { via: bots[via].id, ...layerOf(botReads[via].view, 'team') }
    const total = owners.reduce((sum, owner) => sum + owner.entries.length, 0) + (team?.entries.length ?? 0)
    return { limits, autoRecall: state.prefs.memoryAutoRecall !== false, team, owners, total }
  }
}
