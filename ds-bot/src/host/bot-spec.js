// BotSpec: one declarative description of the team's configuration, and the
// validate → diff → apply pipeline that the settings UI, the api/bot channel and any
// owner-authenticated client share. Every write goes through the setter the settings UI
// itself uses (saveSection, createBot, updateBot, setFlags, setMain, createRoom,
// updateRoom, capabilityEndpoint, computerEndpoint), so a field this file cannot set is
// a field no one can set — there is no second write path to drift.
//
// Only configuration is in a spec. Sessions, memory, work, the ledger, and consent
// already given (computer app grants, browser holds) are runtime state: they never
// leave the team in an export and are never written from a file.
import { COLORS, EXTRA_COLORS, MAX_AVATAR_IMAGE, SECTION_COLORS } from './constants.js'
import { LEVELS } from './computer/catalog.js'
import { SKILL_SHORTLIST_MAX } from './skill-shortlist.js'
import { currentColor, isColor, normalize } from './text.js'
import { nameProblem } from '../shared/mentions.js'

export const SPEC_VERSION = 1
export const SPEC_ROUTE = '/api/bot/v1/spec'

const invalid = (path, message) => Object.assign(new Error(`${path}: ${message}`), { code: 'bot/invalid', path })
const own = (table, key) => (table != null && Object.hasOwn(table, key) ? table[key] : undefined)
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype

const BOT_KEYS = new Set([
  'id', 'name', 'role', 'color', 'avatar', 'instructions', 'model', 'effort', 'workDir',
  'section', 'permission', 'private', 'main', 'pinned', 'hidden', 'capabilities', 'skills',
  'computer', 'browserGrants',
])
const GROUP_KEYS = new Set(['id', 'name', 'members', 'admin', 'mode', 'notice', 'workDir', 'permission', 'section'])
const MANIFEST_KEYS = new Set(['version', 'sections', 'bots', 'groups'])
const SECTION_KEYS = new Set(['id', 'name', 'color', 'collapsed'])
const AVATAR_SHAPE = /^[a-z][\w-]{0,31}$/
const IMAGE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/
const GRANT_SITE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/
const GRANT_KINDS = new Set(['post', 'upload', 'download', 'delete', '*'])

function string(value, path, { max = 100_000, allowEmpty = true } = {}) {
  if (typeof value !== 'string') throw invalid(path, 'must be text')
  if (!allowEmpty && value.trim() === '') throw invalid(path, 'must not be empty')
  if (value.length > max) throw invalid(path, `is longer than ${max} characters`)
  return value
}

const optionalString = (value, path, options) => (value === null ? null : string(value, path, options))

function boolean(value, path) {
  if (typeof value !== 'boolean') throw invalid(path, 'must be true or false')
  return value
}

function only(value, path, keys) {
  if (!plain(value)) throw invalid(path, 'must be an object')
  for (const key of Object.keys(value)) if (!keys.has(key)) throw invalid(`${path}.${key}`, 'unknown field')
  return value
}

function readAvatar(value, path) {
  if (value === null) return null
  only(value, path, new Set(['shape', 'image']))
  const avatar = {}
  if (value.shape !== undefined) {
    if (typeof value.shape !== 'string' || !AVATAR_SHAPE.test(value.shape)) throw invalid(`${path}.shape`, 'must be a character name such as whale')
    avatar.shape = value.shape
  }
  if (value.image !== undefined) {
    if (typeof value.image !== 'string' || !IMAGE.test(value.image)) throw invalid(`${path}.image`, 'must be a PNG, JPEG, WebP, GIF or SVG data URL')
    if (value.image.length > MAX_AVATAR_IMAGE) throw invalid(`${path}.image`, 'is too large')
    avatar.image = value.image
  }
  return Object.keys(avatar).length > 0 ? avatar : null
}

function readGrants(value, path) {
  if (value === null) return null
  if (!Array.isArray(value)) throw invalid(path, 'must be a list of { site, kinds, until }')
  return value.map((entry, index) => {
    const at = `${path}[${index}]`
    only(entry, at, new Set(['site', 'kinds', 'until']))
    const site = string(entry.site, `${at}.site`, { max: 253, allowEmpty: false }).trim().toLowerCase()
    if (site !== '*' && !GRANT_SITE.test(site)) throw invalid(`${at}.site`, 'must be * or a hostname')
    if (!Array.isArray(entry.kinds) || entry.kinds.length === 0) throw invalid(`${at}.kinds`, 'must list at least one of post, upload, download, delete, *')
    for (const kind of entry.kinds) if (typeof kind !== 'string' || !GRANT_KINDS.has(kind)) throw invalid(`${at}.kinds`, 'must use post, upload, download, delete or *')
    if (entry.until !== undefined && (typeof entry.until !== 'number' || !Number.isFinite(entry.until))) throw invalid(`${at}.until`, 'must be an epoch-millisecond time')
    return { site, kinds: [...new Set(entry.kinds)].sort(), ...(entry.until !== undefined ? { until: entry.until } : {}) }
  })
}

