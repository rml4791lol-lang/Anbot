// The skill ledger: one row per work ticket a Bot is given, from the moment it opens
// to what became of it. A row says which skills the Bot was given when the ticket was
// handed to it, which ones the `skill` tool actually loaded in the Session that did
// the work, which ones the delegator expected, and the ticket's final state. It never
// records a judgement of its own: `missed` only compares expected with loaded, and a
// ticket with no expectation judges nothing.
//
//   state.skillLedger: rows keyed by ticket id, at most SKILL_LEDGER_MAX per Bot.

import { own } from './store.js'

export const SKILL_LEDGER_MAX = 200

const nameList = value => (Array.isArray(value)
  ? [...new Set(value.map(name => (typeof name === 'string' ? name.trim() : '')).filter(Boolean))]
  : [])

// The expected skills that the work did not load. An empty expectation judges nothing.
export function missedSkills(row) {
  const expected = nameList(row?.expectSkills)
  if (expected.length === 0) return []
  const loaded = new Set(nameList(row?.loaded))
  return expected.filter(name => !loaded.has(name))
}

// A ticket names the Bot that does it: a delegation names the receiver; a task work
// a Bot opens for its own background task is that Bot's. A group wait or a subagent
// run is not a ticket handed to a Bot.
const ticketBotOf = work => work?.to ?? (work?.toTaskId !== undefined ? work?.from : undefined)

const failedResult = (event) => {
  const message = event?.data?.message
  if (message === undefined) return false
  return message.ok === false || message.isError === true
}

const skillNameIn = (argumentsText) => {
  let args = argumentsText
  if (typeof argumentsText === 'string') {
    try {
      args = JSON.parse(argumentsText)
    } catch {
      return ''
    }
  }
  return typeof args?.name === 'string' ? args.name.trim() : ''
}

// Loads of the `skill` tool in these Session events: a call only counts when its
// result came back without an error. The name lives in the call's arguments; the
// result body repeats it, but a failed call must not count as a load.
export function loadedSkillsFromEvents(events) {
  const calls = new Map()
  const loaded = []
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.type === 'tool/call') {
      const callId = String(event.data?.callId ?? '')
      if (callId === '') continue
      calls.set(callId, {
        name: String(event.data?.name ?? ''),
        arguments: event.data?.arguments,
      })
    } else if (event?.type === 'tool/result') {
      const callId = String(event.data?.callId ?? event.data?.message?.toolCallId ?? '')
      const call = calls.get(callId)
      if (call?.name !== 'skill' || failedResult(event)) continue
      const name = skillNameIn(call.arguments)
      if (name !== '' && !loaded.includes(name)) loaded.push(name)
    }
  }
  return loaded
}

export function install(rt) {
  const rows = () => {
    if (!Array.isArray(rt.state.skillLedger)) rt.state.skillLedger = []
    return rt.state.skillLedger
  }

  // The bound is per Bot and by open time: a Bot's newest 200 tickets stay readable,
  // though the interface would return at most that many anyway.
  const prune = (botId) => {
    const mine = rows().filter(row => row.botId === botId)
    if (mine.length <= SKILL_LEDGER_MAX) return
    const keep = new Set(mine
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, SKILL_LEDGER_MAX)
      .map(row => row.ticketId))
    rt.state.skillLedger = rows().filter(row => row.botId !== botId || keep.has(row.ticketId))
  }

  const find = ticketId => rows().find(row => row.ticketId === ticketId)

  function open(ticketId, work, expectSkills) {
    if (rt.readOnly?.() !== undefined) return
    const botId = ticketBotOf(work)
    if (botId === undefined || rt.botOf?.(botId) === undefined) return
    const given = (rt.botOf(botId).skillShortlist ?? []).map(skill => skill.name).filter(Boolean)
    const row = {
      ticketId: String(ticketId),
      botId,
      at: typeof work.at === 'number' ? work.at : Date.now(),
      given,
      loaded: [],
      expectSkills: nameList(expectSkills),
      outcome: work.state ?? 'open',
    }
    const list = rows()
    const index = list.findIndex(item => item.ticketId === row.ticketId)
    if (index >= 0) list[index] = row
    else list.push(row)
    prune(botId)
  }

  function note(ticketId, events) {
    if (rt.readOnly?.() !== undefined) return
    const row = find(ticketId)
    if (row === undefined) return
    const loaded = loadedSkillsFromEvents(events)
    if (loaded.length === 0) return
    const known = new Set(nameList(row.loaded))
    for (const name of loaded) known.add(name)
    row.loaded = [...known]
  }

  function setOutcome(ticketId, outcome) {
    if (rt.readOnly?.() !== undefined) return
    const row = find(ticketId)
    if (row !== undefined) row.outcome = outcome
  }

  // A work still open reports its live state; a closed one the state it closed with.
  function view(botId) {
    return rows()
      .filter(row => row.botId === botId)
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, SKILL_LEDGER_MAX)
      .map(row => ({
        ticketId: row.ticketId,
        at: row.at,
        given: nameList(row.given),
        loaded: nameList(row.loaded),
        expectSkills: nameList(row.expectSkills),
        missed: missedSkills(row),
        outcome: own(rt.state.works, row.ticketId)?.state ?? row.outcome,
      }))
  }

  rt.skillLedgerOpen = open
  rt.skillLedgerNote = note
  rt.skillLedgerOutcome = setOutcome
  rt.skillLedgerView = view
}
