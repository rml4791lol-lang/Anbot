// A session's star map as data an agent can read, so the map is context and not only a picture
// (D-117). The same trace the page draws is folded once more into a fixed shape: the session, its
// counts, one entry per place the agent went, and every turn with its steps. The field names and
// the version are the contract; a reader may rely on them staying put. Pure, like its inputs:
// no model call, no DOM, no clock.
import { DIGEST_ZH, digestOf, mapOf, outcomeOfStep, whatOfStep, whyOf } from './star-model.js'

export const STAR_SUMMARY_VERSION = 1
// One brief stops at this many characters, so asking about a long session cannot walk a whole
// turn past the model's window. The oldest turns are the ones left out, and the brief says so.
export const STAR_BRIEF_LIMIT = 20_000

const clone = value => (typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value)))

// What a turn was asked, as the brief shows it. An advisor's note is named, not repeated, so the
// data never carries note text the text form leaves out (the digest's own requestOf).
const requestOf = (turn) => {
  const prompt = turn.prompt
  if (prompt?.advisor === 'adopted') return DIGEST_ZH.adoptedRequest.replace('{n}', String(prompt.advisorCount ?? 1))
  if (prompt?.advisor === 'opinion') return DIGEST_ZH.opinionRequest
  return prompt?.text ?? null
}

// The map as data. Places keep the order they were first reached in, steps keep the session's own
// order, and nothing here depends on the interface language: names are English source words.
// `complete` says whether the whole log was read and `events` how many records it held, so a
// reader can tell a whole map from a cut one.
export function starSummaryOf(trace, { complete = true, events = null } = {}) {
  const model = mapOf(clone(trace))
  const places = model.stars.map(star => ({
    id: star.id,
    name: star.caption,
    kind: star.kind,
    key: star.key,
    title: star.title,
    ...(star.dir ? { dir: star.dir } : {}),
    ...(star.pages.length ? { pages: [...star.pages] } : {}),
    changed: star.written === true,
    state: star.state,
    visits: star.visits.length,
    ok: star.ok,
    failed: star.failed,
    pending: star.pending,
    firstStep: star.firstGi,
    lastStep: star.lastGi,
  }))
  const turns = model.trace.turns.map(turn => ({
    n: turn.n,
    start: turn.start,
    end: turn.end,
    state: turn.state,
    request: requestOf(turn),
    ...(turn.prompt?.advisor === undefined ? {} : { advisor: turn.prompt.advisor }),
    report: turn.report || null,
    steps: turn.steps.map(step => {
      const out = outcomeOfStep(step)
      return {
        n: step.n,
        step: step.gi,
        why: whyOf(step).text || null,
        what: whatOfStep(step),
        outcome: out.text,
        tone: out.tone,
        places: [...new Set(step.calls.map(call => call.visit?.star.id).filter(Boolean))],
      }
    }),
  }))
  return {
    version: STAR_SUMMARY_VERSION,
    session: {
      id: model.trace.id,
      title: model.trace.title,
      model: model.trace.model,
      createdAt: model.trace.createdAt,
      open: turns.length > 0 && turns.at(-1).state === 'open',
    },
    stats: { ...model.stats },
    read: { complete, events },
    places,
    turns,
  }
}

// The brief: the same text a person copies from the star map, and the compact form for an agent
// that would rather spend tokens elsewhere. `turns` keeps only the last N turns.
export function starBriefOf(trace, { turns = 0 } = {}) {
  const all = Array.isArray(trace?.turns) ? trace.turns : []
  if (!all.length) return ''
  // One block a turn, made the way digestOf makes it, so a turn dropped for length leaves the
  // others word for word as the page copies them. The turns that are left out are never folded.
  const wanted = Number.isFinite(turns) && turns > 0 ? Math.min(all.length, Math.trunc(turns)) : all.length
  const first = all.length - wanted
  const blocks = all.slice(first).map(turn => digestOf({ ...trace, turns: [turn] }).replace(/\n$/, ''))
  let start = 0
  let text = `${blocks.join('\n\n')}\n`
  while (text.length > STAR_BRIEF_LIMIT && start < blocks.length - 1) {
    start += 1
    text = `${blocks.slice(start).join('\n\n')}\n`
  }
  const shown = all.length - first - start
  const earlier = first + start
  const turnsAre = count => (count === 1 ? 'turn is' : 'turns are')
  const note = earlier > 0 ? `(only the last ${shown} ${turnsAre(shown)} shown; ${earlier} earlier ${turnsAre(earlier)} omitted)\n` : ''
  return `${note}${text}`
}
