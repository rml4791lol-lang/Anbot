// One session read as its star map, for an agent: the brief a person copies from the page or the
// structured summary, both from the session's own events. The pages of the log are walked until it
// ends, under the one snapshot readSessionEvents keeps; the read is bounded so a huge session
// still answers.
import { STAR_EVENTS_PAGE, mayReadSession, readSessionEvents, sessionNotFound } from './star-events.js'
import { starBriefOf, starSummaryOf } from '../../../shared/star-summary.js'
import { traceOf } from '../../../shared/star-trace.js'

// Ten pages is 20,000 events: more than any session this team runs, and a read that still ends.
export const STAR_READ_PAGES = 10

export async function readStarSummary(rt, sessionId, { botId, format = 'brief', turns = 0 } = {}) {
  // The caller decides what it may read, before a single event is read.
  if (!mayReadSession(rt, sessionId, botId)) throw sessionNotFound()
  const events = []
  let header = null
  let cursor = 0
  let complete = false
  for (let page = 0; page < STAR_READ_PAGES; page += 1) {
    const read = await readSessionEvents(rt, sessionId, cursor)
    header = header ?? read.session ?? null
    events.push(...read.events)
    if (!read.hasMore) { complete = true; break }
    cursor = read.cursor
  }
  const trace = traceOf(events)
  if (!trace.title && typeof header?.title === 'string') trace.title = header.title
  if (format === 'json') return starSummaryOf(trace, { complete, events: events.length })
  const brief = starBriefOf(trace, { turns })
  return complete ? brief : `${brief}\n(This session is longer than the read bound: only the first ${STAR_READ_PAGES * STAR_EVENTS_PAGE} records were read.)`
}