function readComputer(value, path) {
  if (value === null) return { level: 'background' }
  only(value, path, new Set(['level']))
  if (!LEVELS.includes(value.level)) throw invalid(`${path}.level`, `must be one of ${LEVELS.join(', ')}`)
  return { level: value.level }
}

function readBot(value, path) {
  only(value, path, BOT_KEYS)
  const bot = {}
  if (value.id !== undefined) bot.id = string(value.id, `${path}.id`, { max: 200, allowEmpty: false })
  if (value.name !== undefined) {
    const name = string(value.name, `${path}.name`, { max: 40, allowEmpty: false }).trim()
    const problem = nameProblem(name)
    if (problem !== undefined) throw invalid(`${path}.name`, problem)
    bot.name = name
  } else if (value.id === undefined) {
    // An entry with an id is a Bot the file changes, and its name may stay as it is.
    throw invalid(`${path}.name`, 'a new Bot needs a name')
  }
  if (value.role !== undefined) bot.role = string(value.role, `${path}.role`, { max: 24 }).trim()
  if (value.instructions !== undefined) bot.instructions = string(value.instructions, `${path}.instructions`)
  if (value.color !== undefined) {
    if (value.color === null) bot.color = null
    else if (typeof value.color !== 'string' || ![...COLORS, ...EXTRA_COLORS].includes(value.color) || !isColor(currentColor(value.color))) throw invalid(`${path}.color`, `must be one of ${[...COLORS, ...EXTRA_COLORS].join(', ')}`)
    else bot.color = value.color
  }
  if (value.avatar !== undefined) bot.avatar = readAvatar(value.avatar, `${path}.avatar`)
  if (value.model !== undefined) bot.model = optionalString(value.model, `${path}.model`, { max: 300, allowEmpty: false })
  if (value.effort !== undefined) bot.effort = optionalString(value.effort, `${path}.effort`, { max: 100, allowEmpty: false })
  if (value.workDir !== undefined) bot.workDir = optionalString(value.workDir, `${path}.workDir`, { max: 4096, allowEmpty: false })
  if (value.section !== undefined) bot.section = optionalString(value.section, `${path}.section`, { max: 100, allowEmpty: false })
  if (value.permission !== undefined) {
    // A Bot's own preset cannot be cleared: it would silently fall back to DSH's default.
    if (value.permission === null) throw invalid(`${path}.permission`, 'a Bot\'s permission cannot be cleared; name one of the presets')
    bot.permission = string(value.permission, `${path}.permission`, { max: 100, allowEmpty: false })
  }
  for (const key of ['private', 'main', 'pinned', 'hidden']) if (value[key] !== undefined) bot[key] = boolean(value[key], `${path}.${key}`)
  if (value.capabilities !== undefined) {
    if (value.capabilities === null) bot.capabilities = []
    else {
      if (!Array.isArray(value.capabilities)) throw invalid(`${path}.capabilities`, 'must be a list of capability names')
      bot.capabilities = value.capabilities.map((name, index) => string(name, `${path}.capabilities[${index}]`, { max: 32, allowEmpty: false }))
    }
  }
  if (value.skills !== undefined) {
    if (value.skills === null) bot.skills = null
    else {
      if (!Array.isArray(value.skills)) throw invalid(`${path}.skills`, 'must be a list of { name, purpose }')
      if (value.skills.length > SKILL_SHORTLIST_MAX) throw invalid(`${path}.skills`, `keeps at most ${SKILL_SHORTLIST_MAX} skills`)
      bot.skills = value.skills.map((entry, index) => {
        const at = `${path}.skills[${index}]`
        only(entry, at, new Set(['name', 'purpose']))
        return { name: string(entry.name, `${at}.name`, { max: 64, allowEmpty: false }), purpose: string(entry.purpose, `${at}.purpose`, { max: 160, allowEmpty: false }) }
      })
    }
  }
  if (value.computer !== undefined) bot.computer = readComputer(value.computer, `${path}.computer`)
  if (value.browserGrants !== undefined) bot.browserGrants = readGrants(value.browserGrants, `${path}.browserGrants`)
  return bot
}

