// Roster: creating, changing, and deleting Bots and group chats, the Main Bot role, and
// the first Main Bot of a new team.
import { openSessions, retiredTaskSessionIds } from '../../../host/threads.js'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'

import { agentAvatar } from '../../local-agents/shared.js'
import { cleanAvatarImage } from '../../avatars/host.js'
import { userError } from '../../../host/errors.js'
import { ROOM_MAX_MEMBERS, ROOM_MODES, ROOM_NAME_MAX, ROOM_NOTICE_MAX, ROOM_TODO_MAX, ROOM_TODO_TEXT_MAX, SECTION_COLORS, SECTION_NAME_MAX } from '../../../host/constants.js'
import { currentColor, isColor, normalize, unquote } from '../../../host/text.js'
import { fitSkillShortlist, readSkillShortlist, SKILL_SHORTLIST_MAX } from '../../skills/host.js'
import { normalizeSpec, normalizeSpecPatch, orderedSpec } from '../../bot-spec/host.js'
import { cleanBudget } from '../../workflow/host.js'
import { ownedPresetId } from '../../bot-spec/host.js'
import { CAPABILITIES, capabilityFor, presetForCapability } from './capability.js'
import { claimBotProjectWorkspace, isBotProjectWorkspaceDir, prepareBotProjectWorkspace, releaseBotProjectWorkspace } from '../../files/host.js'
import { nameProblem } from '../../../shared/mentions.js'
import { BOT_CATEGORIES, DIRECT_CAP, directCountOf, directStateOfBot } from '../../../shared/left-column.js'
import { botLibrary, botLibraryEntry, isBuiltinPresetId } from '../../../shared/bot-library.js'

const BROWSER_GRANT_KINDS = new Set(['post', 'upload', 'download', 'delete', '*'])
export const API_ACTOR = Symbol('external API')
const API_ROOM_FIELDS = new Set(['name', 'notice', 'mode', 'members', 'add', 'remove', 'avatar'])
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/

const OWN_RULES = 'Where your instructions say otherwise, follow them.'
const writeIn = language => `Write in ${language ?? 'the user\'s language if known; otherwise Chinese'}.`
// How long the first Main Bot's adoption of a model waits for that model to be served. A read
// of the catalog awaits the adoption, so the wait is short; a provider that registers later
// still gets the Bot's model selected by the next sync.
const ADOPT_WAIT_MS = 5000
// A shortlist longer than five is fitted in, not refused. `rt.validateSkillShortlist`
// builds the live catalog and knows which names are capability skills; a host without
// that layer still keeps the five slots, newest first.
async function settleSkillShortlist(rt, list, options) {
  const checked = await rt.validateSkillShortlist?.(list, options)
  if (checked !== undefined) return checked
  const { list: fitted, dropped } = fitSkillShortlist(list)
  if (dropped.length > 0) {
    rt.warn?.('anbot: skill shortlist for %s trimmed to %d; dropped %s', options.label ?? 'a Bot', SKILL_SHORTLIST_MAX, dropped.join(', '))
  }
  return fitted
}
// The first Main Bot's greeting when the user wrote before it had a model that works.
const AFTER_USER = 'You were just set up as the user\'s Main Bot. The user wrote to you before your model could answer; their message above has no answer yet. Answer it now, and say in one short sentence that you run their Bot team.'

function cleanRoomAvatar(input) {
  if (input === undefined || input === null) return input
  return { image: cleanAvatarImage(input.image) }
}

