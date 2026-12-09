// The overview skill: one bundled, read-only skill every Bot can load on demand.
// The body is static; the team snapshot after it is generated per viewer on every
// load, so it cannot go stale and costs nothing until a Bot asks for it.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tierOf } from '../shared/left-column.js'
import { MODULES } from '../features/workbench/host/modules.js'

export const OVERVIEW_SKILL = 'anbot-overview'
export const SNAPSHOT_MAX_CHARS = 6000
export const SNAPSHOT_MAX_LINES = 60
export const SNAPSHOT_STALE_MINUTES = 10

const PROVIDER = 'anbot-overview'
const SKILLS = join(dirname(fileURLToPath(import.meta.url)), 'skills')
const LOCATOR = join(SKILLS, OVERVIEW_SKILL, 'SKILL.md')
const HEADING = '## Current team (generated when you loaded this)'
const TOOL_NAMES_MAX = 24
const BOTS_IN_GROUPS_MAX = 6
const TICKETS_MAX = 5

function readSkill(locator = LOCATOR) {
  const raw = readFileSync(locator, 'utf8')
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  const description = /^description:\s*(.+)$/mu.exec(frontmatter?.[1] ?? '')?.[1]?.trim()
  if (!description) throw new Error(`${PROVIDER}: ${locator} has no description`)
  return { description, content: raw.slice(frontmatter[0].length).trim() }
}

function candidate() {
  const directory = join(SKILLS, OVERVIEW_SKILL)
  const { description } = readSkill()
  return {
    name: OVERVIEW_SKILL,
    description,
    invocation: { modelInvocable: true, userInvocable: true },
    provider: PROVIDER,
    source: 'bundled',
    rank: 550,
    resourceBase: { kind: 'directory', path: directory.split(sep).join('/') },
    locator: LOCATOR,
  }
}