function readGroup(value, path) {
  only(value, path, GROUP_KEYS)
  const group = {}
  if (value.id !== undefined) group.id = string(value.id, `${path}.id`, { max: 200, allowEmpty: false })
  if (value.name !== undefined) group.name = string(value.name, `${path}.name`, { max: 60, allowEmpty: false }).trim()
  else if (value.id === undefined) throw invalid(`${path}.name`, 'a new group chat needs a name')
  if (value.members !== undefined) {
    if (!Array.isArray(value.members)) throw invalid(`${path}.members`, 'must be a list of Bot ids or names')
    group.members = value.members.map((member, index) => string(member, `${path}.members[${index}]`, { max: 200, allowEmpty: false }))
  }
  if (value.admin !== undefined) group.admin = value.admin === null ? null : string(value.admin, `${path}.admin`, { max: 200, allowEmpty: false })
  if (value.mode !== undefined) {
    if (value.mode !== 'everyone' && value.mode !== 'admin') throw invalid(`${path}.mode`, 'must be everyone or admin')
    group.mode = value.mode
  }
  if (value.notice !== undefined) group.notice = string(value.notice, `${path}.notice`, { max: 2000 })
  if (value.workDir !== undefined) group.workDir = optionalString(value.workDir, `${path}.workDir`, { max: 4096, allowEmpty: false })
  if (value.permission !== undefined) group.permission = optionalString(value.permission, `${path}.permission`, { max: 100, allowEmpty: false })
  if (value.section !== undefined) group.section = optionalString(value.section, `${path}.section`, { max: 100, allowEmpty: false })
  return group
}

export function readManifest(input) {
  only(input, 'spec', MANIFEST_KEYS)
  // A file that names no version is version 1. A newer one is refused, not half read.
  const version = input.version ?? SPEC_VERSION
  if (version !== SPEC_VERSION) throw invalid('spec.version', `is ${version}; this DS Bot reads version ${SPEC_VERSION} only`)
  const sections = input.sections === undefined ? undefined : (() => {
    if (!Array.isArray(input.sections)) throw invalid('spec.sections', 'must be a list')
    return input.sections.map((value, index) => {
      const at = `spec.sections[${index}]`
      only(value, at, SECTION_KEYS)
      const section = {}
      if (value.id !== undefined) section.id = string(value.id, `${at}.id`, { max: 100, allowEmpty: false })
      if (value.name !== undefined) section.name = string(value.name, `${at}.name`, { max: 32, allowEmpty: false }).trim()
      else if (value.id === undefined) throw invalid(`${at}.name`, 'a new section needs a name')
      if (value.color !== undefined) {
        if (value.color === null) section.color = null
        else if (!SECTION_COLORS.includes(value.color)) throw invalid(`${at}.color`, `must be one of ${SECTION_COLORS.join(', ')}`)
        else section.color = value.color
      }
      if (value.collapsed !== undefined) section.collapsed = boolean(value.collapsed, `${at}.collapsed`)
      return section
    })
  })()
  if (input.bots !== undefined && !Array.isArray(input.bots)) throw invalid('spec.bots', 'must be a list of Bots')
  if (input.groups !== undefined && !Array.isArray(input.groups)) throw invalid('spec.groups', 'must be a list of group chats')
  const bots = (input.bots ?? []).map((bot, index) => readBot(bot, `spec.bots[${index}]`))
  const groups = (input.groups ?? []).map((group, index) => readGroup(group, `spec.groups[${index}]`))
  const seen = new Set()
  for (const bot of bots) {
    const key = bot.id ?? `name:${normalize(bot.name)}`
    if (seen.has(key)) throw invalid('spec.bots', `${bot.name ?? bot.id} is listed twice`)
    seen.add(key)
  }
  const seenGroups = new Set()
  for (const group of groups) {
    const key = group.id ?? `name:${normalize(group.name)}`
    if (seenGroups.has(key)) throw invalid('spec.groups', `${group.name ?? group.id} is listed twice`)
    seenGroups.add(key)
  }
  return { version, ...(sections === undefined ? {} : { sections }), bots, groups }
}

const sectionNameOf = (state, sectionId) => (state.sections ?? []).find(section => section.id === sectionId)?.name
const stable = value => (Array.isArray(value)
  ? value.map(stable)
  : plain(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value)
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b))

