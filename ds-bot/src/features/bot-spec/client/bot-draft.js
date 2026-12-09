// Plain helpers for the Create Bot form and the Runs on card, kept free of React so tests can load them.
import { agentAvatar, isLocalRoute, modelsFor, routeOf } from '../../local-agents/client/agent-routes.js'
import { t } from '../../../client/i18n.js'

export function freshBotName(roster, base = 'New Bot') {
  const taken = new Set(roster.bots.map(bot => bot.name.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  let index = 2
  while (taken.has(`${base.toLowerCase()} ${index}`)) index += 1
  return `${base} ${index}`
}

// The form starts on the team default model from settings when it is served, then
// the DSH default, else the first one. A local agent is never a start: it is chosen.
export function startModel(roster) {
  const usable = modelsFor(roster.models).filter(model => model.needsKey !== true)
  return (usable.find(model => model.ref === roster.prefs?.defaultBotModel) ?? usable.find(model => model.ref === roster.defaultModel) ?? usable[0])?.ref ?? ''
}

// A chosen model is always sent: the host fixes it on the Bot at creation.
export function createPayload({
  name, look, image, model, effort, brief, role, methods, acceptance, output, workDir,
  instructions, skills, agentPreset, preset, ownLook = false, sectionId,
}) {
  // An abot with no character of its own starts with its engine's badge.
  const badge = !image && !ownLook && isLocalRoute(model) ? agentAvatar(String(model).split('/')[0]) : undefined
  const payload = { name, color: look.color, avatar: image ? { shape: look.shape, image } : badge !== undefined ? { shape: look.shape, image: badge.image } : { shape: look.shape } }
  if (model) payload.model = model
  if (effort !== undefined) payload.effort = effort
  if (brief) payload.brief = brief
  if (role?.trim()) payload.role = role.trim()
  // These are separate editable starting points in the form. The Bot schema keeps
  // one long-lived instruction block, so preserve their headings when combining it.
  const methodText = String(methods ?? instructions ?? '').trim()
  const acceptanceText = String(acceptance ?? '').trim()
  const outputText = String(output ?? '').trim()
  const briefText = [
    methodText,
    acceptanceText ? `Acceptance criteria\n${acceptanceText}` : '',
    outputText ? `Expected output\n${outputText}` : '',
  ].filter(Boolean).join('\n\n')
  if (briefText) payload.instructions = briefText
  if (workDir?.trim()) payload.workDir = workDir.trim()
  if (skills?.length > 0) payload.skills = skills
  if (agentPreset) payload.agentPreset = agentPreset
  // The professional preset a Bot was started from; the host mounts its recipes.
  if (preset) payload.preset = preset
  if (sectionId) payload.sectionId = sectionId
  return payload
}

export const SKILL_SHORTLIST_MAX = 5

export function skillPurpose(skill) {
  const text = String(skill.description || '').replace(/\s+/g, ' ').trim() || skill.name
  return text.length <= 160 ? text : `${text.slice(0, 157)}...`
}

// Which of a library entry's Skills this profile serves, for the form's notes.
export function recommendationSkills(item, catalog) {
  const names = new Set((catalog ?? []).map(skill => skill.name))
  return {
    available: (item.skills ?? []).filter(skill => names.has(skill.name)),
    unavailable: (item.skills ?? []).filter(skill => !names.has(skill.name)),
  }
}

// Applying an entry keeps the Skills already picked and adds the entry's served ones,
// up to the shortlist limit. Unavailable names are returned, never dropped in silence.
export function recommendationSkillPlan(item, current, catalog, max = SKILL_SHORTLIST_MAX) {
  const unavailable = recommendationSkills(item, catalog).unavailable
  const missing = new Set(unavailable.map(skill => skill.name))
  const next = [...current]
  const full = []
  for (const skill of item.skills ?? []) {
    if (missing.has(skill.name) || next.some(entry => entry.name === skill.name)) continue
    if (next.length >= max) full.push(skill.name)
    else next.push({ name: skill.name, purpose: skill.purpose })
  }
  return { next, unavailable, full }
}

// A Bot that wears its old CLI's logo changes it along; a picture of its own stays.
export function avatarAfter(bot, target) {
  const worn = bot.engine === undefined ? undefined : agentAvatar(bot.engine)?.image
  if (worn === undefined || bot.avatar?.image !== worn) return {}
  const { image: _worn, ...rest } = bot.avatar
  const logo = isLocalRoute(target) ? agentAvatar(routeOf(target))?.image : undefined
  if (logo !== undefined) return { avatar: { ...rest, image: logo } }
  return { avatar: Object.keys(rest).length > 0 ? rest : null }
}

// What the change does to this Bot, in the words the confirmation shows.
export function runModeNotes({ bot, roster, target, agent }) {
  const groups = (roster.rooms ?? []).filter(room => room.members?.includes(bot.id)).length
  const notes = [groups === 0
    ? t('Its own chat starts a new part with a handoff before the next turn.')
    : t('Its own chat and {count} group chats each start a new part with a handoff before the next turn.', { count: groups })]
  notes.push(t('Earlier messages stay readable. Its memory and instructions stay the same.'))
  if (!isLocalRoute(target)) return notes
  if ((bot.capabilities ?? []).length > 0) notes.push(t('Its shared MCP servers and skills do not reach a local agent.'))
  if (agent?.signedIn === false) notes.push(t('{agent} is not signed in. Sign in first, or its turns fail.', { agent: agent.name }))
  if (bot.private === true) notes.push(t('The privacy rules of a private Bot do not cover the tools of a local agent.'))
  return notes
}
