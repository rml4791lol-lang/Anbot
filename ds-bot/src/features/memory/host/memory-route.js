// Where one fact is kept: Anbot's own memory, or the dsh-auto-memory store.
//
// Anbot's memory and dsh-auto-memory answer different questions, and one fact must never
// sit in both. Anbot's memory is keyed by who may read it — a Bot, a group, the whole
// team — and it is what a Bot carries into every conversation it has. dsh-auto-memory is
// keyed by a working folder and its types are `project` and `reference`; it is what a Bot
// working in that folder needs and nothing outside it should inherit. So the two are not
// two copies of one store, they are two homes for two kinds of fact:
//
//   identity, the user, the team, a group  -> Anbot's memory
//   the work in one folder, a source       -> dsh-auto-memory
//
// The table below is the whole rule. It is total (every kind has exactly one home),
// disjoint (no kind has two), and ordered by the fact itself, not by who is writing it,
// so the same fact asked for twice lands in the same place. `routeFact` is the only
// function that reads it; a kind it does not know is refused rather than guessed, because
// a wrong home is worse than a write the Bot has to ask about again.
//
// With the provider switched off (`anbot:memory-auto`, the default) nothing here applies:
// every write goes to Anbot's memory exactly as it did before the provider existed. The
// table only decides anything while the provider is on, which is why `autoEnabled` is the
// first thing `routeFact` looks at.

/** The two homes. Anbot's own memory, and the dsh-auto-memory store. */
export const MEMORY_HOMES = { ANBOT: 'anbot', AUTO: 'auto' }

// One row per kind of fact. `autoType` is the dsh-auto-memory type a kind becomes when it
// lands there, so the routing also says how the fact is stored.
export const MEMORY_FACTS = [
  // Who a Bot is and what it is for: its role, its standing instructions. Read in every
  // conversation the Bot has, in every folder, so it cannot live in a folder's store.
  { id: 'identity', home: MEMORY_HOMES.ANBOT, scope: 'own' },
  // Who the user is and how they want work done: a durable preference, a correction.
  // dsh-auto-memory calls this type `user`/`feedback`; it still belongs here, because a
  // preference the user stated once applies to work in every folder.
  { id: 'user', home: MEMORY_HOMES.ANBOT, scope: 'own' },
  // What the team agreed: rosters, standing arrangements. Every Bot reads it.
  { id: 'team', home: MEMORY_HOMES.ANBOT, scope: 'team' },
  // What one group chat agreed. Only its members read it, in their conversations there.
  { id: 'group', home: MEMORY_HOMES.ANBOT, scope: 'group' },
  // The work in one folder: what is under way, its goals, its constraints, the decisions
  // taken about it. True while working there, and noise anywhere else.
  { id: 'work', home: MEMORY_HOMES.AUTO, autoType: 'project' },
  // An outside thing worth coming back to: a reference project, a page, a file. Its value
  // is where it points, not who may read it.
  { id: 'source', home: MEMORY_HOMES.AUTO, autoType: 'reference' },
]

/** The row for one kind of fact, or undefined when the kind is not in the table. */
export function factOf(id) {
  const wanted = String(id ?? '').trim()
  return MEMORY_FACTS.find(fact => fact.id === wanted)
}

/**
 * The one home for a fact.
 * @param {string} id - the kind of fact, as {@link MEMORY_FACTS} names it
 * @param {{autoEnabled?: boolean}} [options] - whether the dsh-auto-memory provider is on
 * @returns {{home: string, autoType?: string, scope?: string}} the home it is kept in
 * @throws when the kind is not in the table, or when it needs the provider and it is off
 */
export function routeFact(id, { autoEnabled = false } = {}) {
  const fact = factOf(id)
  if (fact === undefined) {
    throw new Error(`unknown kind of memory fact ${JSON.stringify(String(id ?? ''))}: expected one of ${MEMORY_FACTS.map(entry => entry.id).join('/')}`)
  }
  if (fact.home === MEMORY_HOMES.ANBOT) return { home: fact.home, scope: fact.scope }
  // A work or source fact has no home while the provider is off. Writing it into Anbot's
  // memory instead would give the same fact a second home and break the one-home rule, so
  // it is refused and the Bot can say the fact was not saved.
  if (!autoEnabled) {
    throw new Error(`${JSON.stringify(fact.id)} is kept by session memory, which is switched off (` + 'anbot:memory-auto' + `); nothing was saved`)
  }
  return { home: fact.home, autoType: fact.autoType }
}

/** Whether a kind of fact is one the provider keeps, whatever the switch says. */
export function isAutoFact(id) {
  return factOf(id)?.home === MEMORY_HOMES.AUTO
}