// A Bot as a spec entry: every configuration field it holds, nothing it runs with.
export function botSpecOf(rt, bot) {
  const section = sectionNameOf(rt.state, bot.sectionId)
  const level = bot.computer?.level
  return {
    id: bot.id,
    name: bot.name,
    ...(bot.role ? { role: bot.role } : {}),
    ...(bot.color ? { color: bot.color } : {}),
    ...(bot.avatar?.shape || bot.avatar?.image ? { avatar: { ...bot.avatar } } : {}),
    ...(bot.instructions ? { instructions: bot.instructions } : {}),
    ...(bot.model ? { model: bot.model } : {}),
    ...(bot.effort ? { effort: bot.effort } : {}),
    ...(bot.workDir ? { workDir: bot.workDir } : {}),
    ...(section ? { section } : {}),
    ...(bot.permission ? { permission: bot.permission } : {}),
    ...(bot.private === true ? { private: true } : {}),
    ...(rt.isMain(bot.id) ? { main: true } : {}),
    ...(bot.pinned === true ? { pinned: true } : {}),
    ...(bot.hidden === true ? { hidden: true } : {}),
    ...(bot.capabilities?.length > 0 ? { capabilities: [...bot.capabilities].sort() } : {}),
    ...(bot.skillShortlist?.length > 0 ? { skills: bot.skillShortlist.map(skill => ({ name: skill.name, purpose: skill.purpose })) } : {}),
    ...(level !== undefined && level !== 'background' ? { computer: { level } } : {}),
    ...(bot.browserGrants?.length > 0 ? { browserGrants: bot.browserGrants.map(grant => ({ site: grant.site, kinds: [...grant.kinds].sort(), ...(grant.until !== undefined ? { until: grant.until } : {}) })) } : {}),
  }
}

export function groupSpecOf(rt, room) {
  const section = sectionNameOf(rt.state, room.sectionId)
  return {
    id: room.id,
    // An unnamed group follows its members' names; exporting a name would freeze it.
    ...(room.named === true ? { name: room.name } : {}),
    members: [...room.members],
    admin: room.admin ?? null,
    mode: room.mode ?? 'admin',
    ...(room.notice ? { notice: room.notice } : {}),
    ...(room.workDir ? { workDir: room.workDir } : {}),
    ...(room.permission ? { permission: room.permission } : {}),
    ...(section ? { section } : {}),
  }
}

export function exportManifest(rt) {
  return {
    version: SPEC_VERSION,
    sections: (rt.state.sections ?? []).map(section => ({
      id: section.id,
      name: section.name,
      ...(section.color ? { color: section.color } : {}),
      ...(section.collapsed ? { collapsed: true } : {}),
    })),
    bots: Object.values(rt.state.bots).map(bot => botSpecOf(rt, bot)),
    groups: Object.values(rt.state.rooms).map(room => groupSpecOf(rt, room)),
  }
}

// Absent and cleared are the same on disk; a diff reports neither as the other.
const normalized = value => (value === undefined ? null : value)
// Flags default to false, so "absent" and "false" are also the same.
const flag = value => (value === undefined ? null : value === true ? true : null)
const diff = (from, to, field, changes) => {
  if (same(normalized(from), normalized(to))) return
  changes.push({ field, from: normalized(from), to: normalized(to) })
}

const capabilitiesOf = bot => (bot?.capabilities?.length > 0 ? [...bot.capabilities].sort() : [])
const skillsOf = bot => (bot?.skillShortlist?.length > 0 ? bot.skillShortlist : null)

function botChanges(rt, desired, current) {
  const changes = []
  for (const field of ['name', 'role', 'instructions', 'color', 'avatar', 'model', 'effort', 'workDir', 'permission']) {
    if (desired[field] !== undefined) diff(current?.[field], desired[field], field, changes)
  }
  for (const field of ['private', 'pinned', 'hidden']) {
    if (desired[field] !== undefined) diff(flag(current?.[field]), flag(desired[field]), field, changes)
  }
  if (desired.section !== undefined) diff(sectionNameOf(rt.state, current?.sectionId), desired.section, 'section', changes)
  if (desired.main !== undefined) diff(current === undefined ? null : rt.isMain(current.id), desired.main === true ? true : null, 'main', changes)
  if (desired.capabilities !== undefined) diff(capabilitiesOf(current), desired.capabilities, 'capabilities', changes)
  if (desired.skills !== undefined) diff(skillsOf(current), desired.skills, 'skills', changes)
  if (desired.computer !== undefined) diff(current?.computer?.level ?? 'background', desired.computer.level, 'computer.level', changes)
  if (desired.browserGrants !== undefined) diff(current?.browserGrants?.length > 0 ? current.browserGrants : null, desired.browserGrants, 'browserGrants', changes)
  return changes
}

// The group a spec entry names: by id, else by its exact name (named or taken from its
// members, which is how `room.name` reads either way).
const findGroup = (rt, spec) => {
  const byId = spec.id !== undefined ? rt.roomOf(spec.id) : undefined
  if (byId !== undefined) return byId
  if (spec.name === undefined) return undefined
  const wanted = normalize(spec.name)
  return Object.values(rt.state.rooms).find(room => normalize(room.name) === wanted)
}

