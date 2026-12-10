// The plugin's API client (ds-bot/src/client/api.js) as the prototype's stand-in. The real pages
// call the same endpoints through `call`; here each is answered from the demo data, and one that
// has no stand-in yet is named once in the console and answers with nothing, so no page waits on
// a network the prototype does not have.
import { BOTS } from '../data.js'

const GRADES = ['F', 'E', 'D', 'C', 'B', 'A']
const live = () => BOTS.filter(bot => bot.archived !== true)

// The demo team as the dex page's read model takes it (ds-bot/src/client/dex-model.js): each card
// carries the host's grade, dimensions and evidence, so the detail opens on the same record. The
// numbers are examples; the shapes are the real ones.
const card = (bot, index) => {
  const grade = GRADES.includes(bot.grade) ? bot.grade : 'F'
  const seed = index + 1
  return {
    no: index + 1,
    id: bot.id,
    name: bot.name,
    title: bot.role,
    tier: bot.createdBy === null ? (index === 0 ? 'anbot' : 'main') : 'pro',
    origin: bot.createdBy === null ? 'builtin' : 'custom',
    role: bot.role,
    status: seed % 4 === 0 ? 'working' : 'idle',
    grade: { letter: grade, start: grade, cappedBy: null },
    dims: [
      { key: 'completion', lower: 0.55 + (seed % 5) * 0.08, upper: 0.72 + (seed % 4) * 0.06 },
      { key: 'fit', lower: 0.5 + (seed % 6) * 0.07, upper: 0.66 + (seed % 5) * 0.06 },
    ],
    evidence: 12 + seed * 31,
    windowDays: 180,
    quote: bot.instructions ?? '',
    tags: [{ kind: 'fixed', text: bot.role }],
    form: { id: `${bot.id}-base`, kind: 'base', name: bot.name },
  }
}
const cards = () => live().map(card)
const searched = q => {
  const text = (q ?? '').trim()
  if (text === '') return cards()
  return cards().filter(entry => `${entry.name} ${entry.title}`.includes(text))
}

const ANSWERS = {
  // The prototype runs no local agent CLI, so there is no route to register.
  'local-agents': { available: false },
}
const ANSWER_FUNCS = {
  'dex-list': payload => searched(payload?.search),
  'dex-detail': payload => cards().find(entry => entry.id === payload?.id) ?? null,
  'dex-evidence': () => [],
  'dex-remark': () => ({ saved: true }),
}
const seen = new Set()

export const call = async (endpoint, payload) => {
  if (!seen.has(endpoint)) { seen.add(endpoint); console.info('[prototype] api call:', endpoint) }
  if (ANSWER_FUNCS[endpoint]) return structuredClone(ANSWER_FUNCS[endpoint](payload ?? {}))
  return structuredClone(ANSWERS[endpoint])
}