function cleanBrowserGrants(input) {
  if (input === null) return null
  if (!Array.isArray(input) || input.length > 50) throw userError('Browser grants must be an array of at most 50 entries')
  const grants = []
  const seen = new Set()
  for (const entry of input) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw userError('Each browser grant must have a site and kinds')
    }
    const until = entry.until
    if (until !== undefined) {
      if (typeof until !== 'number' || !Number.isFinite(until)) {
        throw userError('Browser grant until must be a future epoch-millisecond timestamp')
      }
      if (until <= Date.now()) continue
    }
    const site = typeof entry.site === 'string' ? entry.site.trim().toLowerCase() : ''
    if (site !== '*' && !HOSTNAME.test(site)) throw userError('Browser grant site must be * or a hostname')
    if (!Array.isArray(entry.kinds) || entry.kinds.length === 0
      || entry.kinds.some(kind => typeof kind !== 'string' || !BROWSER_GRANT_KINDS.has(kind))) {
      throw userError('Browser grant kinds must be a non-empty subset of post, upload, download, delete, *')
    }
    const kinds = [...new Set(entry.kinds)].sort()
    const key = `${site}\0${kinds.join('\0')}\0${until ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    grants.push({ site, kinds, ...(until !== undefined ? { until } : {}) })
  }
  return grants
}

export function install(rt) {
  const { ctx, defaults, state } = rt

  let bootstrapping = null

  // The team folder is Anbot's own: deleted, it is made again before a Session needs it.
  async function keepTeamFolder() {
    const team = rt.teamFolder()
    if (team !== undefined) await mkdir(team, { recursive: true }).catch(error => rt.warn('anbot: team folder %s not made again: %s', team, error))
    return team
  }

  // The team workspace's display title. An earlier build named it 'DS Bot'; the user sees
  // 'Anbot'. Only the title in the workspace registry changes, never a folder or a path.
  const TEAM_WORKSPACE_TITLE = 'Anbot'
  // A title an earlier build wrote is an identity in the user's data, not copy: it stays.
  const LEGACY_WORKSPACE_TITLE = 'DS Bot'
  async function showAnbotTitle(workspace) {
    if (workspace?.title !== LEGACY_WORKSPACE_TITLE || typeof workspace.setTitle !== 'function') return
    await workspace.setTitle(TEAM_WORKSPACE_TITLE).catch(error => rt.warn('anbot: workspace title not changed: %s', error))
  }

  const knownWorkspace = () => state.workspaceId && typeof ctx.workspaceRegistry.get === 'function'
    ? ctx.workspaceRegistry.get(state.workspaceId)
    : undefined

  // A poll refreshes the title and the folder of a workspace the team already has; it
  // never makes one, so an unchanged poll writes nothing. A Session that needs the
  // workspace makes it through ensureWorkspace.
  async function showTeamWorkspace() {
    const known = knownWorkspace()
    if (!known) return
    await showAnbotTitle(known)
    await keepTeamFolder()
  }

  async function ensureWorkspace() {
    if (knownWorkspace()) {
      await showTeamWorkspace()
      return state.workspaceId
    }
    const path = rt.defaultTeamFolder()
    await mkdir(path, { recursive: true })
    const workspace = await ctx.workspaceRegistry.resolveByPath(path) ?? await ctx.workspaceRegistry.create(path, TEAM_WORKSPACE_TITLE)
    await showAnbotTitle(workspace)
    state.workspaceId = workspace.id
    await rt.save()
    return workspace.id
  }

  // Under the PTC preset (DSH Desktop's default) a model may call only run_code, which
  // turns down the group_relay call that a group chat's Session is given. A Session
  // keeps the preset it is made with.
  async function agentPresetChoices() {
    const presets = ctx.get?.('agentPresets')
    if (presets === undefined) return []
    return (await presets.list()).filter(preset => preset.broken === undefined && !ownedPresetId(preset.id))
      .map(({ id, name }) => ({ id, name: name ?? id }))
  }

  async function botPreset(requested) {
    if (requested !== undefined && (typeof requested !== 'string' || requested === '')) throw userError('Choose a DSH Agent preset')
    // A Host without the preset registry cannot validate one; the Session still
    // names it, and a DSH that does serve presets resolves it or refuses to start.
    if (requested !== undefined && ctx.get?.('agentPresets') === undefined) return { agentPreset: requested }
    const choices = await agentPresetChoices()
    if (requested !== undefined && !choices.some(preset => preset.id === requested)) {
      throw userError(`The DSH Agent preset ${requested} is unavailable`)
    }
    const agentPreset = requested ?? choices.find(preset => preset.id === 'standard')?.id
    return agentPreset === undefined ? {} : { agentPreset }
  }

  // `dir` is a working folder outside the team workspace. Such a Session is made by cwd
  // alone, so it joins no DSH workspace and the user's own project lists stay as they are —
  // unless the folder is already registered as a workspace, which it then joins (#710).
  // `bot` is the Bot this Session works for. It is recorded on the Session so a
  // native Session row can name its Bot without the roster; an unowned Session
  // (a room's own) passes none.
  async function createSession(title, { dir, agentPreset, capability, sessionId, cwdOnly = false, bot } = {}) {
    // A Bot's tools run here too; while another dsh holds the team, a new Session would
    // belong to no saved Bot.
    const readOnly = rt.readOnly()
    if (readOnly !== undefined) throw userError(readOnly)
    // A Bot's Sessions always name the shared preset for its capability. The clone
    // path is gone: an old Bot still carries `presetBinding` for its running
    // Sessions, but a new Session never opens one of those ids.
    const requested = agentPreset ?? bot?.agentPreset ?? presetForCapability(capability ?? bot?.capability)
    const preset = await botPreset(requested)
    const usable = dir !== undefined && await rt.isFolder(dir)
    if (dir !== undefined && !usable) rt.warn('anbot: the working folder %s is gone; %s starts in the team workspace', dir, title)
    const isolated = usable && (cwdOnly || isBotProjectWorkspaceDir(rt, dir))
    const known = usable && !isolated ? await ctx.workspaceRegistry.resolveByPath(dir) : undefined
    const place = known !== undefined ? { workspaceId: known.id } : usable ? { cwd: dir } : { workspaceId: await ensureWorkspace() }
    const created = await ctx.sessionController.create({ ...place, ...preset, ...(sessionId === undefined ? {} : { sessionId }) })
    try {
      const agent = await rt.resolveAgent(created.sessionId)
      await ctx.sessionTitle.rename(agent.session, title)
    } catch (error) {
      await ctx.workspaceRegistry.archiveSession(created.sessionId)
        .catch(archiveError => rt.warn('anbot: archiving the Session for %s failed: %s', title, archiveError))
      throw error
    }
    if (bot !== undefined) await rt.markBotSession?.(created.sessionId, bot)
    return created.sessionId
  }

  function cleanAvatar(input, { previousImage, engine } = {}) {
    if (input === null || typeof input !== 'object') return undefined
    const avatar = {}
    if (typeof input.shape === 'string' && /^[a-z][\w-]{0,31}$/.test(input.shape)) avatar.shape = input.shape
    if (input.image != null) {
      // Existing photos may predate raster validation. Keeping the same image isn't an upload.
      const unchanged = typeof input.image === 'string' && input.image === previousImage
      // Compare with the client's fixed badge, not a caller-supplied SVG template.
      const badge = engine !== undefined && typeof input.image === 'string' && input.image.startsWith('data:image/svg+xml;base64,')
        && input.image === agentAvatar(engine)?.image
      avatar.image = unchanged || badge ? input.image : cleanAvatarImage(input.image)
    }
    return Object.keys(avatar).length > 0 ? avatar : undefined
  }

  // A new Bot or group is written only after its Session is made, several awaits after
  // its name was checked. The name is held from the check until the create ends, so a
  // create or rename that runs meanwhile cannot take it too.
  const held = { bot: new Set(), room: new Set() }
  // deleteBot waits for the Bot's memory archive and running turns before removing it
  // from state.bots; while it is on its way out, no group or Bot change treats it as
  // alive, and a second deleteBot does not start.
  const deleting = new Set()
  const botDeleteHooks = []
  const liveBot = id => (deleting.has(id) ? undefined : rt.botOf(id))
  // A Bot's configuration is its own, a Main Bot's, or one of its managers' to change
  // (§10.1). The user (no actor) always may.
  const canConfigureBot = (botId, actorId) => {
    if (actorId === undefined) return true
    const bot = rt.botOf(botId)
    if (bot === undefined) return false
    if (actorId === botId) return true
    if (rt.isMain(actorId)) return true
    return Array.isArray(bot.managers) && bot.managers.includes(actorId)
  }
  const sameManagers = (a, b) => a.length === b.length && a.every((id, index) => id === b[index])
  const cleanManagers = (input) => {
    if (!Array.isArray(input)) throw userError('managers must be an array of Main Bot ids')
    const ids = []
    for (const entry of input) {
      if (typeof entry !== 'string' || entry.trim() === '') throw userError('managers must be an array of Main Bot ids')
      const id = entry.trim()
      const manager = rt.botOf(id)
      if (manager === undefined) throw userError(`Unknown Bot: ${id}`)
      if (!rt.isMain(id)) throw userError(`${manager.name} is not a Main Bot, so it cannot manage a Bot`)
      if (!ids.includes(id)) ids.push(id)
    }
    return ids
  }
  const cleanCategory = (value) => {
    if (!BOT_CATEGORIES.includes(value)) throw userError('Category must be research, thinking or industry')
    return value
  }
  const PROFESSIONAL_PRESET_IDS = botLibrary.map(preset => preset.id)
  const cleanPreset = (value) => {
    if (value === undefined || value === null || value === '') return undefined
    if (typeof value !== 'string') throw userError('Unknown professional preset')
    if (!PROFESSIONAL_PRESET_IDS.includes(value) && rt.libraryEntry?.(value) === undefined) {
      throw userError('Unknown professional preset')
    }
    return value
  }
  // The one seam for a Bot's fixed category (design §10.2): the record's field today,
  // the preset later. Without one it counts as industry, so nothing becomes direct by accident.
  const botCategoryOf = bot => (BOT_CATEGORIES.includes(bot?.category) ? bot.category : 'industry')
  const isHeld = (kind, name) => held[kind].has(normalize(name))
  async function holdName(kind, name, work) {
    const key = normalize(name)
    if (key === '') return work()
    held[kind].add(key)
    try {
      return await work()
    } finally {
      held[kind].delete(key)
    }
  }
  const botNameTaken = name => rt.findBot(name) !== undefined || isHeld('bot', name)

  // The dex number: one more than the highest ever given out. The counter only
  // grows, so a deleted Bot's number is never reused (design §6).
  const nextDexNo = () => {
    let highest = Number.isInteger(state.dexSeq) && state.dexSeq >= 0 ? state.dexSeq : 0
    for (const bot of Object.values(state.bots ?? {})) {
      if (Number.isInteger(bot?.dexNo) && bot.dexNo > highest) highest = bot.dexNo
    }
    state.dexSeq = highest + 1
    return state.dexSeq
  }

  const freshName = (base) => {
    const stem = base.slice(0, 34)
    if (!botNameTaken(stem)) return stem
    let index = 2
    while (botNameTaken(`${stem} ${index}`)) index += 1
    return `${stem} ${index}`
  }

  function cleanSectionName(text, selfId) {
    const next = unquote(text).replace(/\s+/g, ' ').slice(0, SECTION_NAME_MAX)
    if (next === '') throw userError('Enter a section name')
    if ((state.sections ?? []).some(sec => sec.id !== selfId && normalize(sec.name) === normalize(next))) {
      throw userError(`Another section is already called "${next}"`)
    }
    return next
  }

  function freshSectionName(base = 'New section') {
    const stem = unquote(base).replace(/\s+/g, ' ').slice(0, SECTION_NAME_MAX - 4) || 'New section'
    const taken = name => (state.sections ?? []).some(sec => normalize(sec.name) === normalize(name))
    if (!taken(stem)) return stem
    let index = 2
    while (taken(`${stem} ${index}`)) index += 1
    return `${stem} ${index}`
  }

  // Resolves a section by id (`sectionId`) or by name/id (`section`, creating one when
  // a new name is given); `null` or an empty string clears the entry's section.
  function resolveSectionInput({ section, sectionId }, { allowCreate = true } = {}) {
    if (section === undefined && sectionId === undefined) return undefined
    const raw = section !== undefined ? section : sectionId
    if (raw === null || raw === '' || /^(none|null|无|未分组)$/i.test(String(raw).trim())) return null
    const list = (state.sections ??= [])
    const byId = list.find(sec => sec.id === raw)
    if (byId !== undefined) return byId.id
    if (section === undefined) throw userError('Unknown section')
    const byName = list.find(sec => normalize(sec.name) === normalize(raw))
    if (byName !== undefined) return byName.id
    const clean = cleanSectionName(raw)
    if (!allowCreate) return clean
    const created = { id: `sec-${randomUUID().slice(0, 8)}`, name: clean }
    list.push(created)
    return created.id
  }

  // A Bot made when no model it can run on is served holds its greeting until one is;
  // the first Main Bot's is `greet: false`, because its chat opens on a greeting of its own.
  async function createBot(options, actorId) {
    if (actorId === API_ACTOR) options = { ...options, createdBy: 'api:external', main: false }
    // A caller may name only the library entry: the Bot then starts with that entry's
    // default name, in the interface language.
    if (String(options.name ?? '').trim() === '' && options.preset !== undefined) {
      const defaults = rt.libraryDefaults?.(cleanPreset(options.preset))
      if (defaults !== undefined) options = { ...options, name: defaults.name }
    }
    const cleanName = String(options.name ?? '').trim().slice(0, 40)
    const problem = nameProblem(cleanName)
    if (problem !== undefined) throw userError(problem)
    if (botNameTaken(cleanName)) throw userError(`A Bot named ${cleanName} already exists`)
    return holdName('bot', cleanName, () => buildBot(cleanName, options, actorId))
  }

  async function buildBot(cleanName, { role = '', instructions = '', color, brief = '', createdBy, createdVia, main = false, avatar, model, effort, workDir, extraDirs, copyOf, greet = true, section, sectionId, skillShortlist, capability, agentPreset, preset, autoWorkspace = true, spec, category, managers }, actorId) {
    // Read before the Session exists, so a malformed shortlist leaves no half-made Bot.
    let skills = skillShortlist === null ? undefined : readSkillShortlist(skillShortlist)
    // A malformed contract is refused before any Session is made, like the shortlist.
    const contract = normalizeSpec(spec)
    const categoryValue = category === undefined ? undefined : cleanCategory(category)
    const presetValue = cleanPreset(preset)
    const presetEntry = presetValue === undefined ? undefined : botLibraryEntry(presetValue) ?? rt.libraryEntry?.(presetValue)
    const presetDefaults = presetValue === undefined ? undefined : rt.libraryDefaults?.(presetValue)
    // A Bot made from a library entry starts as that entry; fields the caller named win.
    // Skills stay with the caller (the form and create_bot pass the entry's ones), so a
    // entry used on a profile that does not serve a bundled Skill still creates the Bot.
    if (!main && presetEntry !== undefined) {
      if (String(role).trim() === '') role = presetDefaults?.role ?? presetEntry.role ?? ''
      if (String(instructions).trim() === '') instructions = presetEntry.instructions ?? ''
    }
    let managersValue = managers === undefined ? undefined : cleanManagers(managers)
    if (main && categoryValue !== undefined) throw userError('Only a professional Bot has a category')
    if (main && managersValue !== undefined) throw userError('Only a professional Bot has managers')
    if (main && presetValue !== undefined) throw userError('Only a professional Bot has a preset')
    // The user and Anbot name a new Bot's whole managers list; another Main Bot may only
    // name itself. If a lead names no list, the new Bot becomes the lead's own.
    if (!main && actorId !== undefined && actorId !== API_ACTOR && actorId !== state.mainBotIds[0]) {
      if (rt.isMain(actorId)) {
        if (managersValue === undefined) managersValue = [actorId]
        else if (managersValue.length !== 1 || managersValue[0] !== actorId) {
          throw userError('Only the user or Anbot set the whole managers list; a lead may only name itself.')
        }
      } else if (managersValue !== undefined) {
        throw userError('Only the user or Anbot set the whole managers list; a lead may only name itself.')
      }
    }
    // Creating a professional Bot is a write of the Anbot-direct rule: without managers it
    // is counted as direct, and a named list is judged on its new values.
    if (!main) {
      if (managersValue === undefined) {
        if (directCountOf(state) >= DIRECT_CAP) {
          throw userError(`Anbot already leads ${DIRECT_CAP} professional Bots directly. Give ${cleanName} a lead with managers, or free a slot.`)
        }
      } else {
        const after = directStateOfBot({ id: 'new', name: cleanName, managers: managersValue, category: categoryValue }, state.mainBotIds)
        if (after.counted) {
          if (directCountOf(state) + 1 > DIRECT_CAP) {
            throw copyOf === undefined
              ? Object.assign(new Error(`Anbot can lead at most ${DIRECT_CAP} professional Bots directly; this one would be one more. Give it to a lead instead.`), { code: 'bot/direct-cap', details: { reason: 'cap' } })
              : new Error(`Anbot already leads ${DIRECT_CAP} professional Bots directly. Give ${cleanName} a lead with managers, or free a slot.`)
          }
          if (!after.valid) {
            throw Object.assign(new Error(`Anbot only leads research and thinking Bots directly; ${cleanName}'s fixed category is ${after.category}. Give it to a lead instead.`), { code: 'bot/direct-category', details: { reason: 'category' } })
          }
        }
      }
    }
    // The model is fixed at creation, so a later change of the DSH default leaves it alone.
    const modelRef = model ? await rt.resolveModel(model) : await rt.defaultBotModel()
    // An entry's persona is the default look; an explicit photo or shape wins.
    const avatarInput = avatar === undefined && presetEntry?.avatar !== undefined ? { shape: presetEntry.avatar } : avatar
    const cleanAvatarValue = cleanAvatar(avatarInput, { engine: model ? rt.localAgentBadge?.(modelRef) : undefined })
    // A thinking level needs a model to resolve against; with none it would be dropped
    // silently, so the create fails before a Session is made.
    if (effort && modelRef === undefined) throw userError('Pick a model before choosing a thinking level')
    // An explicit level wins; an explicit Default (null) picks the model's own
    // level; an untouched pick inherits the profile default's level.
    const effortId = modelRef === undefined ? undefined
      : effort === null || effort === '' ? undefined
      : (await rt.resolveEffort(modelRef, effort)) ?? await rt.defaultEffort(modelRef)
    const dir = workDir === undefined || workDir === null ? undefined : await rt.cleanWorkDir(workDir)
    const clash = dir === undefined ? undefined : await rt.privateClash(dir)
    if (clash) throw userError(`${dir} is in or around the folder of ${clash.name}, a private Bot, so ${cleanName} cannot work there`)
    const extras = extraDirs === undefined ? [] : await rt.cleanExtraDirs(extraDirs)
    for (const path of extras) {
      const found = await rt.privateClash(path)
      if (found) throw userError(`${path} is in or around the folder of ${found.name}, a private Bot, so ${cleanName} cannot work there`)
    }
    const choseFolder = workDir !== undefined && workDir !== null
    // The picker and the host validate against the same live catalog; a name that is
    // not there is refused instead of being saved as a dead entry. A list longer than
    // five is fitted in instead of refused; the Bot's diagnostics name what went.
    if (skills !== undefined) skills = await settleSkillShortlist(rt, skills, { cwd: dir, label: cleanName })
    if (!main && (section !== undefined || sectionId !== undefined)) resolveSectionInput({ section, sectionId }, { allowCreate: false })
    if (capability !== undefined && !CAPABILITIES.includes(capability)) throw userError('Choose lead, bot, or lite for the Bot')
    if (capability === 'lead' && !main) throw userError('Only a Main Bot has the lead capability')
    const original = rt.botOf(copyOf)
    // A caller may still name the DSH preset it saw in an older picker: its boundary
    // decides the capability, and the Session opens the shared preset instead.
    if (agentPreset !== undefined) await botPreset(agentPreset)
    const capabilityValue = capabilityFor({ requested: capability, agentPreset, base: original?.presetBinding?.base, main })
    const sharedPreset = presetForCapability(capabilityValue)
    await botPreset(sharedPreset)
    let id
    let projectReservation
    try {
      if (!choseFolder && autoWorkspace && typeof ctx.workspaceRegistry.get === 'function') {
        const workspaceId = await ensureWorkspace()
        projectReservation = await prepareBotProjectWorkspace(rt, {
          name: cleanName,
          source: ctx.workspaceRegistry.get(workspaceId)?.path,
        })
      }
      id = await createSession(cleanName, {
        dir: projectReservation?.workingDir ?? dir,
        agentPreset: sharedPreset,
        sessionId: projectReservation?.sessionId,
        cwdOnly: projectReservation !== undefined,
      })
      const claimedProject = projectReservation === undefined ? undefined : claimBotProjectWorkspace(rt, projectReservation, id)
      const resolvedSecId = !main ? resolveSectionInput({ section, sectionId }) : undefined
      // `preset` keeps the old meaning (a built-in professional preset); `presetId` names
      // any library entry, including one the user made from an earlier Bot.
      const builtinPresetValue = isBuiltinPresetId(presetValue) ? presetValue : undefined
      state.bots[id] = {
        id,
        name: cleanName,
        dexNo: nextDexNo(),
        role: String(role).trim().slice(0, 24),
        // A color is only stored when the user picks one; otherwise the id picks it.
        ...(isColor(currentColor(color)) ? { color: currentColor(color) } : {}),
        ...(cleanAvatarValue ? { avatar: cleanAvatarValue } : {}),
        ...(modelRef ? { model: modelRef } : {}),
        ...(effortId ? { effort: effortId } : {}),
        ...(claimedProject ? { workDir: claimedProject.workingDir } : dir ? { workDir: dir } : {}),
        ...(claimedProject ? { projectWorkspace: claimedProject } : {}),
        ...(extras.length > 0 ? { extraDirs: extras } : {}),
        ...(resolvedSecId ? { sectionId: resolvedSecId } : {}),
        ...(categoryValue ? { category: categoryValue } : {}),
        ...(builtinPresetValue === undefined ? {} : { preset: builtinPresetValue }),
        ...(presetValue === undefined ? {} : { presetId: presetValue }),
        ...(managersValue !== undefined && managersValue.length > 0 ? { managers: managersValue } : {}),
        instructions: String(instructions).trim(),
        createdAt: Date.now(),
        createdBy: createdBy ?? null,
        // Where the Bot came from: a draft the user agreed to keeps that fact (#98).
        ...(createdVia === 'proposal' ? { createdVia } : {}),
        capabilities: [],
        capability: capabilityValue,
        agentPreset: sharedPreset,
        ...(skills === undefined ? {} : { skillShortlist: skills }),
        ...(contract === undefined ? {} : { spec: orderedSpec(contract) }),
        packs: [],
      }
      // A Bot made from a professional preset starts with that preset's recipes in its
      // catalog. workflow-runs is installed after this module, so its mount helper is
      // read here, at creation time, never during install.
      const presetMounts = builtinPresetValue === undefined ? [] : rt.workflowPresetMounts?.(builtinPresetValue) ?? []
      if (presetMounts.length > 0) state.bots[id].workflowMounts = presetMounts
      if (main) state.mainBotIds.push(id)
      // The Bot record is complete and its standing known; the Session made above
      // learns whose it is before the Bot greets anyone.
      await rt.markBotSession?.(id, state.bots[id])
      // Every created professional Bot leaves its own library entry, so the library grows
      // with the team. A Main Bot is not a profession and does not.
      if (!main) rt.recordBotLibraryEntry?.(state.bots[id])
      if (main) rt.ensureLeadSkill?.(state.bots[id])
      const creator = createdBy === 'api:external' ? { name: 'The external API' } : rt.botOf(createdBy)
      const language = rt.uiLanguage?.()
      // The kickoff arrives as a user message, so it outranks the Bot's instructions
      // unless it gives way to them, and it names no tool those instructions may rule out.
      const kickoff = main
        ? `You were just set up as the user's Main Bot. Greet the user in one or two short messages: say you will run their Bot team and that they can come to you for anything that needs a decision. Then ask in one short question what they want the team to help with first. ${writeIn(language)}`
        : original
          ? `The user just made you as a copy of ${original.name}: same job, fresh memory. Greet the user in one short message, then ask in one short question what this copy should focus on.`
          : creator
            ? `${creator.name} just created you for the user.${brief ? ` Why you exist: ${brief}` : ''}\nGreet the user in one short message, then ask in one short question where to start. Keep it brief.`
            : brief
              ? `The user just created you and sent this first message:\n\n${brief}\n\nIntroduce yourself in one short line, then help with it.`
              : 'The user just created you. Greet the user in one short message, then ask in one short question what you should focus on.'
      const opener = `${kickoff}\n${OWN_RULES}`
      const text = !main && language ? `${opener}\nWrite in ${language}.` : opener
      const bot = state.bots[id]
      const greeting = { text, from: createdBy ?? null, ...(main ? { main: true } : {}) }
      // The Bot is saved by now; a failure here must not archive it in the catch below.
      const scopeTools = () => rt.resolveAgent(id)
        .catch(error => rt.warn('anbot: scoped tools for %s not applied: %s', cleanName, error))
      if (modelRef === undefined) {
        bot.kickoff = greeting
        await rt.save()
        // The Session was resolved before the Bot existed, so its scoped tools land now.
        await scopeTools()
        return bot
      }
      await rt.save()
      await scopeTools()
      if (greet === false) {
        // Its chat opens on a greeting of its own, so no model-written one goes out. The
        // model is in place before the Bot is handed out, so the team does not change
        // right after its first answer.
        await rt.waitForModel(bot).catch(error => rt.warn('anbot: model for %s not ready: %s', cleanName, error))
        await rt.applyModel(bot).catch(error => rt.warn('anbot: model for %s not applied: %s', cleanName, error))
        return bot
      }
      // The greeting runs on the Bot's own model, once its provider is registered.
      // Reading the model catalog can throw: the greeting then goes out on the model
      // the Bot has, as a released greeting does. Nothing awaits this chain, so an
      // uncaught rejection here would end the host.
      void rt.waitForModel(bot)
        .then(
          () => rt.applyModel(bot).catch(error => rt.warn('anbot: model for %s not applied: %s', cleanName, error)),
          error => rt.warn('anbot: model for %s not ready, greeting on its current model: %s', cleanName, error),
        )
        .then(() => sendKickoff(bot, greeting))
        .catch(error => rt.warn('anbot: greeting for %s not sent: %s', cleanName, error))
      return bot
    } catch (error) {
      if (projectReservation !== undefined && id !== undefined) releaseBotProjectWorkspace(rt, projectReservation, id)
      if (id === undefined) throw error
      // The Bot's Session was already made: archive it instead of leaving an orphan.
      delete state.bots[id]
      state.mainBotIds = state.mainBotIds.filter(other => other !== id)
      rt.chatOwners.delete(id)
      // A save that another change queued meanwhile still carries this Bot; a later
      // one writes the team without it.
      void rt.save().catch(() => {})
      await ctx.workspaceRegistry.archiveSession(id)
        .catch(archiveError => rt.warn('anbot: archiving the Session for %s failed: %s', cleanName, archiveError))
      throw error
    }
  }

  // Greetings sent, by Bot: one whose turn a key, a sign-in or a balance stops is held
  // again (turns.js), to go out once the user has fixed that.
  const sentKickoffs = new Map()
  function sendKickoff(bot, greeting) {
    // A greeting waiting for its model may still be waiting when the host goes away.
    if (rt.hostClosing?.() === true) return
    sentKickoffs.set(bot.id, greeting)
    const text = greeting.afterUser ? `${AFTER_USER} ${writeIn(rt.uiLanguage?.())}\n${OWN_RULES}` : greeting.text
    void rt.deliver({ fromId: greeting.from ?? undefined, ...(greeting.from === 'api:external' ? { fromName: 'External API' } : {}), toId: bot.id, text, role: 'kickoff' })
      .catch(error => rt.warn('anbot: kickoff failed: %s', error))
  }

  // A held greeting goes out once its Bot has a model, on that model once its provider
  // is registered. False while the Bot has none.
  const releasing = new Set()
  async function releaseKickoff(bot) {
    const greeting = bot.kickoff
    if (greeting === undefined || !bot.model) return false
    // The first Main Bot's chat opens on a greeting of its own, so the hello that a start
    // without a usable model left with it is dropped when it gets a model, never sent. One
    // the user's own message waits behind still goes out: that turn is what answers it.
    if (greeting.afterUser !== true && bot.id === state.mainBotIds[0]) {
      delete bot.kickoff
      await rt.save({ required: true }).catch((error) => { bot.kickoff = greeting; throw error })
      return false
    }
    delete bot.kickoff
    releasing.add(bot.id)
    await rt.save({ required: true }).catch((error) => {
      releasing.delete(bot.id)
      bot.kickoff = greeting
      throw error
    })
    // A greeting the user's own message waits behind answers that message, so the Bot's model
    // is applied to the Session before it goes out, whoever releases the greeting (an
    // adoption, a key that was set, a Retry): the turn runs on the model the Bot was given,
    // not on the Session's old route. The greeting still goes out when applying fails, since
    // a turn that fails can be retried and a message without any turn cannot.
    const applied = () => (greeting.afterUser === true
      ? rt.applyModel(bot).then((ref) => { if (ref === undefined) throw new Error('no model could be selected') })
      : undefined)
    const notApplied = (error) => rt.warn('anbot: model for %s not applied: %s', bot.name, error?.message ?? error)
    const send = () => { releasing.delete(bot.id); sendKickoff(bot, greeting) }
    void rt.waitForModel(bot).then(applied, applied).catch(notApplied).then(send, send)
    return true
  }

  // The first Main Bot is made before a model may be set up, and it is never asked to
  // pick one: when the catalog lists a model it can run on, it takes the default a
  // create would take. A hello it still held is dropped, since its chat opens on a
  // greeting of its own; one the user's own message waits behind still goes out, since
  // that turn is what answers the message. A window that cannot save the team, because
  // another dsh holds it, leaves the Bot as it is.
  function adoptDefaultModel(entries) {
    const bot = rt.botOf(state.mainBotIds[0])
    if (bot === undefined || bot.model !== undefined || bot.blocked !== undefined || rt.readOnly() !== undefined) return
    const ref = rt.pickBotDefault?.(entries)
    if (ref === undefined) return
    const held = bot.kickoff
    const afterUser = held?.afterUser === true
    bot.model = ref
    if (held !== undefined && !afterUser) delete bot.kickoff
    // For a save that does not go through, as when another dsh takes the team's lock in that
    // moment: the team in memory stays the team on disk, and the next catalog adopts again.
    // The save is asked for as required: a plain one is answered by a window that cannot
    // write without writing anything.
    const restore = () => {
      delete bot.model
      if (held !== undefined && bot.kickoff === undefined) bot.kickoff = held
    }
    // A hello the user's message waits behind is released when the wait for the model is over,
    // well or not: the release waits for the model again, applies it and sends (releaseKickoff),
    // so a wait that fails does not leave the message without a turn. The wait here is bounded:
    // a read of the catalog awaits it.
    const apply = () => rt.waitForModel(bot, ADOPT_WAIT_MS)
      .catch((error) => rt.warn('anbot: model for %s not ready: %s', bot.name, error?.message ?? error))
      .then(() => (afterUser ? releaseKickoff(bot) : rt.applyModel(bot)))
    return rt.save({ required: true })
      .catch((error) => { restore(); throw error })
      .then(apply)
      .catch(error => rt.warn('anbot: model for %s not applied: %s', bot.name, error?.message ?? error))
  }

  // A greeting on its way to a Bot: released and waiting for its model, or sent to its
  // chat and not yet taken up by a turn there (resume.js notes what no turn took up).
  const greetingOut = botId => releasing.has(botId)
    || (rt.unreadOf?.(rt.chatOf(botId)) ?? []).some(args => args.role === 'kickoff')

  function holdKickoffAgain(botId) {
    const bot = rt.botOf(botId)
    const greeting = sentKickoffs.get(botId)
    sentKickoffs.delete(botId)
    if (bot === undefined || greeting === undefined || bot.kickoff !== undefined) return
    // "You are the Main Bot" must not go out after a demotion.
    if (greeting.main && !rt.isMain(botId)) return
    bot.kickoff = greeting
    void rt.save().catch(() => {})
  }

  function clearSentKickoff(botId) {
    sentKickoffs.delete(botId)
  }

  // The user wrote in a Bot's own chat, so a held greeting would only interrupt. The
  // first Main Bot's stays while that Bot has no model it can run on, and a Bot that a
  // key, a sign-in or a balance blocks has none: once it has one, it answers the message
  // first, unless a turn answered it meanwhile (userAnswered). Read from the catalog as
  // last listed, so it is marked before that turn can end.
  function userWrote(botId) {
    const bot = rt.botOf(botId)
    const greeting = bot?.kickoff
    if (greeting === undefined || greeting.afterUser) return
    if (greeting.main && (bot.blocked !== undefined || !rt.isUsable(bot.model))) greeting.afterUser = true
    else delete bot.kickoff
    void rt.save().catch(() => {})
  }

  // A turn that answered the user in a Bot's own chat leaves nothing for a greeting held
  // for that message to answer.
  function userAnswered(botId) {
    sentKickoffs.delete(botId)
    const bot = rt.botOf(botId)
    if (bot?.kickoff?.afterUser !== true) return
    delete bot.kickoff
    void rt.save().catch(() => {})
  }

  async function duplicateBot(id) {
    const bot = liveBot(id)
    if (bot === undefined) throw userError('Unknown Bot')
    if (bot.private === true) throw userError(`${bot.name} is private, so it cannot be copied`)
    const served = (await rt.catalog()).some(entry => entry.ref === bot.model)
    const model = served ? bot.model : undefined
    // A folder that went away since leaves the copy in the team workspace.
    const autoWorkspace = bot.projectWorkspace !== undefined
    const workDir = !autoWorkspace && bot.workDir !== undefined && await rt.isFolder(bot.workDir) ? bot.workDir : undefined
    const extraDirs = (await Promise.all((bot.extraDirs ?? []).map(async dir => (await rt.isFolder(dir) ? dir : undefined)))).filter(Boolean)
    let avatar
    try {
      avatar = cleanAvatar(bot.avatar, { engine: rt.localAgentBadge?.(model) })
    } catch {
      // A legacy photo can stay on its original Bot but can't be added to a new one.
      avatar = { shape: bot.avatar?.shape }
    }
    // No await from here to createBot's check, so two copies at once get different names.
    // A copy keeps its original's managers and category, so a direct original's copy is
    // judged by the same Anbot-direct cap.
    const copiedManagers = Array.isArray(bot.managers) && bot.managers.length > 0
      ? bot.managers.filter(manager => rt.isMain(manager))
      : undefined
    const copiedCategory = BOT_CATEGORIES.includes(bot.category) ? bot.category : undefined
    return createBot({
      name: freshName(`${bot.name} copy`),
      role: bot.role,
      instructions: bot.instructions,
      spec: bot.spec,
      color: bot.color,
      avatar,
      model,
      // A copy of a Bot on the model's own default stays on it (null marks the
      // explicit Default pick); else the create would inherit the profile level.
      effort: served ? (bot.effort ?? null) : undefined,
      workDir,
      autoWorkspace,
      // A copy of a Main Bot is a professional Bot, never another lead.
      capability: bot.capability === 'lead' ? 'bot' : bot.capability,
      extraDirs,
      sectionId: bot.sectionId,
      ...(copiedCategory === undefined ? {} : { category: copiedCategory }),
      ...(copiedManagers === undefined ? {} : { managers: copiedManagers }),
      copyOf: bot.id,
    })
  }

  // #211: two updates of one Bot (or one group) used to interleave across their awaits — each
  // wrote the same in-memory object, and both shared one save. A save that was refused then
  // restored fields the other update had already written, and a refused change could reach the
  // file through the other's save. One change to a Bot or group now runs at a time, and a
  // failure puts back the exact object that change started from.
  const refuseOnReader = () => {
    const readOnly = rt.readOnly?.()
    if (readOnly !== undefined) throw userError(readOnly)
  }
  const changeChains = new Map()
  const oneAtATime = (key, run) => {
    const previous = changeChains.get(key) ?? Promise.resolve()
    const next = previous.then(run)
    const settled = next.catch(() => {})
    changeChains.set(key, settled)
    settled.then(() => {
      if (changeChains.get(key) === settled) changeChains.delete(key)
    })
    return next
  }
  // A change to a Bot that the roster does not write itself (the tool switches)
  // goes on that Bot's own chain: it cannot land between another change's
  // snapshot and its rollback, and that rollback cannot drop it (#267).
  const botChange = (id, run) => oneAtATime(`bot:${id}`, run)
  // JSON, not a structured clone: what a failed save leaves behind is what the file would
  // have held, so the snapshot matches the shape state.json stores.
  const snapshotOf = entry => JSON.parse(JSON.stringify(entry))
  const restoreEntry = (entry, snapshot) => {
    for (const key of Object.keys(entry)) {
      if (!Object.hasOwn(snapshot, key)) delete entry[key]
    }
    Object.assign(entry, snapshot)
  }

  async function updateBotNow(id, patch, actorId, fromSessionId) {
    // A host that only reads cannot persist the change, and a save it skipped used to resolve:
    // the caller was told the Bot changed while the file never held it (#211).
    refuseOnReader();
    const bot = liveBot(id)
    if (bot === undefined) throw userError('Unknown Bot')
    if (actorId !== undefined && actorId !== API_ACTOR && !canConfigureBot(id, actorId)) {
      throw userError('Only a Main Bot can change another Bot; the Bot itself and one of its managers may change it too.')
    }
    if (patch.workDir !== undefined || patch.model !== undefined) rt.workspaceHold?.assertUnheld(rt.chatOf(id))
    if (patch.permission !== undefined && actorId !== undefined) throw userError('Only the user can change approval and sandbox settings')
    if (patch.autoApprove !== undefined) throw userError('Choose the review permission mode instead of autoApprove')
    if (patch.browserGrants !== undefined && actorId !== undefined) {
      throw userError(`Only the user can set what ${bot.name} may do in the browser`)
    }
    if (patch.private !== undefined && actorId !== undefined) {
      throw userError(`Only the user can make ${bot.name} private or open`)
    }
    // The budget is the user's hold on what a Bot's temporary workflows may spend, so a Bot
    // does not raise it itself.
    if (patch.workflowBudget !== undefined && actorId !== undefined) {
      throw userError(`Only the user can set the default workflow budget of ${bot.name}`)
    }
    if ((patch.section !== undefined || patch.sectionId !== undefined) && actorId !== undefined && !rt.isMain(actorId)) {
      throw userError(`Only the user or a Main Bot can move ${bot.name} between sidebar sections`)
    }
    // Who manages a professional Bot: the user and Anbot set the whole list; another
    // lead may only add or remove itself; a professional Bot may not change it.
    let managers
    if (patch.managers !== undefined) {
      if (rt.isMain(bot.id)) throw userError(`Only a professional Bot has managers; ${bot.name} is a Main Bot`)
      managers = cleanManagers(patch.managers)
      const before = Array.isArray(bot.managers) ? bot.managers.filter(manager => rt.isMain(manager)) : []
      if (actorId !== undefined && actorId !== API_ACTOR && actorId !== state.mainBotIds[0]) {
        if (!rt.isMain(actorId)) throw userError(`Only the user or a Main Bot can change who manages ${bot.name}`)
        const addsSelf = !before.includes(actorId) && sameManagers(managers, [...before, actorId])
        const removesSelf = before.includes(actorId) && sameManagers(managers, before.filter(manager => manager !== actorId))
        if (!addsSelf && !removesSelf && !sameManagers(managers, before)) {
          throw userError(`A lead can only add or remove itself in the managers of ${bot.name}; it cannot change the other managers`)
        }
      }
    }
    // A professional Bot's fixed category: the user and Anbot set it, like the whole
    // managers list. Another lead and the Bot itself may not.
    let category
    if (patch.category !== undefined) {
      if (rt.isMain(bot.id)) throw userError(`Only a professional Bot has a category; ${bot.name} is a Main Bot`)
      if (actorId !== undefined && actorId !== state.mainBotIds[0]) {
        throw userError(`Only the user or Anbot can change the category of ${bot.name}`)
      }
      category = cleanCategory(patch.category)
    }
    // The Anbot-direct rule reads both fields together and judges the result: a counted
    // list (empty or Anbot only) may not pass three, and a counted Bot must be research
    // or thinking. A combined patch is judged on its new values.
    if (patch.managers !== undefined || patch.category !== undefined) {
      const beforeCounted = directStateOfBot(bot, state.mainBotIds).counted
      const next = {
        ...bot,
        ...(managers === undefined ? {} : { managers }),
        ...(category === undefined ? {} : { category }),
      }
      const after = directStateOfBot(next, state.mainBotIds)
      const beforeCount = directCountOf(state)
      const afterCount = beforeCount
        + (after.counted && !beforeCounted ? 1 : 0)
        - (!after.counted && beforeCounted ? 1 : 0)
      if (afterCount > DIRECT_CAP && afterCount > beforeCount) {
        throw Object.assign(
          new Error(`Anbot can lead at most ${DIRECT_CAP} professional Bots directly; this one would be one more. Give it to a lead instead.`),
          { code: 'bot/direct-cap', details: { reason: 'cap' } },
        )
      }
      if (after.counted && !after.valid) {
        throw Object.assign(
          new Error(`Anbot only leads research and thinking Bots directly; ${bot.name}'s fixed category is ${after.category}. Give it to a lead instead.`),
          { code: 'bot/direct-category', details: { reason: 'category' } },
        )
      }
    }
    if (patch.section !== undefined || patch.sectionId !== undefined) {
      resolveSectionInput({ section: patch.section, sectionId: patch.sectionId }, { allowCreate: false })
    }
    const browserGrants = patch.browserGrants === undefined ? undefined : cleanBrowserGrants(patch.browserGrants)
    // Read before anything is written, so a malformed contract leaves the Bot as it was.
    const contractPatch = patch.spec === undefined ? undefined : normalizeSpecPatch(patch.spec)
    // Read before anything is written, so a malformed shortlist leaves the Bot as it was.
    // `null` explicitly returns to inherit-all, while an omitted field leaves
    // the current shortlist alone and an array replaces it.
    let skillShortlist = patch.skillShortlist === null ? null : readSkillShortlist(patch.skillShortlist)
    // Checked first, so a folder, model or level that does not pass leaves the rest
    // unchanged too.
    const moving = patch.workDir !== undefined
    const workDir = moving ? await rt.cleanWorkDir(patch.workDir ?? '') : undefined
    const extraDirs = patch.extraDirs === undefined ? undefined : await rt.cleanExtraDirs(patch.extraDirs ?? [])
    // Read before anything is written, so a malformed budget leaves the Bot as it was. It is
    // the default ceiling of the temporary workflows this Bot starts; null removes it, and a
    // patch that leaves the field out keeps the saved value.
    const workflowBudget = patch.workflowBudget === undefined || patch.workflowBudget === null
      ? patch.workflowBudget
      : cleanBudget(patch.workflowBudget)
    if (patch.workflowBudget !== undefined && patch.workflowBudget !== null && workflowBudget === undefined) {
      throw Object.assign(new Error('A workflow budget is a whole number of tokens above zero'), { code: 'bot/invalid' })
    }
    const flag = patch.private === undefined ? undefined : patch.private === true
    await rt.checkPrivacyChange(bot, { flag, moving, workDir, extraDirs })
    if (skillShortlist !== undefined && skillShortlist !== null) {
      skillShortlist = await settleSkillShortlist(rt, skillShortlist, { botId: id, cwd: workDir ?? bot.workDir, label: bot.name })
    }
    const modelRef = patch.model === undefined ? undefined
      : patch.model === null || patch.model === '' ? null
      : await rt.resolveModel(patch.model)
    // What a Bot runs on changes only from its settings, after the user confirmed: every
    // conversation of the Bot starts a new part for it. A Bot without a model runs on the
    // one it last ran on, and one that never ran runs on Anbot's models.
    const engineBefore = rt.engineOf === undefined ? undefined : rt.engineOfBot(bot) ?? 'model'
    if (modelRef === null && engineBefore !== undefined && engineBefore !== 'model') throw userError(`${bot.name} runs on a local agent and keeps a model of it`)
    const engineChanged = !!modelRef && engineBefore !== undefined && rt.engineOf(modelRef) !== engineBefore
    const toLocalAgent = engineChanged ? rt.engineOf(modelRef) !== 'model' : rt.onLocalAgent(bot)
    if (toLocalAgent && extraDirs?.length > 0) throw userError(`${bot.name} runs on a local agent, which keeps its own file permissions, so it has no extra folders`)
    if (engineChanged && actorId !== undefined) throw userError(`Only the user can change what ${bot.name} runs on, in the Bot's settings`)
    if (engineChanged && patch.changeEngine !== true) throw userError(`Changing what ${bot.name} runs on needs a confirmation in the Bot's settings`)
    const avatar = cleanAvatar(patch.avatar, {
      previousImage: bot.avatar?.image,
      engine: engineChanged ? rt.localAgentBadge?.(modelRef) : undefined,
    })
    // A new level resolves against the model the Bot will run on: the new one, the
    // model it keeps, or — the model cleared — the one it last ran on.
    const effortRef = modelRef === undefined ? bot.model ?? bot.appliedModel : modelRef ?? bot.appliedModel
    let effortId
    if (patch.effort !== undefined) {
      if (patch.effort === null || patch.effort === '') effortId = null
      else {
        if (effortRef === undefined) throw userError('Pick a model before choosing a thinking level')
        effortId = await rt.resolveEffort(effortRef, patch.effort)
      }
    }
    if (!liveBot(id)) throw userError('Unknown Bot')
    if (managers !== undefined) {
      if (managers.length === 0) delete bot.managers
      else bot.managers = managers
    }
    if (category !== undefined) bot.category = category
    if (patch.name !== undefined) {
      const next = String(patch.name).trim().slice(0, 40)
      const clash = rt.findBot(next)
      const pending = isHeld('bot', next) && normalize(next) !== normalize(bot.name)
      if (next === '' || (clash && clash.id !== id) || pending) throw userError(`Name ${next} is not available`)
      // A name saved before the rule stays usable until it changes.
      const problem = next === bot.name ? undefined : nameProblem(next)
      if (problem !== undefined) throw userError(problem)
      bot.name = next
      const agent = await rt.resolveAgent(rt.chatOf(id))
      await ctx.sessionTitle.rename(agent.session, next)
      await followMemberNames(Object.values(state.rooms).filter(room => room.members.includes(id)))
    }
    const roleBefore = bot.role
    const instructionsBefore = bot.instructions
    if (patch.role !== undefined) bot.role = String(patch.role).trim().slice(0, 24)
    if (patch.instructions !== undefined) bot.instructions = String(patch.instructions).trim()
    let modelChanged = false
    if (patch.color !== undefined) {
      if (patch.color === null) delete bot.color
      else if (isColor(currentColor(patch.color))) bot.color = currentColor(patch.color)
    }
    if (patch.avatar !== undefined) {
      if (avatar) bot.avatar = avatar
      else delete bot.avatar
    }
    if (patch.model !== undefined) {
      // A failure that blocked the Bot was its old model's (turns.js).
      if ((modelRef ?? undefined) !== bot.model) {
        delete bot.blocked
        // A grade is about this configuration: evidence from before a model change stays in
        // the ledger and does not count for the model that changes to (design §3). A model
        // the Bot ran on before keeps what it earned there, so switching back restores the
        // grade; `modelSince` is the first use of each model (growth-dex.js).
        const changedAt = Date.now()
        bot.modelChangedAt = changedAt
        const since = bot.modelSince !== null && typeof bot.modelSince === 'object' ? { ...bot.modelSince } : {}
        // The model being left keeps the moment it started (its creation, for a model the Bot
        // was made on), so coming back to it counts the evidence it earned. The model being
        // entered starts now unless it already ran before.
        const left = typeof bot.model === 'string' && bot.model !== '' ? bot.model : undefined
        if (left !== undefined && !Number.isFinite(since[left])) since[left] = Number.isFinite(bot.createdAt) ? bot.createdAt : 0
        if (typeof modelRef === 'string' && modelRef !== '' && !Number.isFinite(since[modelRef])) since[modelRef] = changedAt
        bot.modelSince = since
      }
      if (modelRef === null) delete bot.model
      else bot.model = modelRef
      modelChanged = true
    }
    // Extra folders cannot apply on a local agent, so a move there drops them.
    if (engineChanged && toLocalAgent) delete bot.extraDirs
    if (patch.effort !== undefined) {
      if (effortId === null) delete bot.effort
      else bot.effort = effortId
      modelChanged = true
    }
    if (patch.permission !== undefined) await rt.setPermission(bot, patch.permission)
    if (skillShortlist === null) delete bot.skillShortlist
    else if (skillShortlist !== undefined) bot.skillShortlist = skillShortlist
    // A lead keeps the leading skill; a professional Bot never gains it by an edit.
    rt.ensureLeadSkill?.(bot)
    // Only the fields the change names are written; a field it clears leaves the
    // contract, and a contract left with no field is no contract. The saved order is
    // fixed, so loading the team again never reads the contract as a migration.
    if (contractPatch !== undefined) {
      const next = { ...bot.spec }
      for (const [name, value] of Object.entries(contractPatch)) {
        if (value === undefined) delete next[name]
        else next[name] = value
      }
      if (Object.keys(next).length === 0) delete bot.spec
      else bot.spec = orderedSpec(next)
    }
    if (browserGrants !== undefined) {
      if (browserGrants === null) delete bot.browserGrants
      else bot.browserGrants = browserGrants
    }
    if (flag === true) bot.private = true
    else if (flag === false) delete bot.private
    if (workflowBudget === null) delete bot.workflowBudget
    else if (workflowBudget !== undefined) bot.workflowBudget = workflowBudget
    if (patch.section !== undefined || patch.sectionId !== undefined) {
      const nextSecId = id === state.mainBotIds[0] ? null : resolveSectionInput({ section: patch.section, sectionId: patch.sectionId })
      if (nextSecId === null || nextSecId === undefined) delete bot.sectionId
      else bot.sectionId = nextSecId
    }
    const moved = moving && (workDir !== bot.workDir || bot.directWorkDir !== undefined)
    if (moving) {
      delete bot.directWorkDir
      if (bot.projectWorkspace?.workingDir !== workDir) delete bot.projectWorkspace
      if (workDir === undefined) delete bot.workDir
      else bot.workDir = workDir
    }
    // A Session keeps its folder, so new extra folders hold from the Bot's next step on.
    if (extraDirs !== undefined) {
      if (extraDirs.length === 0) delete bot.extraDirs
      else bot.extraDirs = extraDirs
    }
    await rt.save()
    if (skillShortlist !== undefined) await rt.capabilityChanged?.(bot.id)
    // The system prompt reads the live profile every turn, but a Session with
    // several rounds behind it follows the old kickoff's pull until a message
    // lands; notify the Bot's chat so the next turn honors the new profile.
    const notes = []
    if (bot.role !== roleBefore) notes.push(`Your role is now "${bot.role || '(none)'}"`)
    if (bot.instructions !== instructionsBefore) notes.push(`Your instructions now read:\n${bot.instructions || '(none)'}`)
    // A held greeting means the model pick is still open: the kickoff it later sends
    // already reads the new profile, and a notice would start a turn before that.
    // A Bot editing itself in its own chat just got the tool result in the turn
    // that made the edit; a notice there would only buy it a second, unsolicited
    // reply. The same edit made from a group Session reaches no own-chat turn, so
    // the notice still goes out.
    const selfEditInChat = actorId === bot.id && fromSessionId === rt.chatOf(bot.id)
    if (notes.length > 0 && bot.kickoff === undefined && !selfEditInChat) {
      void rt.deliver({ toId: bot.id, text: notes.join('\n'), role: 'update', silent: true })
        .catch(error => rt.warn('anbot: profile update for %s not delivered: %s', bot.name, error?.message ?? error))
    }
    if (modelChanged) await rt.applyModel(bot, { force: true })
    if (engineChanged) void rt.followEngine(bot.id)
    if (moved) void rt.followFolder({ botId: bot.id })
    // A new model lifted what blocked the Bot; a new thinking level alone fixes nothing.
    // releaseKickoff itself leaves when the Bot still lacks a model or holds no greeting. The
    // change is saved by now: a greeting that cannot be released stays held for the next release.
    if (modelChanged && bot.blocked === undefined) {
      await releaseKickoff(bot).catch(error => rt.warn('anbot: greeting of %s stays held: %s', bot.name, error?.message ?? error))
    }
    return bot
  }

  // A refused save leaves the object it was written into half-changed; that is what the caller
  // and the next reader see. Put back what this change started from (oneAtATime keeps another
  // change to the same Bot out while it runs, so the snapshot is still the right one).
  function updateBot(id, patch, actorId, fromSessionId) {
    return oneAtATime(`bot:${id}`, async () => {
      const bot = liveBot(id)
      const snapshot = bot === undefined ? undefined : snapshotOf(bot)
      try {
        return await updateBotNow(id, patch, actorId, fromSessionId)
      } catch (error) {
        const current = rt.botOf(id)
        if (snapshot !== undefined && current !== undefined) restoreEntry(current, snapshot)
        throw error
      }
    })
  }

  // The flags of a conversation live on the same entry a Bot's or a group's own change
  // writes, so a flag change joins their chain: one change to one conversation at a
  // time, and a change that fails puts back exactly what it started from (#009, #211).
  const flagsEntry = id => rt.botOf(id) ?? rt.roomOf(id) ?? rt.own(state.agents, id)
  const flagsKey = id => (rt.botOf(id) !== undefined ? `bot:${id}`
    : rt.roomOf(id) !== undefined ? `room:${id}` : `agent:${id}`)

  async function setFlagsNow(id, { pinned, hidden, sectionId, archived }) {
    const entry = flagsEntry(id)
    if (entry === undefined) throw userError('Unknown conversation')
    if (typeof pinned === 'boolean') entry.pinned = pinned
    if (typeof hidden === 'boolean') entry.hidden = hidden
    // A professional Bot can be archived and restored; a Main Bot and a conversation
    // that is not a Bot cannot (#96).
    if (typeof archived === 'boolean') {
      const bot = rt.botOf(id)
      if (bot === undefined) throw userError('Only a Bot is archived')
      if (rt.isMain(id) && archived) throw userError(`A Main Bot is not archived; ${bot.name} stays on the team`)
      if (archived) {
        // The admin answers for its group and carries its Goal: an archive does not leave a
        // group without one.
        const leads = Object.values(state.rooms).filter(room => room?.admin === id)
        if (leads.length > 0) throw userError(`${bot.name} leads ${leads.map(room => `"${room.name}"`).join(', ')}. Choose another admin before you archive it`)
        bot.archived = true
      } else delete bot.archived
    }
    if (sectionId !== undefined) {
      if (sectionId === null || sectionId === '' || id === state.mainBotIds[0]) delete entry.sectionId
      else if (typeof sectionId === 'string' && (state.sections ?? []).some(sec => sec.id === sectionId)) entry.sectionId = sectionId
      else throw userError('Unknown section')
    }
    await rt.save()
    return entry
  }

  async function setFlags(id, flags) {
    if (flagsEntry(id) === undefined) throw userError('Unknown conversation')
    return oneAtATime(flagsKey(id), async () => {
      const entry = flagsEntry(id)
      if (entry === undefined) throw userError('Unknown conversation')
      const snapshot = snapshotOf(entry)
      try {
        return await setFlagsNow(id, flags)
      } catch (error) {
        const current = flagsEntry(id)
        if (current !== undefined) restoreEntry(current, snapshot)
        throw error
      }
    })
  }

  async function saveSection({ id, name, collapsed, color, items, add, remove } = {}) {
    if (color !== undefined && color !== null && color !== '' && !SECTION_COLORS.includes(color)) {
      throw userError('Unknown section color')
    }
    const list = (state.sections ??= [])
    let sec
    if (id !== undefined && id !== null && id !== '') {
      sec = list.find(entry => entry.id === id)
      if (sec === undefined) throw userError('Unknown section')
      if (name !== undefined) sec.name = cleanSectionName(name, sec.id)
      if (typeof collapsed === 'boolean') {
        if (collapsed) sec.collapsed = true
        else delete sec.collapsed
      }
      if (color !== undefined) {
        if (color === null || color === '') delete sec.color
        else sec.color = color
      }
    } else {
      const clean = name !== undefined && String(name).trim() !== '' ? cleanSectionName(name) : freshSectionName()
      sec = {
        id: `sec-${randomUUID().slice(0, 8)}`,
        name: clean,
        ...(collapsed === true ? { collapsed: true } : {}),
        ...(SECTION_COLORS.includes(color) ? { color } : {}),
      }
      list.push(sec)
    }
    const entryOf = entryId => (entryId === state.mainBotIds[0] ? undefined : rt.botOf(entryId) ?? rt.roomOf(entryId) ?? rt.own(state.agents, entryId))
    if (Array.isArray(items)) {
      const keep = new Set(items)
      for (const entry of [...Object.values(state.bots), ...Object.values(state.rooms), ...Object.values(state.agents)]) {
        if (entry.sectionId === sec.id && !keep.has(entry.id)) delete entry.sectionId
      }
      for (const itemId of keep) {
        const entry = entryOf(itemId)
        if (entry !== undefined) entry.sectionId = sec.id
      }
    }
    for (const itemId of add ?? []) {
      const entry = entryOf(itemId)
      if (entry !== undefined) entry.sectionId = sec.id
    }
    for (const itemId of remove ?? []) {
      const entry = entryOf(itemId)
      if (entry !== undefined && entry.sectionId === sec.id) delete entry.sectionId
    }
    await rt.save()
    return sec
  }

  async function reorderSections(ids) {
    if (!Array.isArray(ids)) throw userError('Section order must be an array of section ids')
    const list = (state.sections ??= [])
    const byId = new Map(list.map(sec => [sec.id, sec]))
    const next = []
    for (const id of ids) {
      const sec = byId.get(id)
      if (sec !== undefined) {
        next.push(sec)
        byId.delete(id)
      }
    }
    for (const sec of byId.values()) next.push(sec)
    state.sections = next
    await rt.save()
    return state.sections
  }

  async function deleteSection(id) {
    const list = (state.sections ??= [])
    if (!list.some(sec => sec.id === id)) throw userError('Unknown section')
    state.sections = list.filter(sec => sec.id !== id)
    for (const entry of [...Object.values(state.bots), ...Object.values(state.rooms), ...Object.values(state.agents)]) {
      if (entry.sectionId === id) delete entry.sectionId
    }
    await rt.save()
  }

  // ---------------------------------------------------------------------------
  // Group chat settings. The user and every Main Bot may change any group; a group's
  // admin may change its own group but not delete it. Only a member can be admin.

  const roomBusy = id => [...rt.roomProgress.values()].some(round => round.roomId === id)
  const autoRoomName = members => ['You', ...members.map(id => rt.botOf(id)?.name).filter(Boolean)].join(', ')
  // A notice past the limit is refused rather than silently cut (#710).
  const cleanNotice = (text) => {
    const notice = String(text ?? '').trim()
    if (notice.length > ROOM_NOTICE_MAX) throw userError(`A group's notice can hold at most ${ROOM_NOTICE_MAX} characters; this one has ${notice.length}`)
    return notice
  }

  function cleanRoomName(text, selfId) {
    const next = unquote(text).replace(/\s+/g, ' ').slice(0, ROOM_NAME_MAX)
    if (next !== '' && (rt.findRooms(next).some(room => room.id !== selfId) || isHeld('room', next))) throw userError(`Another group chat is already called "${next}"`)
    return next
  }

  async function retitleRoom(room) {
    try {
      const agent = await rt.resolveAgent(rt.sessionOfRoom(room))
      await ctx.sessionTitle.rename(agent.session, room.name)
    } catch (error) {
      rt.warn('anbot: group title for %s not updated: %s', room.name, error)
    }
  }

  // Groups without a chosen name are named after their members, so they follow renames.
  async function followMemberNames(rooms = Object.values(state.rooms)) {
    for (const room of rooms) {
      if (room.named) continue
      const next = autoRoomName(room.members)
      if (next === room.name) continue
      room.name = next
      await retitleRoom(room)
    }
  }

  function checkMembers(members) {
    if (members.length < 2) throw userError('A group chat needs at least two Bots')
    if (members.length > ROOM_MAX_MEMBERS) throw userError(`A group chat holds at most ${ROOM_MAX_MEMBERS} Bots`)
    rt.checkNoPrivate(members)
  }

  // A Main Bot leads the groups it makes; a group the user makes is led by a Main Bot
  // member when it has one.
  const defaultAdmin = (members, createdBy) => (members.includes(createdBy) ? createdBy : members.find(rt.isMain) ?? null)
  // The admin answers for the group, and an archived Bot takes no new work: it is made the
  // admin of no group, new or not, until it is restored.
  const refuseArchivedAdmin = (adminId) => {
    const bot = adminId === null ? undefined : rt.botOf(adminId)
    if (bot?.archived === true) throw userError(`${bot.name} is archived, so it takes no new work. Restore it before you make it the admin`)
  }

  async function createRoom({ members: memberIds = [], name: roomName, avatar, notice, mode, admin, createdBy, section, sectionId } = {}) {
    const members = [...new Set(memberIds)].filter(id => liveBot(id))
    checkMembers(members)
    const custom = cleanRoomName(roomName ?? '')
    const adminId = admin !== undefined ? admin : defaultAdmin(members, createdBy)
    if (adminId !== null && !members.includes(adminId)) throw userError('The admin must be a member of the group')
    refuseArchivedAdmin(adminId)
    if (mode !== undefined && !ROOM_MODES.includes(mode)) throw userError(`Reply mode must be one of ${ROOM_MODES.join(', ')}`)
    if (section !== undefined || sectionId !== undefined) resolveSectionInput({ section, sectionId }, { allowCreate: false })
    const photo = cleanRoomAvatar(avatar)
    return holdName('room', custom, () => buildRoom({ members, custom, avatar: photo, notice, mode, adminId, createdBy, section, sectionId }))
  }

  async function buildRoom({ members, custom, avatar, notice, mode, adminId, createdBy, section, sectionId }) {
    const title = custom || autoRoomName(members)
    // The group's own Session only relays; like a member's it moves to a fresh part
    // in the group's folder once the group has one (parts.js).
    const id = await createSession(title)
    try {
      // A member deleted while the Session was made stays out, and the group is checked
      // again as it is written.
      const live = members.filter(member => liveBot(member))
      checkMembers(live)
      const lead = adminId === null || live.includes(adminId) ? adminId : defaultAdmin(live, createdBy)
      // Archived while the Session was made: the group is not written with it at its head.
      refuseArchivedAdmin(lead)
      const name = custom || autoRoomName(live)
      const resolvedSecId = resolveSectionInput({ section, sectionId })
      const room = {
        id,
        name,
        ...(custom ? { named: true } : {}),
        ...(avatar ? { avatar } : {}),
        ...(resolvedSecId ? { sectionId: resolvedSecId } : {}),
        members: live,
        admin: lead,
        mode: mode ?? 'admin',
        notice: cleanNotice(notice),
        createdAt: Date.now(),
        createdBy: createdBy ?? null,
      }
      state.rooms[id] = room
      await rt.save()
      // A new Session starts on DSH's default, which may be a model no longer served.
      await rt.selectRoomSession(id)
      // The Session was resolved before the group owned it, so its relay tool lands now.
      await rt.resolveAgent(id)
      if (name !== title) await retitleRoom(room)
      return room
    } catch (error) {
      // The group's Session was already made: archive it instead of leaving an orphan.
      delete state.rooms[id]
      void rt.save().catch(() => {})
      await ctx.workspaceRegistry.archiveSession(id)
        .catch(archiveError => rt.warn('anbot: archiving the Session for %s failed: %s', title, archiveError))
      throw error
    }
  }

  // What a change would write to the group as it is now, or why it cannot be made. It
  // reads only the team, so updateRoom runs it to fail fast and again after its last
  // await: another change or a deleted Bot may have come in meanwhile, and `add` and
  // `remove` apply to the members the group has then.
  function planRoomChange(room, patch, actorId) {
    const byApi = actorId === API_ACTOR
    if (byApi && Object.keys(patch).some(field => !API_ROOM_FIELDS.has(field))) throw userError('The API can only change safe group settings')
    const byMain = actorId === undefined || rt.isMain(actorId)
    const byAdmin = !byMain && rt.isAdminOf(room, actorId)
    if (!byMain && !byAdmin && !byApi) throw userError(`Only the user, a Main Bot, or the admin of "${room.name}" can change it`)
    let members = Array.isArray(patch.members) ? [...new Set(patch.members)] : [...room.members]
    for (const member of patch.add ?? []) if (!members.includes(member)) members.push(member)
    members = members.filter(member => !(patch.remove ?? []).includes(member) && liveBot(member))
    // A group left with one Bot by a deletion can still change its other settings.
    const current = room.members.filter(member => liveBot(member))
    if (members.length !== current.length || members.some(member => !current.includes(member))) checkMembers(members)
    let admin = room.admin ?? null
    if (patch.admin !== undefined) {
      admin = patch.admin || null
      if (admin === null && byAdmin) throw userError('Hand the admin role to another member instead of leaving the group without one')
      if (admin !== null && !members.includes(admin)) throw userError(`${rt.botOf(admin)?.name ?? 'That Bot'} must be a member to be the admin`)
      refuseArchivedAdmin(admin)
    }
    if (admin !== null && !members.includes(admin)) {
      if (byAdmin && admin === actorId) throw userError('Hand the admin role to another member before leaving the group')
      admin = null
    }
    if (patch.mode !== undefined && !ROOM_MODES.includes(patch.mode)) throw userError(`Reply mode must be one of ${ROOM_MODES.join(', ')}`)
    const notice = patch.notice === undefined ? undefined : cleanNotice(patch.notice)
    if ((patch.workDir !== undefined || patch.extraDirs !== undefined) && byAdmin) throw userError(`Only the user or a Main Bot can set the folder of "${room.name}"`)
    if ((patch.section !== undefined || patch.sectionId !== undefined) && byAdmin) {
      throw userError(`Only the user or a Main Bot can move "${room.name}" between sidebar sections`)
    }
    if (patch.section !== undefined || patch.sectionId !== undefined) {
      resolveSectionInput({ section: patch.section, sectionId: patch.sectionId }, { allowCreate: false })
    }
    // A Bot's own permissions are the user's to set, so a group's are too.
    if (patch.permission !== undefined && actorId !== undefined) throw userError(`Only the user can set the permissions of "${room.name}"`)
    if (patch.autoApprove !== undefined) throw userError('Choose the review permission mode instead of autoApprove')
    const permission = patch.permission === undefined ? undefined : rt.cleanRoomPermission(patch.permission)
    // The second run is the last check before the change is written, so no other change
    // can take the name in between.
    const name = patch.name === undefined ? undefined : cleanRoomName(patch.name, room.id)
    return { members, admin, name, notice, permission }
  }

  // `actorId` is the Bot asking, or undefined for the user. Returns what changed, in words.
  async function updateRoomNow(id, patch, actorId) {
    refuseOnReader()
    const asked = rt.roomOf(id)
    if (asked === undefined) throw userError('Unknown group chat')
    planRoomChange(asked, patch, actorId)
    const avatar = cleanRoomAvatar(patch.avatar)
    const moving = patch.workDir !== undefined
    const workDir = moving ? await rt.cleanWorkDir(patch.workDir ?? '') : undefined
    const extraDirs = patch.extraDirs === undefined ? undefined : await rt.cleanExtraDirs(patch.extraDirs ?? [])
    for (const path of [...(workDir === undefined ? [] : [workDir]), ...(extraDirs ?? [])]) {
      const clash = await rt.privateClash(path)
      if (clash) throw userError(`${path} is in or around the folder of ${clash.name}, a private Bot, so a group cannot work there`)
    }
    // No await from here until every change is written.
    const room = rt.roomOf(id)
    if (room === undefined) throw userError('Unknown group chat')
    const { members, admin, name, notice, permission } = planRoomChange(room, patch, actorId)

    const changes = []
    const names = ids => ids.map(member => liveBot(member)?.name).filter(Boolean).join(', ')
    const added = members.filter(member => !room.members.includes(member))
    const removed = room.members.filter(member => !members.includes(member))
    if (added.length > 0) changes.push(`added ${names(added)}`)
    // A deleted Bot still listed goes without a word.
    if (names(removed) !== '') changes.push(`removed ${names(removed)}`)
    // A member who leaves and comes back starts from a fresh look at the log.
    const noteCleanups = []
    for (const member of removed) {
      if (room.seen) delete room.seen[member]
      rt.forgetSessionChanges?.(room.sessions?.[member])
      for (const segment of room.segments?.[member] ?? []) rt.forgetSessionChanges?.(segment.sessionId)
      noteCleanups.push(rt.dropGroupSession(room, member))
      rt.cancelMemberTasks?.(room, member, 'Member was removed from the group')
      rt.goalMemberRemoved?.(room, member)
    }
    const prevAdmin = room.admin ?? null
    room.members = members
    if (admin !== prevAdmin) changes.push(admin ? `made ${rt.botOf(admin).name} the admin` : 'removed the admin')
    room.admin = admin
    if (prevAdmin !== null && admin === null) rt.goalAdminCleared?.(room, 'no admin is assigned')
    if (patch.mode !== undefined && patch.mode !== room.mode) {
      room.mode = patch.mode
      changes.push(patch.mode === 'admin' ? 'plain messages now go to the admin first' : 'every member now replies in turn')
    }
    if (notice !== undefined && notice !== (room.notice ?? '')) {
      room.notice = notice
      changes.push(notice ? 'updated the notice' : 'cleared the notice')
    }
    if (avatar !== undefined && avatar?.image !== room.avatar?.image) {
      if (avatar === null) delete room.avatar
      else room.avatar = avatar
      changes.push(avatar === null ? 'removed the avatar' : 'updated the avatar')
    }
    // Members' group conversations move on to the folder at their next turn there;
    // the group's own Session moves the same way, now when it is idle.
    if (moving && workDir !== room.workDir) {
      delete room.folderNotice
      if (workDir === undefined) delete room.workDir
      else room.workDir = workDir
      // A member's own pick for this group gives way to the group's folder, and a
      // cleared one does not bring it back.
      delete room.memberDirs
      changes.push(workDir ? `every member now works in ${workDir} here` : 'every member works in its own folder again')
      void rt.followFolder({ roomId: room.id })
    }
    if (extraDirs !== undefined && extraDirs.join('\n') !== (room.extraDirs ?? []).join('\n')) {
      if (extraDirs.length === 0) delete room.extraDirs
      else room.extraDirs = extraDirs
      changes.push(extraDirs.length > 0 ? `every member also works in ${extraDirs.join(', ')} here` : 'removed the extra folders')
    }
    const before = room.name
    if (name !== undefined) {
      if (name !== '') {
        room.named = true
        room.name = name
      } else {
        delete room.named
      }
    }
    if (!room.named) room.name = autoRoomName(room.members)
    // The preset is written before its first await; the members' Sessions follow it.
    if (permission !== undefined && await rt.setRoomPermission(room, permission)) {
      changes.push(permission ? `every member now works with the ${permission} permissions here` : 'every member uses its own permissions again')
    }
    if (room.name !== before) {
      changes.push(`renamed it "${room.name}"`)
      await retitleRoom(room)
    }
    if (patch.section !== undefined || patch.sectionId !== undefined) {
      const nextSecId = resolveSectionInput({ section: patch.section, sectionId: patch.sectionId })
      if ((nextSecId ?? undefined) !== room.sectionId) {
        if (nextSecId === null || nextSecId === undefined) {
          delete room.sectionId
          changes.push('removed it from its sidebar section')
        } else {
          room.sectionId = nextSecId
          const secName = (state.sections ?? []).find(sec => sec.id === nextSecId)?.name ?? nextSecId
          changes.push(`moved it to section "${secName}"`)
        }
      }
    }
    await rt.save()
    if (noteCleanups.length > 0) await Promise.allSettled(noteCleanups)
    for (const member of removed) {
      await rt.stopMemberRoomTasks?.(room.id, member, 'removed from group')
        .catch(error => rt.warn('anbot: stopping group tasks for removed member %s in %s failed: %s', member, room.name, error))
      await rt.reconcileStoppedRoomTask?.(room.id, member)
        .catch(error => rt.warn('anbot: reconciling group batch for removed member %s in %s failed: %s', member, room.name, error))
    }
    if (added.length > 0 || removed.length > 0) await rt.selectRoomSession?.(rt.sessionOfRoom(room), room)
    return { room, changes }
  }

  // Same rule as a Bot's change: one at a time per group, and a refused save puts back the
  // group this change started from (its name, members, folders, avatar and notice).
  function updateRoom(id, patch, actorId) {
    return oneAtATime(`room:${id}`, async () => {
      const room = rt.roomOf(id)
      const snapshot = room === undefined ? undefined : snapshotOf(room)
      try {
        return await updateRoomNow(id, patch, actorId)
      } catch (error) {
        const current = rt.roomOf(id)
        if (snapshot !== undefined && current !== undefined) restoreEntry(current, snapshot)
        throw error
      }
    })
  }

  async function deleteRoom(id) {
    const room = rt.roomOf(id)
    if (room === undefined) throw userError('Unknown group chat')
    // Before the group's Sessions leave the state, which the archive reads.
    const archived = rt.archiveGroupMemory(room)
    await rt.stopRoomTasks?.(room.id, 'group deleted')
      .catch(error => rt.warn('anbot: stopping tasks of deleted group %s failed: %s', room.name, error))
    const noteCleanups = []
    for (const botId of new Set([...Object.keys(room.sessions ?? {}), ...Object.keys(room.segments ?? {})])) {
      rt.forgetSessionChanges?.(room.sessions?.[botId])
      for (const segment of room.segments?.[botId] ?? []) rt.forgetSessionChanges?.(segment.sessionId)
      noteCleanups.push(rt.dropGroupSession(room, botId))
    }
    const partIds = (room.parts ?? []).map(segment => segment?.sessionId).filter(Boolean)
    if (partIds.length > 0) noteCleanups.push(rt.deleteSegmentNotes?.(partIds))
    const roomSessions = new Set([rt.sessionOfRoom(room), ...partIds].filter(Boolean))
    for (const sid of roomSessions) {
      delete state.switching[sid]
      delete state.questions[sid]
      if (state.views !== undefined) delete state.views[sid]
      if (state.closedCards !== undefined) delete state.closedCards[sid]
      delete state.exchangeTurns[sid]
      rt.forgetSessionParts?.(sid)
      rt.forgetSessionTurn?.(sid)
      rt.forgetHeldSteps?.(sid)
      rt.forgetSessionModel?.(sid)
    }
    delete state.rooms[id]
    rt.roomInbox.delete(id)
    rt.dropGroupLines(id)
    void rt.forgetRoomReports?.(room).catch(error => rt.warn('anbot: settling reports of deleted group %s failed: %s', room.name, error))
    await archived
    await Promise.allSettled(noteCleanups)
    const failed = await saveForDelete()
    // Armed scheduled tasks refuse a plain archive and would keep delivering into
    // the deleted group; the session-stop that stopActivity runs removes them.
    await ctx.workspaceRegistry.archiveSession(rt.sessionOfRoom(room), { stopActivity: true })
      .catch(error => rt.warn('anbot: group chat %s not archived: %s', room.name, error))
    if (failed !== undefined) throw failed
  }

  // The shared to-do list of a group lives on the room, so every member reads the same
  // list and deleting the group deletes it with the rest of the room.
  async function addRoomTodo(id, text, by) {
    const room = rt.roomOf(id)
    if (room === undefined) throw userError('Unknown group chat')
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
    if (clean === '') throw userError('Write the to-do first.')
    if (clean.length > ROOM_TODO_TEXT_MAX) throw userError(`Keep a to-do under ${ROOM_TODO_TEXT_MAX} characters.`)
    const todos = room.todos ??= []
    if (todos.length >= ROOM_TODO_MAX) throw userError(`The shared to-do list is full (${ROOM_TODO_MAX}). Remove one or clear the completed items.`)
    const item = { id: randomUUID(), text: clean, done: false, createdAt: Date.now(), ...(by ? { createdBy: by } : {}) }
    todos.push(item)
    await rt.save()
    return item
  }

  // Without `done` the item flips; ticking twice is not an error, so two members can
  // act on the same row without a race.
  async function setRoomTodoDone(id, todoId, done, by) {
    const room = rt.roomOf(id)
    if (room === undefined) throw userError('Unknown group chat')
    const item = (room.todos ?? []).find(entry => entry.id === todoId)
    if (item === undefined) throw userError('That to-do is no longer on the list.')
    const next = done === undefined ? item.done !== true : done === true
    if (item.done !== next) {
      item.done = next
      if (next) {
        item.doneAt = Date.now()
        if (by) item.doneBy = by
      } else {
        delete item.doneAt
        delete item.doneBy
      }
      await rt.save()
    }
    return item
  }

  async function removeRoomTodo(id, todoId) {
    const room = rt.roomOf(id)
    if (room === undefined) throw userError('Unknown group chat')
    const todos = room.todos ?? []
    const index = todos.findIndex(entry => entry.id === todoId)
    if (index === -1) throw userError('That to-do is no longer on the list.')
    const [item] = todos.splice(index, 1)
    await rt.save()
    return item
  }

  // Open rows stay. A full list is unblocked by dropping the completed ones, or by
  // removing a single row, and nothing is discarded on its own.
  async function clearDoneRoomTodos(id) {
    const room = rt.roomOf(id)
    if (room === undefined) throw userError('Unknown group chat')
    const todos = room.todos ?? []
    const removed = []
    let index = 0
    while (index < todos.length) {
      if (todos[index].done === true) removed.push(todos.splice(index, 1)[0])
      else index += 1
    }
    if (removed.length > 0) await rt.save()
    return removed
  }

  // The first Main Bot is the sidebar tile. `replace` gives a Main Bot's place to
  // another Bot in one step, so the team never has none; `primary` moves a Bot to the
  // front and keeps the others.
  async function setMain(id, main, { primary = false, replace } = {}) {
    const bot = liveBot(id)
    if (bot === undefined) throw userError('Unknown Bot')
    if (main && bot.private === true) throw userError(`${bot.name} is private, so it cannot be a Main Bot`)
    // A Main Bot is never archived, and an archived Bot takes no new work: it is restored
    // first, so a lead is never left with nothing to do.
    if (main && bot.archived === true && !rt.isMain(id)) throw userError(`${bot.name} is archived. Restore it on its card before you make it a Main Bot`)
    const others = state.mainBotIds.filter(other => other !== id)
    let next
    if (!main) {
      if (!rt.isMain(id)) return
      if (others.length === 0) throw userError('The team needs at least one Main Bot')
      next = others
    } else if (replace !== undefined && replace !== id) {
      const at = others.indexOf(replace)
      if (at === -1) throw userError('Only a Main Bot can be replaced')
      next = others.with(at, id)
    } else if (primary) {
      next = [id, ...others]
    } else {
      next = rt.isMain(id) ? state.mainBotIds : [...others, id]
    }
    // The sidebar shows every Main Bot, so a hidden Bot would vanish again once demoted.
    // A Main Bot is nobody's professional report: its managers go in this same save, so no
    // snapshot ever shows a Main Bot left under a lead.
    if (main) {
      delete bot.hidden
      delete bot.managers
    }
    // A held setup greeting says "you are the Main Bot"; it must not go out after demotion.
    for (const other of state.mainBotIds.filter(other => !next.includes(other))) {
      if (rt.botOf(other)?.kickoff?.main) delete rt.botOf(other).kickoff
    }
    state.mainBotIds = next
    // A new Main Bot leads; a demoted one goes back to the professional boundary, unless
    // it was created lite. Sessions already running keep the preset they started on.
    for (const other of Object.values(state.bots)) {
      const capability = rt.isMain(other.id) ? 'lead' : (other.capability === 'lead' ? 'bot' : other.capability)
      const agentPreset = presetForCapability(capability)
      if (other.capability === capability && other.agentPreset === agentPreset) continue
      other.capability = capability
      other.agentPreset = agentPreset
    }
    for (const other of Object.values(state.bots)) rt.ensureLeadSkill?.(other)
    if (next[0] && state.bots[next[0]]) delete state.bots[next[0]].sectionId
    await rt.save()
  }

  async function deleteBot(id) {
    const bot = liveBot(id)
    rt.workspaceHold?.assertUnheld(rt.chatOf(id))
    if (bot === undefined) throw userError('Unknown Bot')
    if (bot.checkpointRestore !== undefined) throw userError('Resolve the interrupted checkpoint restore before deleting this Bot.')
    if (rt.isMain(id)) throw userError('A Main Bot cannot be deleted; remove its Main Bot role first')
    rt.workspaceHold?.assertCanDelete(bot)
    deleting.add(id)
    try {
      sentKickoffs.delete(id)
      for (const hook of botDeleteHooks) await hook(id)
      rt.forgetBotTasks?.(bot)
      rt.forgetBotPermissions?.(id)
      // Before the Bot and its group Sessions leave the state, which the archive reads.
      const archived = rt.archiveBotMemory(id)
      const current = rt.chatOf(id)
      // Questions and exchange turns are kept per Session, so every part of the chat is cleared.
      const parts = new Set([id, current, ...(bot.segments ?? []).map(segment => segment.sessionId), ...openSessions(bot)])
      // `archiving` stands until the archive's path is known: the memory may already be
      // there, and no region of its own closes it yet.
      const closedArchive = bot.private === true ? {
        id: bot.id,
        name: bot.name,
        ...(bot.workDir === undefined ? {} : { workDir: bot.workDir }),
        sessionIds: [...parts, ...rt.groupSessionsOf(id), ...retiredTaskSessionIds(bot)],
        archiving: true,
      } : undefined
      await rt.releaseBot(id, [...parts, ...rt.groupSessionsOf(id)])
      if (closedArchive !== undefined) state.privateArchives = [...(state.privateArchives ?? []).filter(entry => entry.id !== id), closedArchive]
      delete state.bots[id]
      rt.forgetBotRequests?.(id)
      rt.dropBotLedgers?.(id)
      const noteCleanups = [rt.deleteSegmentNotes?.([...parts])]
      // The shared capability list is the user's and keeps its items; only a
      // still-unapproved local MCP this Bot alone asked for leaves with it.
      rt.dropOrphanCapabilities?.(bot)
      for (const part of parts) {
        delete state.questions[part]
        if (state.views !== undefined) delete state.views[part]
        if (state.closedCards !== undefined) delete state.closedCards[part]
        delete state.exchangeTurns[part]
        delete state.switching[part]
        rt.forgetSessionChanges?.(part)
        rt.forgetSessionParts?.(part)
        rt.forgetSessionTurn?.(part)
        rt.forgetHeldSteps?.(part)
        rt.forgetSessionModel?.(part)
      }
      const touched = []
      for (const room of Object.values(state.rooms)) {
        if (!room.members.includes(id)) {
          if (room.sessions?.[id] !== undefined || room.segments?.[id] !== undefined) noteCleanups.push(rt.dropGroupSession(room, id))
          continue
        }
        const wasAdmin = room.admin === id
        room.members = room.members.filter(member => member !== id)
        if (wasAdmin) {
          room.admin = null
          rt.goalAdminCleared?.(room, 'the admin was deleted')
        }
        rt.goalMemberRemoved?.(room, id)
        rt.cancelMemberTasks?.(room, id, 'Bot was deleted')
        rt.forgetSessionChanges?.(room.sessions?.[id])
        for (const segment of room.segments?.[id] ?? []) rt.forgetSessionChanges?.(segment.sessionId)
        noteCleanups.push(rt.dropGroupSession(room, id))
        touched.push(room)
      }
      await Promise.allSettled(noteCleanups)
      await rt.forgetBotRoomReports?.(id, touched)
        .catch(error => rt.warn('anbot: cleaning group reports for deleted Bot %s failed: %s', bot.name, error))
      await followMemberNames(touched)
      await rt.forgetBotSecrets(id)
      const archivePath = await archived
      if (closedArchive !== undefined) {
        // No path means nothing was moved: a memory that stayed in place is a region already.
        if (archivePath !== undefined) closedArchive.archivePath = archivePath
        delete closedArchive.archiving
      }
      const failed = await saveForDelete()
      for (const room of touched) await rt.selectRoomSession?.(rt.sessionOfRoom(room), room)
      // Same as deleteRoom: stopActivity removes the Session's armed scheduled tasks.
      // Past parts are archived too: a part move can leave tasks on the old Session,
      // which otherwise stays armed and invisible. Already-archived ids are a no-op.
      for (const part of parts) {
        await ctx.workspaceRegistry.archiveSession(part, { stopActivity: true })
          .catch(error => rt.warn('anbot: Bot %s not archived: %s', bot.name, error))
      }
      if (failed !== undefined) throw failed
      // The Bot is gone from the roster and saved: a cleanup failure must not make the
      // caller report a deletion that did not happen.
      await rt.dropBotPreset(bot.presetBinding)
        .catch(error => rt.warn('anbot: preset of deleted Bot %s not dropped: %s', bot.name, error?.message ?? error))
      return { archivePath }
    } finally {
      deleting.delete(id)
    }
  }

  // A deletion whose save fails stays in memory, and the next save writes it, so its
  // Sessions are stopped anyway: left armed, their scheduled tasks would keep running
  // with nothing in the team to show or delete them. Only a host that lost the team
  // to another dsh keeps them, since the other host's copy still has them.
  async function saveForDelete() {
    try {
      await rt.save()
      return undefined
    } catch (error) {
      if (error?.code === 'ELOCKLOST' || rt.readOnly() !== undefined) throw error
      return error
    }
  }

  async function bootstrap() {
    await rt.load()
    void rt.syncModels()
    // Show 'Anbot' as the team workspace's title, also for a team made by an earlier build.
    await showTeamWorkspace().catch(error => rt.warn('anbot: team workspace not checked: %s', error))
    if (state.mainBotIds.some(id => rt.botOf(id))) return
    // Only the team's first Main Bot is stored with the Anbot main mark; other Bots
    // get a look from their id, and a Bot made Main Bot later keeps its own. Its chat
    // opens on the greeting, so it sends no model-written hello.
    bootstrapping ??= createBot({ name: defaults.mainName, role: defaults.mainRole, main: true, color: 'deepseek', avatar: { shape: 'anbot' }, greet: false })
      .finally(() => { bootstrapping = null })
    await bootstrapping
  }

  Object.assign(rt, {
    // Reverse install order (side before BTW) matches the old delete wrappers.
    onBotDelete: hook => { botDeleteHooks.unshift(hook) },
    ensureWorkspace, keepTeamFolder, createSession, createBot, duplicateBot, updateBot, setFlags, botChange, agentPresetChoices,
    canConfigureBot, botCategoryOf,
    saveSection, reorderSections, deleteSection,
    roomBusy, autoRoomName, retitleRoom, createRoom, updateRoom, deleteRoom,
    addRoomTodo, setRoomTodoDone, removeRoomTodo, clearDoneRoomTodos,
    setMain, deleteBot, botDeleting: id => deleting.has(id), bootstrap, releaseKickoff, adoptDefaultModel, greetingOut, holdKickoffAgain, clearSentKickoff, userWrote, userAnswered,
  })
}