function groupChanges(rt, desired, current) {
  const changes = []
  for (const field of ['name', 'mode', 'notice', 'workDir', 'permission']) {
    if (desired[field] !== undefined) diff(current?.[field], desired[field], field, changes)
  }
  if (desired.members !== undefined) diff(current?.members, desired.members, 'members', changes)
  if (desired.admin !== undefined) diff(current?.admin ?? null, desired.admin, 'admin', changes)
  if (desired.section !== undefined) diff(sectionNameOf(rt.state, current?.sectionId), desired.section, 'section', changes)
  return changes
}

// Everything one entry asks for, resolved against the team, with no write yet. Each
// refusal names the field, so a client can point at it instead of printing a sentence.
async function resolveBot(rt, spec, path, current, { sectionNames, grouped }) {
  const desired = { ...spec }
  if (desired.model !== undefined && desired.model !== null) {
    desired.model = await rt.resolveModel(desired.model).catch(error => { throw invalid(`${path}.model`, error.message) })
  }
  const modelForEffort = desired.model !== undefined ? desired.model : current?.model ?? current?.appliedModel
  if (desired.effort !== undefined && desired.effort !== null) {
    if (modelForEffort === undefined || modelForEffort === null) throw invalid(`${path}.effort`, 'needs a model to resolve against')
    desired.effort = await rt.resolveEffort(modelForEffort, desired.effort).catch(error => { throw invalid(`${path}.effort`, error.message) })
    if (desired.effort === undefined) throw invalid(`${path}.effort`, `is not a thinking level of ${modelForEffort}`)
  }
  if (desired.workDir !== undefined && desired.workDir !== null) {
    desired.workDir = await rt.cleanWorkDir(desired.workDir).catch(error => { throw invalid(`${path}.workDir`, error.message) })
    // The team workspace is stored as no folder at all.
    if (desired.workDir === undefined) desired.workDir = null
  }
  if (desired.section !== undefined && desired.section !== null) {
    const byId = (rt.state.sections ?? []).find(section => section.id === desired.section)
    if (byId !== undefined) desired.section = byId.name
    else if (!sectionNames.has(normalize(desired.section))) throw invalid(`${path}.section`, `no section named ${desired.section}; declare it under sections`)
    // The first Main Bot is the sidebar's own tile and holds no section; asking for one
    // on it would silently do nothing.
    if (current?.id === rt.state.mainBotIds[0] && desired.main !== false) throw invalid(`${path}.section`, 'the first Main Bot is the sidebar tile and holds no section')
  }
  if (desired.permission !== undefined) {
    const catalog = rt.permissionCatalog?.()
    if (catalog === undefined) throw invalid(`${path}.permission`, 'permissions are not available in this DeepSeek Harness')
    if (!catalog.options.some(option => option.value === desired.permission)) throw invalid(`${path}.permission`, `must be one of ${catalog.options.map(option => option.value).join(', ')}`)
  }
  if (desired.capabilities !== undefined) {
    const items = rt.state.capabilities?.items ?? {}
    for (const name of desired.capabilities) if (!own(items, name)) throw invalid(`${path}.capabilities`, `no capability named ${name}`)
    desired.capabilities = [...new Set(desired.capabilities)].sort()
  }
  if (desired.skills !== undefined && desired.skills !== null) {
    await rt.validateSkillShortlist?.(desired.skills, { botId: current?.id, cwd: desired.workDir ?? current?.workDir })
      .catch(error => { throw invalid(`${path}.skills`, error.message) })
  }
  // A Main Bot cannot be private, a private Bot cannot stay in a group, and the team
  // keeps at least one Main Bot. The same file can ask for both, so refuse up front
  // rather than half apply.
  const makesPrivate = desired.private === true || (current?.private === true && desired.private !== false)
  if (desired.main === true && makesPrivate) throw invalid(path, 'a Main Bot cannot be private')
  if (makesPrivate && current !== undefined && rt.isMain(current.id)) throw invalid(`${path}.private`, `${current.name} is a Main Bot, so it cannot be private`)
  if (makesPrivate && current !== undefined && grouped(current)) {
    throw invalid(`${path}.private`, `${current.name} is in a group chat, where every member reads what is said; drop it from the group in the same file first`)
  }
  if (desired.main === false && rt.isMain(current?.id) && rt.state.mainBotIds.length === 1) {
    throw invalid(`${path}.main`, 'the team needs at least one Main Bot')
  }
  return desired
}

