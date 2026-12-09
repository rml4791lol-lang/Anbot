// The lead's capability is a bundled skill, and only a lead sees it: the provider
// answers for a lead's Sessions and stays empty for everyone else. A lead's own
// shortlist names it when it has one, because a shortlist hides every profile skill
// it omits.
import { dirname, join, sep } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { fitSkillShortlist } from '../features/skills/host/skill-shortlist.js'

export const LEAD_SKILL = 'anbot-leading'
export const LEAD_SKILL_PURPOSE = 'Lead work: take a goal, split it, assign tasks to professional Bots, watch progress, review with evidence, and report to Anbot.'
const PROVIDER = 'anbot-leading'
const SKILLS = join(dirname(fileURLToPath(import.meta.url)), 'skills')
const LOCATOR = join(SKILLS, LEAD_SKILL, 'SKILL.md')

function readSkill() {
  const raw = readFileSync(LOCATOR, 'utf8')
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  const description = /^description:\s*(.+)$/mu.exec(frontmatter?.[1] ?? '')?.[1]?.trim()
  if (description === undefined || description === '') throw new Error(`Bundled skill ${LOCATOR} has no description`)
  return { description, content: raw.slice(frontmatter[0].length).trim() }
}

function candidate() {
  const directory = join(SKILLS, LEAD_SKILL)
  const { description } = readSkill()
  return {
    name: LEAD_SKILL,
    description,
    invocation: { modelInvocable: true, userInvocable: true },
    provider: PROVIDER,
    source: 'bundled',
    rank: 550,
    resourceBase: { kind: 'directory', path: directory.split(sep).join('/') },
    locator: LOCATOR,
  }
}

// A shortlist hides every profile skill it does not name, so a lead that has one names
// the skill in it; a lead without a shortlist stays without one and gets the skill from
// the provider, like every other profile skill it sees. A list that gains the skill and
// overflows five slots keeps it ahead of an older choice.
export function ensureLeadSkill(bot, lead) {
  if (bot === undefined || bot === null) return false
  const list = Array.isArray(bot.skillShortlist) ? bot.skillShortlist : []
  const present = list.some(skill => skill?.name === LEAD_SKILL)
  if (lead === true) {
    if (present || !Array.isArray(bot.skillShortlist)) return false
    const { list: fitted, dropped } = fitSkillShortlist(
      [...list, { name: LEAD_SKILL, purpose: LEAD_SKILL_PURPOSE }],
      { capability: new Set([LEAD_SKILL]) },
    )
    bot.skillShortlist = fitted
    return dropped.length !== 1 || dropped[0] !== LEAD_SKILL
  }
  if (!present) return false
  const kept = list.filter(skill => skill?.name !== LEAD_SKILL)
  if (kept.length === 0) delete bot.skillShortlist
  else bot.skillShortlist = kept
  return true
}

export function createLeadingProvider(rt) {
  const all = [candidate()]
  const visible = (options) => {
    const sessionId = options?.scope?.session?.id
    if (sessionId === undefined) return false
    return rt.isLead?.(rt.selfOf?.(sessionId)) === true
  }
  return {
    name: PROVIDER,
    list: options => Promise.resolve(visible(options) ? all : []),
    // The skill loader awaits get() with .then, so it answers with a promise (X-Ray showed "promise.then is not a function").
    get(item, options) {
      if (!visible(options) || item?.name !== LEAD_SKILL) return Promise.resolve(undefined)
      const { description, content } = readSkill()
      return Promise.resolve({ ...all[0], description, content })
    },
  }
}

export function install(rt) {
  Object.assign(rt, { ensureLeadSkill: bot => ensureLeadSkill(bot, rt.isLead(bot?.id)) })
  rt.ctx.inject?.({ skills: null }, ctx => ctx.skills.registerProvider(() => createLeadingProvider(rt)))
}