const oneLine = value => String(value ?? '').replace(/\s+/gu, ' ').trim()
const clipped = (value, max) => {
  const text = oneLine(value)
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
// Only the last path segment reaches the snapshot; a directory name is enough to tell
// folders apart and a full path is never needed. A path starts after any punctuation
// (CJK included) or space, may contain spaces, and a relative path counts with two or
// more separators and an ASCII name. A slash between letters is prose, not a path.
const folderName = (value) => {
  const text = oneLine(value).replace(/[\\/]+$/u, '')
  return oneLine(text.split(/[\\/]/u).pop() ?? '')
}
const TOKEN_CHAR = /[\p{L}\p{N}_.~\\/-]/u
const ASCII_NAME = /[A-Za-z0-9]/u
const PATH_STOP = /[\u2018-\u201f\u2026\u3000-\u303f\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f"'`<>()[\]{},;|:]/u
const DRIVE_PREFIX = /^[A-Za-z]:[\\/]/u
const separators = text => (text.match(/[\\/]/gu) ?? []).length

function pathEnd(text, start) {
  let index = start
  while (index < text.length) {
    const char = text[index]
    if (PATH_STOP.test(char)) break
    if (char === ' ') {
      let next = index
      while (text[next] === ' ') next += 1
      if (text[next] === '/' || text[next] === '\\') break
    }
    index += 1
  }
  return index
}

function tokenEnd(text, start) {
  let index = start
  while (index < text.length && text[index] !== ' ' && !PATH_STOP.test(text[index])) index += 1
  return index
}

function redactPaths(text) {
  let output = ''
  let index = 0
  while (index < text.length) {
    const boundary = index === 0 || !TOKEN_CHAR.test(text[index - 1])
    if (boundary && text[index] === '~' && text[index + 1] === '/') {
      const end = pathEnd(text, index)
      output += folderName(text.slice(index, end)) || '[path]'
      index = end
      continue
    }
    if (boundary && DRIVE_PREFIX.test(text.slice(index, index + 3))) {
      const end = pathEnd(text, index + 3)
      output += folderName(text.slice(index, end)) || '[path]'
      index = end
      continue
    }
    if (boundary && text[index] === '/' && text[index + 1] !== '/' && text[index + 1] !== ' ') {
      const end = pathEnd(text, index + 1)
      if (end > index + 1) {
        output += folderName(text.slice(index, end)) || '[path]'
        index = end
        continue
      }
    }
    if (boundary && text[index] !== '/' && text[index] !== '\\' && text[index] !== '~') {
      const end = tokenEnd(text, index)
      const token = text.slice(index, end)
      if (separators(token) >= 2 && ASCII_NAME.test(token)) {
        output += folderName(token) || '[path]'
        index = end
        continue
      }
    }
    output += text[index]
    index += 1
  }
  return output
}
const safeText = value => redactPaths(oneLine(value))
const shownText = (value, max) => clipped(safeText(value), max)
const listNames = (value) => (Array.isArray(value) ? value.map(entry => safeText(entry?.name ?? entry)).filter(Boolean) : [])
const stamp = at => (Number.isFinite(at) ? new Date(at).toISOString() : undefined)

function botsSorted(state) {
  return Object.values(state.bots ?? {})
    .filter(bot => bot !== null && typeof bot === 'object' && typeof bot.id === 'string')
    .sort((left, right) => {
      const tier = bot => (tierOf(state, bot.id) === 'anbot' ? 0 : tierOf(state, bot.id) === 'lead' ? 1 : 2)
      return tier(left) - tier(right) || oneLine(left.name).localeCompare(oneLine(right.name))
    })
}

function roomsFor(rt, viewer) {
  const rooms = Object.values(rt.state?.rooms ?? {}).filter(room => room !== null && typeof room === 'object')
  if (viewer?.bot === undefined) return []
  return rt.isMain?.(viewer.bot.id) === true
    ? rooms
    : rooms.filter(room => Array.isArray(room.members) && room.members.includes(viewer.bot.id))
}

// The Bot a skill load speaks for: the Session itself, or the Bot whose run started a
// workflow member Session. A member has no tier of its own and no `tier` field exists.
async function viewerOf(rt, options) {
  let session = options?.scope?.session
  const seen = new Set()
  while (session !== undefined && typeof session.id === 'string' && !seen.has(session.id)) {
    seen.add(session.id)
    const bot = rt.botOf?.(rt.selfOf?.(session.id))
    if (bot !== undefined) return { bot, sessionId: session.id }
    const parent = session.header?.parentSession
    if (typeof parent !== 'string') return { bot: undefined, sessionId: session.id }
    let agent
    try { agent = await rt.resolveAgent?.(parent) } catch { agent = undefined }
    session = agent?.session
  }
  return { bot: undefined, sessionId: session?.id }
}

function nowOf(rt, bot) {
  if ((rt.approvalsView?.() ?? []).some(approval => approval.botId === bot.id)) return 'waiting for approval'
  const sessions = [rt.chatOf?.(bot.id), ...(rt.groupSessionsOf?.(bot.id) ?? [])].filter(Boolean)
  for (const sessionId of sessions) {
    const doing = rt.doingOf?.(sessionId)
    if (typeof doing?.tool === 'string' && doing.tool !== '') return `working: ${shownText(doing.tool, 40)}`
    if (rt.live?.get?.(sessionId)?.turn !== undefined) return 'working'
  }
  return 'idle'
}

function botLine(rt, viewer, bot, state) {
  const tier = tierOf(state, bot.id)
  if (bot.private === true && viewer?.bot?.id !== bot.id) {
    if (viewer?.bot === undefined) return undefined
    return `- ${safeText(bot.name)}: tier ${tier}; private Bot (details hidden; ask a Main Bot)`
  }
  const managers = !rt.isMain?.(bot.id) && Array.isArray(bot.managers)
    ? bot.managers.map(id => safeText(rt.botOf?.(id)?.name)).filter(Boolean)
    : []
  return [
    `- ${safeText(bot.name)}: tier ${tier}; role ${shownText(bot.role, 60) || 'none'}`,
    managers.length > 0 ? `; manager ${managers.join(', ')}` : '',
    `; model ${shownText(bot.appliedModel ?? bot.model, 60) || 'none'}; effort ${shownText(bot.effort, 20) || 'default'}`,
    `; skills ${listNames(bot.skillShortlist).join(', ') || 'none'}`,
    `; folder ${folderName(bot.workDir) || 'none'}; now ${nowOf(rt, bot)}`,
  ].join('')
}

function groupLine(rt, viewer) {
  const rooms = roomsFor(rt, viewer)
  const names = rooms.slice(0, BOTS_IN_GROUPS_MAX).map((room) => {
    const admin = safeText(rt.botOf?.(room.admin)?.name) || 'none'
    const count = Array.isArray(room.members) ? room.members.length : 0
    return `${shownText(room.name, 60) || 'unnamed'} (admin ${admin}, ${count} members)`
  })
  const more = rooms.length > names.length ? `; and ${rooms.length - names.length} more` : ''
  return `- Groups: ${names.join('; ') || 'none'}${more}`
}

function toolLine(rt, viewer) {
  const hidden = rt.hiddenTeamToolsFor?.(viewer?.sessionId) ?? new Set()
  const names = (rt.teamTools ?? []).map(tool => tool.name).filter(name => !hidden.has(name)).map(name => safeText(name)).filter(Boolean).sort()
  const shown = names.slice(0, TOOL_NAMES_MAX)
  const more = names.length > shown.length ? `; and ${names.length - shown.length} more` : ''
  return `- Team tools: ${shown.join(', ') || 'none'}${more}`
}

// The host's cached catalog is not the Agent's own scope: bundled skills, preset
// plugins and capability skills resolve there. Read the viewer's Agent first so the
// list is what this Session can actually load, then fall back to the host view.
async function catalogNames(rt, viewer) {
  const fromView = () => {
    try { return (rt.skillCatalogView?.(viewer?.bot?.id) ?? []).map(skill => safeText(skill.name)).filter(Boolean) } catch { return [] }
  }
  if (viewer?.sessionId === undefined) return fromView()
  try {
    const agent = await rt.resolveAgent?.(viewer.sessionId)
    if (agent === undefined) return fromView()
    const service = agent.ctx?.skills
      ?? rt.ctx?.get?.('agentPresets')?.serviceFor?.(agent, 'skills')
      ?? rt.ctx?.get?.('skills')
    if (typeof service?.list !== 'function') return fromView()
    const listed = await service.list({})
    return (Array.isArray(listed) ? listed : []).map(skill => safeText(skill?.name)).filter(Boolean)
  } catch {
    return fromView()
  }
}

async function skillLine(rt, viewer) {
  const shortlist = listNames(viewer?.bot?.skillShortlist)
  const catalog = [...new Set(await catalogNames(rt, viewer))].sort()
  const shown = catalog.slice(0, TOOL_NAMES_MAX)
  const more = catalog.length > shown.length ? `; and ${catalog.length - shown.length} more` : ''
  return `- Skills: shortlist ${shortlist.join(', ') || 'none'}; catalog ${shown.join(', ') || 'none'}${more}`
}

function capabilityLine(rt) {
  const items = Object.values(rt.state?.capabilities?.items ?? {})
    .filter(item => item !== null && typeof item === 'object' && typeof item.name === 'string')
    .map(item => `${shownText(item.name, 60)} (${shownText(item.kind, 20) || 'unknown'})`)
    .sort()
  const shown = items.slice(0, TOOL_NAMES_MAX)
  const more = items.length > shown.length ? `; and ${items.length - shown.length} more` : ''
  return `- Capabilities: ${shown.join(', ') || 'none'}${more}`
}

function connectorLine(rt) {
  let rows = []
  try { rows = rt.connectorsView?.()?.connectors ?? [] } catch { rows = [] }
  const shown = rows.slice(0, TOOL_NAMES_MAX).map(row => `${shownText(row.name, 60) || shownText(row.id, 60)} (${shownText(row.state, 20) || 'off'})`)
  if (rows.length > shown.length) shown.push(`and ${rows.length - shown.length} more`)
  return `- Connectors: ${shown.join(', ') || 'none'}`
}

function secretLine(rt) {
  let names = []
  try { names = (rt.secretsView?.() ?? []).map(secret => shownText(secret.name, 60)).filter(Boolean) } catch { names = [] }
  const shown = names.slice(0, TOOL_NAMES_MAX)
  const more = names.length > shown.length ? `; and ${names.length - shown.length} more` : ''
  return `- Secret names: ${shown.join(', ') || 'none'}${more} (names only; values stay in the secret store)`
}

function moduleLine(rt) {
  const on = MODULES
    .filter(module => module.plugin !== null && rt.state?.modules?.[module.id]?.on === true)
    .map(module => module.id)
  return `- Modules on: ${on.join(', ') || 'none'}`
}

function approvalLine(viewer, rt) {
  const bot = viewer?.bot
  let mode = shownText(bot?.permission, 20)
  if (mode === '') {
    const room = rt.roomOf?.(viewer?.sessionId)
    mode = shownText(room?.permission, 20)
  }
  return `- Approval mode: ${mode || 'default'}`
}

const DATA_LINE = '- Data: Memory — bot_recall / bot_remember / bot_forget (own, group, team, or a Bot by name); '
  + 'Skill ledger — the Skills page reads skill-ledger, fed by your successful skill loads; '
  + 'Work tickets — delegate_work opens #W…, ask_back / answer_work / cancel_work keep it moving, lead_goal / group_goal bind it to a stage; '
  + 'Sessions — read_own_chat, read_group_chat, task_list and task_read.'

async function memoryFacts(rt, viewer) {
  const empty = { own: 0, team: 0, groups: [], tidyAt: undefined, proposals: 0, available: false }
  if (viewer?.bot === undefined || typeof rt.memoryEndpoint !== 'function') return empty
  let own = 0
  let team = 0
  let tidyAt
  try {
    const panel = await rt.memoryEndpoint('memory-view', { botId: viewer.bot.id })
    const entries = Array.isArray(panel?.entries) ? panel.entries : []
    own = entries.filter(entry => entry.scope === 'own' && entry.expired !== true).length
    team = entries.filter(entry => entry.scope === 'team' && entry.expired !== true).length
    tidyAt = panel?.tidy?.at
  } catch {
    return empty
  }
  const groups = []
  for (const room of roomsFor(rt, viewer).slice(0, BOTS_IN_GROUPS_MAX)) {
    try {
      const panel = await rt.memoryEndpoint('memory-view', { roomId: room.id })
      groups.push({ name: shownText(room.name, 60) || 'unnamed', count: (panel?.entries ?? []).filter(entry => entry.expired !== true).length })
    } catch {
      groups.push({ name: shownText(room.name, 60) || 'unnamed', count: 'unknown' })
    }
  }
  let proposals = 0
  try { proposals = (rt.learningView?.()?.[viewer.bot.id] ?? []).length } catch { proposals = 0 }
  return { own, team, groups, tidyAt, proposals, available: true }
}

function memoryLine(facts) {
  if (!facts.available) return '- Memory: unavailable for this Session; pending proposals unavailable'
  const groups = facts.groups.map(group => `group ${group.name} ${group.count}`).join(', ') || 'group none'
  return `- Memory: own ${facts.own}, team ${facts.team}, ${groups}; last tidy ${stamp(facts.tidyAt) ?? 'never'}; pending proposals ${facts.proposals}`
}

function workLines(rt, viewer) {
  if (viewer?.bot === undefined) return ['- Work: unavailable for this Session']
  const bot = viewer.bot
  const goal = bot.goal !== undefined && bot.goal !== null && typeof bot.goal === 'object'
    ? `${shownText(bot.goal.title, 60) || 'untitled'} (${shownText(bot.goal.status, 20) || 'unknown'})`
    : 'none'
  const works = Object.values(rt.state?.works ?? {})
    .filter(work => work !== null && typeof work === 'object' && (work.from === bot.id || work.to === bot.id))
    .filter(work => ['open', 'need_input', 'paused'].includes(work.state))
  const refs = works.slice(0, TICKETS_MAX).map(work => `#${shownText(work.ref, 20) || shownText(work.id, 20)} ${shownText(work.state, 20)}`)
  const more = works.length > refs.length ? `; and ${works.length - refs.length} more` : ''
  const sessions = [rt.chatOf?.(bot.id), ...(rt.groupSessionsOf?.(bot.id) ?? [])].filter(Boolean)
  let approvals = 0
  try { approvals = (rt.approvalsView?.() ?? []).filter(approval => approval.botId === bot.id).length } catch { approvals = 0 }
  const questions = Object.keys(rt.state?.questions ?? {}).filter(sessionId => sessions.includes(sessionId)).length
  const views = Object.keys(rt.state?.views ?? {}).filter(sessionId => sessions.includes(sessionId)).length
  let unread = 'unavailable'
  try { unread = rt.inbox?.unreadCount?.(bot.id) ?? 'unavailable' } catch { unread = 'unavailable' }
  return [
    `- Goal: ${goal}`,
    `- Work tickets: ${refs.join(', ') || 'none'}${more}`,
    `- Waiting for a decision: ${approvals} approvals, ${questions + views} questions`,
    `- Unread inbox: ${unread}`,
  ]
}

function unknownLines(rt, viewer) {
  const lines = [
    '- Plan prices and upgrades: not connected. The record only names the free, basic and pro tiers; confirm in the Plan page or ask the user.',
    '- Account sign-in: available only when this build ships the account service; confirm in Settings > Account or ask the user.',
    '- Knowledge base: the Notes module has no tool yet; use memory for now. Confirm with a Main Bot.',
  ]
  const bot = viewer?.bot
  if (bot !== undefined && oneLine(bot.appliedModel ?? bot.model) === '') {
    lines.push('- Model: this Bot has none yet; ask a Main Bot or the user to set one in Settings > Models.')
  }
  const tools = (rt.teamTools ?? []).map(tool => tool.name)
  if (!tools.includes('read_browser')) {
    lines.push('- Browser: read_browser is not in this Session; it is only available in the desktop app. Confirm with a Main Bot.')
  }
  return lines
}

function freshnessLine(state, now) {
  const signature = createHash('sha256').update(JSON.stringify([
    state.revision ?? 0,
    state.mainBotIds ?? [],
    Object.keys(state.bots ?? {}),
    Object.keys(state.rooms ?? {}),
  ])).digest('hex')
  return `- Generated ${new Date(now).toISOString()}; signature sha256:${signature.slice(0, 12)}; if this snapshot is more than ${SNAPSHOT_STALE_MINUTES} minutes old, load anbot-overview again before acting.`
}

function assemble(parts, shownBots) {
  const truncated = shownBots < parts.botLines.length
  const moreBots = truncated ? `- … and ${parts.botLines.length - shownBots} more Bots; use list_bots for the rest.` : undefined
  return [
    HEADING,
    '### 1. Me', ...parts.me,
    '### 2. Team', ...parts.botLines.slice(0, shownBots), ...(moreBots === undefined ? [] : [moreBots]), parts.groups,
    '### 3. My equipment', ...parts.equipment,
    '### 4. Work in progress', ...parts.work,
    '### 5. Memory', ...parts.memory,
    '### 6. Not connected or unknown', ...parts.unknown,
    '### 7. Freshness', parts.freshness,
  ].join('\n')
}

function fitSnapshot(parts) {
  for (let shown = parts.botLines.length; shown >= 0; shown -= 1) {
    const text = assemble(parts, shown)
    if (text.length <= SNAPSHOT_MAX_CHARS && text.split('\n').length <= SNAPSHOT_MAX_LINES) return text
  }
  // No Bot line fits: keep every section but hold the optional lines to one each.
  const short = {
    ...parts,
    equipment: parts.equipment.slice(0, 1),
    work: parts.work.slice(0, 1),
    memory: parts.memory.slice(0, 1),
    unknown: parts.unknown.slice(0, 2),
  }
  return assemble(short, 0).slice(0, SNAPSHOT_MAX_CHARS)
}

async function snapshot(rt, options) {
  await rt.load?.()
  const state = rt.state ?? {}
  const viewer = await viewerOf(rt, options)
  const bot = viewer.bot
  const tier = bot === undefined ? 'unknown' : tierOf(state, bot.id)
  const me = bot === undefined
    ? ['- This Session has no Bot profile (for example a workflow member); it sees the team but acts inside the run that started it.']
    : [`- ${safeText(bot.name)}: tier ${tier}; role ${shownText(bot.role, 60) || 'none'}; model ${shownText(bot.appliedModel ?? bot.model, 60) || 'none'}; effort ${shownText(bot.effort, 20) || 'default'}; folder ${folderName(bot.workDir) || 'none'}`]
  const facts = await memoryFacts(rt, viewer)
  const meWithMemory = bot === undefined
    ? me
    : [...me, facts.available
      ? `  memory: own ${facts.own}, team ${facts.team}, ${facts.groups.map(group => `group ${group.name} ${group.count}`).join(', ') || 'group none'}`
      : '  memory: unavailable']
  const botLines = botsSorted(state).map(entry => botLine(rt, viewer, entry, state)).filter(Boolean)
  const parts = {
    me: meWithMemory,
    botLines,
    groups: groupLine(rt, viewer),
    equipment: [
      toolLine(rt, viewer),
      await skillLine(rt, viewer),
      capabilityLine(rt),
      connectorLine(rt),
      secretLine(rt),
      approvalLine(viewer, rt),
      moduleLine(rt),
      DATA_LINE,
    ],
    work: workLines(rt, viewer),
    memory: [memoryLine(facts)],
    unknown: unknownLines(rt, viewer),
    freshness: freshnessLine(state, Date.now()),
  }
  return fitSnapshot(parts)
}

export function overviewProvider(rt) {
  const all = candidate()
  return {
    name: PROVIDER,
    list: () => Promise.resolve([all]),
    async get(item, options) {
      const { description, content } = readSkill(item?.locator ?? LOCATOR)
      return { ...all, description, content: `${content}\n\n${await snapshot(rt, options)}` }
    },
  }
}

export function install(rt) {
  rt.ctx.inject?.({ skills: null }, ctx => ctx.skills.registerProvider(() => overviewProvider(rt)))
}