// The plan: what each entry would create or change, checked, with nothing written.
// An entry finds its Bot or group by id, or by the name it has now; applying the same
// file twice therefore converges instead of making a second Bot with that name.
export async function plan(rt, input) {
  const manifest = readManifest(input)
  const declaredSections = manifest.sections ?? []
  const sectionNames = new Set([
    ...(rt.state.sections ?? []).map(section => normalize(section.name)),
    ...declaredSections.map(section => normalize(section.name ?? '')),
  ])
  // Whether a Bot is still in a group once this file is applied: a group the file lists
  // with members that leave the Bot out removes it; every other group keeps it.
  const groupedAfter = (bot) => {
    const rooms = Object.values(rt.state.rooms).filter(room => room.members.includes(bot.id))
    return rooms.some((room) => {
      const entry = manifest.groups.find(group => (group.id !== undefined && group.id === room.id)
        || (group.name !== undefined && normalize(group.name) === normalize(room.name)))
      if (entry?.members === undefined) return true
      return entry.members.some((ref) => {
        const named = rt.botOf(ref) ?? rt.findBot(ref)
        return named !== undefined ? named.id === bot.id : normalize(ref) === normalize(bot.name)
      })
    })
  }
  const bots = []
  for (const [index, raw] of manifest.bots.entries()) {
    const path = `spec.bots[${index}]`
    const current = raw.id !== undefined ? rt.botOf(raw.id) : raw.name !== undefined ? rt.findBot(raw.name) : undefined
    if (raw.id !== undefined && current === undefined) throw invalid(`${path}.id`, `no Bot has id ${raw.id}`)
    // A Bot is found by id, or by the name it has now: applying the same file again
    // changes nothing and creates no second Bot.
    const desired = await resolveBot(rt, raw, path, current, { sectionNames, grouped: groupedAfter })
    bots.push({ id: current?.id, name: desired.name ?? current?.name, action: current === undefined ? 'create' : 'update', changes: botChanges(rt, desired, current), desired })
  }
  const memberOf = (ref, path) => {
    const byId = rt.botOf(ref)
    if (byId !== undefined) return byId.id
    const created = bots.find(entry => entry.action === 'create' && normalize(entry.name) === normalize(ref))
    if (created !== undefined) return `new:${created.name}`
    const found = rt.findBot(ref)
    if (found !== undefined) return found.id
    throw invalid(path, `no Bot named ${ref}`)
  }
  const groups = []
  for (const [index, raw] of manifest.groups.entries()) {
    const path = `spec.groups[${index}]`
    const current = findGroup(rt, raw)
    if (raw.id !== undefined && current === undefined) throw invalid(`${path}.id`, `no group chat has id ${raw.id}`)
    const desired = {
      ...raw,
      ...(raw.members === undefined ? {} : { members: raw.members.map((ref, at) => memberOf(ref, `${path}.members[${at}]`)) }),
      ...(raw.admin === undefined || raw.admin === null ? {} : { admin: memberOf(raw.admin, `${path}.admin`) }),
    }
    if (desired.section !== undefined && desired.section !== null) {
      const byId = (rt.state.sections ?? []).find(section => section.id === desired.section)
      if (byId !== undefined) desired.section = byId.name
      else if (!sectionNames.has(normalize(desired.section))) throw invalid(`${path}.section`, `no section named ${desired.section}; declare it under sections`)
    }
    if (desired.permission !== undefined && desired.permission !== null) {
      const catalog = rt.permissionCatalog?.()
      if (catalog === undefined) throw invalid(`${path}.permission`, 'permissions are not available in this DeepSeek Harness')
      if (!catalog.options.some(option => option.value === desired.permission)) throw invalid(`${path}.permission`, `must be one of ${catalog.options.map(option => option.value).join(', ')}`)
    }
    if (desired.workDir !== undefined && desired.workDir !== null) {
      desired.workDir = await rt.cleanWorkDir(desired.workDir).catch(error => { throw invalid(`${path}.workDir`, error.message) })
      if (desired.workDir === undefined) desired.workDir = null
    }
    if (desired.admin !== undefined && desired.admin !== null && desired.members !== undefined && !desired.members.includes(desired.admin)) {
      throw invalid(`${path}.admin`, 'the admin must be a member of the group')
    }
    groups.push({ id: current?.id, name: desired.name ?? current?.name, action: current === undefined ? 'create' : 'update', changes: groupChanges(rt, desired, current), desired })
  }
  return { version: manifest.version, sections: declaredSections, bots, groups }
}

const patchOf = (desired, fields) => Object.fromEntries(fields.filter(field => desired[field] !== undefined).map(field => [field, desired[field]]))

// Applies the plan through the same setters the settings UI uses. Order matters:
// sections first (a Bot may name one the same file declares), then every Bot and group
// change except making a Bot private, then the private flags, because one file can take
// a Bot out of a group and make it private. A failure stops at the entry that caused it
// and names it; entries before it stay applied, and the next apply converges from there.
async function write(rt, planned) {
  for (const section of planned.sections) {
    const known = (rt.state.sections ?? []).find(entry => (section.id !== undefined && entry.id === section.id) || (section.name !== undefined && normalize(entry.name) === normalize(section.name)))
    const patch = {
      ...(section.name !== undefined ? { name: section.name } : {}),
      ...(section.color !== undefined ? { color: section.color } : {}),
      ...(section.collapsed !== undefined ? { collapsed: section.collapsed } : {}),
    }
    await rt.saveSection(known === undefined ? patch : { id: known.id, ...patch })
  }
  const idOf = new Map()
  const privacy = []
  for (const entry of planned.bots) {
    const desired = entry.desired
    if (entry.action === 'create') {
      const bot = await rt.createBot({
        name: desired.name,
        role: desired.role ?? '',
        instructions: desired.instructions ?? '',
        ...(desired.color ? { color: desired.color } : {}),
        ...(desired.avatar !== undefined && desired.avatar !== null ? { avatar: desired.avatar } : {}),
        ...(desired.model ? { model: desired.model } : {}),
        ...(desired.effort ? { effort: desired.effort } : {}),
        ...(desired.workDir ? { workDir: desired.workDir } : {}),
        ...(desired.section ? { section: desired.section } : {}),
        ...(desired.skills !== undefined && desired.skills !== null ? { skillShortlist: desired.skills } : {}),
      })
      entry.id = bot.id
      idOf.set(entry.name, bot.id)
      // createBot takes everything but these two, which follow its own checks.
      const rest = patchOf(desired, ['permission', 'browserGrants'])
      if (Object.keys(rest).length > 0) await rt.updateBot(bot.id, rest)
    } else if (entry.changes.length > 0) {
      const patch = patchOf(desired, ['name', 'role', 'instructions', 'color', 'avatar', 'model', 'effort', 'workDir', 'section', 'permission', 'browserGrants'])
      if (desired.private === false) patch.private = false
      if (desired.skills !== undefined) patch.skillShortlist = desired.skills
      if (Object.keys(patch).length > 0) {
        // A model that moves the Bot between DS Bot's own models and a local CLI is a
        // decision only the user makes in the settings; an apply is the user speaking.
        const engineMoves = patch.model !== undefined && rt.engineOf?.(patch.model) !== rt.engineOfBot?.(rt.botOf(entry.id))
        await rt.updateBot(entry.id, { ...patch, ...(engineMoves ? { changeEngine: true } : {}) })
      }
    }
    if (desired.capabilities !== undefined) {
      const have = new Set(rt.botOf(entry.id)?.capabilities ?? [])
      for (const name of desired.capabilities) if (!have.has(name)) await rt.capabilityEndpoint('bot-capability', { botId: entry.id, name, attached: true })
      for (const name of have) if (!desired.capabilities.includes(name)) await rt.capabilityEndpoint('bot-capability', { botId: entry.id, name, attached: false })
    }
    if (desired.computer !== undefined) {
      const level = rt.botOf(entry.id)?.computer?.level ?? 'background'
      if (level !== desired.computer.level) await rt.computerEndpoint('set-level', { botId: entry.id, level: desired.computer.level })
    }
    if (desired.pinned !== undefined || desired.hidden !== undefined) {
      await rt.setFlags(entry.id, {
        ...(desired.pinned !== undefined ? { pinned: desired.pinned } : {}),
        ...(desired.hidden !== undefined ? { hidden: desired.hidden } : {}),
      })
    }
    if (desired.main !== undefined && rt.isMain(entry.id) !== desired.main) await rt.setMain(entry.id, desired.main)
    if (desired.private === true) privacy.push(entry.id)
  }
  const memberId = ref => (typeof ref === 'string' && ref.startsWith('new:') ? idOf.get(ref.slice(4)) : ref)
  for (const entry of planned.groups) {
    const desired = entry.desired
    const members = desired.members?.map(memberId).filter(member => member !== undefined)
    if (entry.action === 'create') {
      const room = await rt.createRoom({
        members: members ?? [],
        name: desired.name,
        ...(desired.notice !== undefined ? { notice: desired.notice } : {}),
        ...(desired.mode !== undefined ? { mode: desired.mode } : {}),
        ...(desired.admin !== undefined && desired.admin !== null ? { admin: memberId(desired.admin) } : {}),
        ...(desired.section !== undefined && desired.section !== null ? { section: desired.section } : {}),
      })
      entry.id = room.id
      const rest = {
        ...(desired.workDir !== undefined ? { workDir: desired.workDir ?? '' } : {}),
        ...(desired.permission !== undefined ? { permission: desired.permission } : {}),
      }
      if (Object.keys(rest).length > 0) await rt.updateRoom(room.id, rest)
    } else if (entry.changes.length > 0) {
      await rt.updateRoom(entry.id, {
        ...(desired.name !== undefined ? { name: desired.name } : {}),
        ...(desired.notice !== undefined ? { notice: desired.notice } : {}),
        ...(desired.mode !== undefined ? { mode: desired.mode } : {}),
        ...(members !== undefined ? { members } : {}),
        ...(desired.admin !== undefined ? { admin: desired.admin === null ? null : memberId(desired.admin) } : {}),
        ...(desired.workDir !== undefined ? { workDir: desired.workDir ?? '' } : {}),
        ...(desired.permission !== undefined ? { permission: desired.permission } : {}),
        ...(desired.section !== undefined ? { section: desired.section } : {}),
      })
    }
  }
  // Last: one file can take a Bot out of a group and make it private.
  for (const id of privacy) if (rt.botOf(id)?.private !== true) await rt.updateBot(id, { private: true })
}

// `dryRun` answers the plan without writing: what would be created, what would change.
export async function apply(rt, input, { dryRun = false } = {}) {
  await rt.load()
  const readOnly = rt.readOnly()
  if (readOnly !== undefined) throw Object.assign(new Error(readOnly), { code: 'bot/read-only' })
  const planned = await plan(rt, input)
  const changed = [...planned.bots, ...planned.groups].some(entry => entry.action === 'create' || entry.changes.length > 0)
  if (!dryRun && changed) await write(rt, planned)
  const report = entry => ({ id: entry.id ?? null, name: entry.name ?? null, action: entry.action, changes: entry.changes })
  return { version: planned.version, dryRun, changed, bots: planned.bots.map(report), groups: planned.groups.map(report) }
}

// The same manifest as one JSON text, the form an export is written in.
export const exportText = rt => `${JSON.stringify(exportManifest(rt), null, 2)}\n`

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
})

const statusOf = (code) => {
  if (code === 'bot/invalid') return 400
  if (code === 'bot/not-found') return 404
  if (code === 'bot/read-only') return 409
  if (code === 'bot/stale') return 409
  return 422
}

// One answer shape for an HTTP client: { ok, value } or { ok, error } with the field the
// refusal names, so a client can point at it instead of printing a sentence.
export function failureOf(error) {
  const code = typeof error?.code === 'string' && error.code.startsWith('bot/') ? error.code : 'bot/refused'
  return { status: statusOf(code), body: { ok: false, error: { code, message: error?.message ?? String(error), ...(error?.path !== undefined ? { path: error.path } : {}) } } }
}

export function install(rt) {
  const { ctx } = rt
  rt.botSpecExport = () => exportManifest(rt)
  rt.botSpecExportText = () => exportText(rt)
  rt.botSpecApply = (input, options) => apply(rt, input, options)
  rt.botSpecEndpoint = async (endpoint, body = {}) => {
    await rt.load()
    if (endpoint === 'bot-spec') return exportManifest(rt)
    // Validate and diff are one answer: the plan a validate shows is the plan an apply runs.
    if (endpoint === 'bot-spec-validate') return apply(rt, body.spec ?? body, { dryRun: true })
    if (endpoint === 'bot-spec-apply') return apply(rt, body.spec ?? body, { dryRun: false })
    throw new Error(`Unknown endpoint ${endpoint}`)
  }

  // The same manifest over plain HTTP, for a client that is not the browser page. The
  // route sits under /api beside api/bot, so it carries the same authentication: a
  // browser session cookie, or an API operator published from DSH's /connect. DS Bot
  // adds no second credential of its own.
  ctx.effect(() => ctx.connection.fetch.register({
    path: SPEC_ROUTE,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        await rt.load()
        if (request.method === 'GET') return json(200, { ok: true, value: exportManifest(rt) })
        let body
        try { body = await request.json() } catch { return json(400, { ok: false, error: { code: 'bot/invalid', message: 'The body is not JSON' } }) }
        const manifest = plain(body) && body.spec !== undefined ? body.spec : body
        const dryRun = (plain(body) && body.dryRun === true) || new URL(request.url).searchParams.get('dryRun') === '1'
        const value = await apply(rt, manifest, { dryRun })
        return json(200, { ok: true, value })
      } catch (error) {
        const { status, body } = failureOf(error)
        return json(status, body)
      }
    },
  }), 'ds-bot: bot spec route')
}
