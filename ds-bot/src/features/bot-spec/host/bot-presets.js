import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'
import { dump, load } from 'js-yaml'

export const ownedPresetId = value => typeof value === 'string' && /^anbot-preset-[A-Za-z0-9-]+$/u.test(value)

const STANDARD = 'standard'
const ENGINE_ROW_NAMES = new Set(['ds-bot/workflow-engine', '@deepseek-ai/dsh-workflow-ptc'])
const ENGINE_ROW_FILE = 'engine-row.yml'

const hash = content => createHash('sha256').update(content).digest('hex')

// A registration whose composed tree DSH reports as broken is the one failure the
// remembered copy falls back from. Anything else (a missing definition, a failed
// list) is left to the caller and the copy on disk stays as it is.
const brokenPreset = message => Object.assign(new Error(message), { code: 'ds-bot/preset-broken' })
const isBrokenPreset = error => error?.code === 'ds-bot/preset-broken'

// The overlay replaces the engine row in the standard preset, so a copy keeps every
// row around it and borrows the row from the baseline each time it opens.
function delegationGroup(plugins) {
  return plugins.find(row => row?.group === true && row?.id === 'delegation' && Array.isArray(row.config))
}

function engineSlot(plugins) {
  const group = delegationGroup(plugins)
  if (group === undefined) return undefined
  const index = group.config.findIndex(row => ENGINE_ROW_NAMES.has(row?.name))
  return index === -1 ? undefined : { index, row: group.config[index] }
}

function withoutEngineRow(plugins) {
  const group = delegationGroup(plugins)
  if (group === undefined) return plugins
  const index = group.config.findIndex(row => ENGINE_ROW_NAMES.has(row?.name))
  if (index === -1) return plugins
  return plugins.map(row => (row === group ? { ...row, config: group.config.filter((_, at) => at !== index) } : row))
}

function withEngineRow(plugins, engine, fallbackIndex) {
  const group = delegationGroup(plugins)
  if (group === undefined) throw brokenPreset('The remembered Agent preset has no delegation group for the Workflow engine row')
  const children = [...group.config]
  children.splice(Math.min(engine.index ?? fallbackIndex, children.length), 0, engine.row)
  return plugins.map(row => (row === group ? { ...row, config: children } : row))
}

function parsePlugins(content) {
  let plugins
  try {
    plugins = load(content, { schema: entryListSchema })
  } catch {
    throw new Error('The DSH Agent preset definition could not be parsed')
  }
  if (!Array.isArray(plugins)) throw new Error('The DSH Agent preset must declare a plugin list')
  return plugins
}

const dumpPlugins = plugins => dump(plugins, { schema: entryListSchema, noRefs: true, lineWidth: -1 })

const changedError = base => new Error(`The DSH Agent preset ${base} changed. Restore its previous definition to reopen this Bot preset.`)

export function install(rt) {
  const { ctx, state } = rt
  const mounts = new Map()
  const notices = new Map()
  const registry = () => ctx.get?.('agentPresets')
  const copyPath = id => join(rt.home, 'preset-copies', `${id}.yml`)
  const engineRowPath = () => join(rt.dshHome, 'profiles', ENGINE_ROW_FILE)

  async function loadBase(service, base) {
    const { content } = await service.readDocument(base)
    return { content, revision: hash(content), plugins: parsePlugins(content) }
  }

  // Only a file that is absent or does not say what a copy must say is treated
  // as missing; a read that fails otherwise (a lock, a permission change, an
  // I/O error) is raised so a temporary condition never rewrites the rows.
  function readCopy(binding) {
    if (!ownedPresetId(binding.id)) return undefined
    let content
    try {
      content = readFileSync(copyPath(binding.id), 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return undefined
      throw error
    }
    let document
    try {
      document = load(content, { schema: entryListSchema })
    } catch {
      return undefined
    }
    if (document?.base !== binding.base || typeof document.revision !== 'string' || !Array.isArray(document.plugins)) {
      return undefined
    }
    return document
  }

  // A crash between write and rename leaves the old file in place, never a truncated copy.
  function writeCopy(binding, revision, plugins) {
    const dir = join(rt.home, 'preset-copies')
    mkdirSync(dir, { recursive: true })
    const path = copyPath(binding.id)
    const temp = `${path}.${randomUUID()}.tmp`
    try {
      writeFileSync(temp, dump({ base: binding.base, revision, plugins }, { schema: entryListSchema, noRefs: true, lineWidth: -1 }), 'utf8')
      renameSync(temp, path)
    } finally {
      rmSync(temp, { force: true })
    }
  }

  function removeCopy(binding) {
    if (!ownedPresetId(binding.id)) return
    rmSync(copyPath(binding.id), { force: true })
    notices.delete(binding.id)
  }

  // The Host records the row it replaced for the launch after that swap, so a copy
  // made before the swap can still recognize the baseline it was made from.
  function swappedEngineRow() {
    let document
    try {
      document = load(readFileSync(engineRowPath(), 'utf8'), { schema: entryListSchema })
    } catch {
      return undefined
    }
    if (typeof document?.index !== 'number' || document.row === undefined) return undefined
    return document
  }

  function beforeSwap(plugins, record) {
    const group = delegationGroup(plugins)
    if (group === undefined) return undefined
    const children = [...group.config]
    children[record.index] = record.row
    return plugins.map(row => (row === group ? { ...row, config: children } : row))
  }

  async function registerPlugins(service, binding, plugins) {
    const dispose = await service.register({ id: binding.id, name: `Anbot · ${binding.base}`, plugins })
    try {
      const registered = (await service.list()).find(preset => preset.id === binding.id)
      // A definition that disappears between register and list is not the copy's
      // fault; only a composed tree DSH calls broken is.
      if (registered === undefined) throw new Error('DSH did not register the Bot preset')
      if (registered.broken !== undefined) throw brokenPreset('DSH could not load the Bot preset')
      return dispose
    } catch (error) {
      await dispose()
      throw error
    }
  }

  // The current baseline is what a copy falls back to, and what a new-style binding
  // without a readable file is rebuilt from. The copy is written only after DSH
  // accepts the rows, so a broken baseline leaves the remembered copy alone.
  async function mountCurrent(service, binding, current) {
    const rows = binding.base === STANDARD ? withoutEngineRow(current.plugins) : current.plugins
    const slot = binding.base === STANDARD ? engineSlot(current.plugins) : undefined
    const dispose = await registerPlugins(service, binding, slot === undefined ? rows : withEngineRow(rows, slot, slot.index))
    try {
      writeCopy(binding, current.revision, rows)
    } catch (error) {
      // Keep the registration from blocking a retry after the copy is writable again.
      await dispose()
      throw error
    }
    notices.set(binding.id, { state: 'updated', base: binding.base })
    return dispose
  }

  async function mountCopy(service, binding, current) {
    const copy = readCopy(binding)
    if (copy !== undefined) {
      const currentRows = binding.base === STANDARD ? withoutEngineRow(current.plugins) : current.plugins
      const slot = binding.base === STANDARD ? engineSlot(current.plugins) : undefined
      if (isDeepStrictEqual(copy.plugins, currentRows)) {
        if (copy.revision !== current.revision) writeCopy(binding, current.revision, currentRows)
        notices.delete(binding.id)
        return registerPlugins(service, binding, slot === undefined ? copy.plugins : withEngineRow(copy.plugins, slot, slot.index))
      }
      try {
        const plugins = slot === undefined ? copy.plugins : withEngineRow(copy.plugins, slot, slot.index)
        const dispose = await registerPlugins(service, binding, plugins)
        notices.set(binding.id, { state: 'changed', base: binding.base })
        return dispose
      } catch (error) {
        // The saved rows no longer fit this DSH; the Bot moves to the baseline it runs on.
        if (!isBrokenPreset(error)) throw error
        return mountCurrent(service, binding, current)
      }
    }

    // A copy from before this rule kept only the baseline hash.
    if (binding.revision === undefined) {
      // New-style bindings name the copy file; without a readable one there is
      // nothing to migrate, so the Bot moves to the current baseline.
      return mountCurrent(service, binding, current)
    }
    if (current.revision === binding.revision) {
      const plugins = binding.base === STANDARD ? withoutEngineRow(current.plugins) : current.plugins
      writeCopy(binding, current.revision, plugins)
      const slot = binding.base === STANDARD ? engineSlot(current.plugins) : undefined
      return registerPlugins(service, binding, slot === undefined ? plugins : withEngineRow(plugins, slot, slot.index))
    }
    if (binding.base === STANDARD) {
      const record = swappedEngineRow()
      if (record !== undefined) {
        const before = beforeSwap(current.plugins, record)
        if (before !== undefined && hash(dumpPlugins(before)) === binding.revision) {
          const plugins = withoutEngineRow(current.plugins)
          writeCopy(binding, current.revision, plugins)
          const slot = engineSlot(current.plugins)
          return registerPlugins(service, binding, slot === undefined ? plugins : withEngineRow(plugins, slot, slot.index))
        }
      }
    }
    throw changedError(binding.base)
  }

  async function mount(binding, source) {
    const service = registry()
    if (typeof service?.register !== 'function' || typeof service.readDocument !== 'function') {
      throw new Error('This DSH cannot register Bot presets')
    }
    const current = source ?? await loadBase(service, binding.base)
    return mountCopy(service, binding, current)
  }

  async function ensureBotPreset(binding, source) {
    if (binding === undefined) return undefined
    if (!ownedPresetId(binding.id)) throw new Error('Invalid Bot preset ID')
    let pending = mounts.get(binding.id)
    if (pending === undefined) {
      pending = mount(binding, source)
      mounts.set(binding.id, pending)
      pending.catch(() => {
        if (mounts.get(binding.id) === pending) mounts.delete(binding.id)
      })
    }
    await pending
    return binding.id
  }

  async function createBotPreset(base, previous) {
    const service = registry()
    if (typeof service?.register !== 'function' || typeof service.readDocument !== 'function') return undefined
    const current = await loadBase(service, base)
    const copy = previous?.base === base ? readCopy(previous) : undefined
    const rows = base === STANDARD ? withoutEngineRow(current.plugins) : current.plugins
    const binding = { id: `anbot-preset-${randomUUID()}`, base }
    const remembered = copy === undefined ? { revision: current.revision, plugins: rows } : { revision: copy.revision, plugins: copy.plugins }
    writeCopy(binding, remembered.revision, remembered.plugins)
    try {
      await ensureBotPreset(binding, current)
    } catch (error) {
      // The Bot is not created without its preset; do not leave the copy behind.
      removeCopy(binding)
      throw error
    }
    return binding
  }

  async function unmount(binding) {
    const pending = mounts.get(binding.id)
    if (pending === undefined) return
    mounts.delete(binding.id)
    const dispose = await pending.catch(() => undefined)
    await dispose?.()
  }

  async function dropBotPreset(binding) {
    if (binding === undefined) return
    removeCopy(binding)
    await unmount(binding)
  }

  async function refreshBotPreset(binding) {
    if (binding === undefined) return
    if (!ownedPresetId(binding.id)) throw new Error('Invalid Bot preset ID')
    const service = registry()
    if (typeof service?.readDocument !== 'function') throw new Error('This DSH cannot read Bot presets')
    const current = await loadBase(service, binding.base)
    const rows = binding.base === STANDARD ? withoutEngineRow(current.plugins) : current.plugins
    writeCopy(binding, current.revision, rows)
    notices.delete(binding.id)
    await unmount(binding)
  }

  // Read-only recovery for a Session that recorded one of the old per-Bot preset
  // ids: register the saved copy (or the current baseline when there is no readable
  // copy) under that id and change nothing on disk. A missing declaration would make
  // the Session fail to resume with `agent-preset/not-found`, so this stays until no
  // Session log names an `anbot-preset-*` id. The reference count is the set of
  // `agentPreset` values in the Session headers (the session log's `agentPreset`
  // projection and the session→Bot mapping in state), as plan §6 describes; when it
  // reaches zero, this function and the `preset-copies/` directory can go.
  async function restoreBotPreset(binding) {
    if (binding === undefined) return undefined
    if (!ownedPresetId(binding.id)) throw new Error('Invalid Bot preset ID')
    if (mounts.has(binding.id)) return binding.id
    const service = registry()
    if (typeof service?.register !== 'function' || typeof service?.readDocument !== 'function') {
      throw new Error('This DSH cannot register Bot presets')
    }
    const pending = (async () => {
      const current = await loadBase(service, binding.base)
      const rows = binding.base === STANDARD ? withoutEngineRow(current.plugins) : current.plugins
      const slot = binding.base === STANDARD ? engineSlot(current.plugins) : undefined
      let remembered = rows
      try {
        const copy = readCopy(binding)
        if (copy !== undefined && !isDeepStrictEqual(copy.plugins, rows)) remembered = copy.plugins
      } catch (error) {
        rt.warn('anbot: the preset copy %s is unreadable: %s', binding.id, error.message)
      }
      try {
        return await registerPlugins(service, binding, slot === undefined ? remembered : withEngineRow(remembered, slot, slot.index))
      } catch (error) {
        // The saved rows no longer fit this DSH; the Session resumes on the baseline
        // it would have run on, still without touching the copy.
        if (remembered === rows || !isBrokenPreset(error)) throw error
        return registerPlugins(service, binding, slot === undefined ? rows : withEngineRow(rows, slot, slot.index))
      }
    })()
    mounts.set(binding.id, pending)
    pending.catch(() => {
      if (mounts.get(binding.id) === pending) mounts.delete(binding.id)
    })
    await pending
    return binding.id
  }

  async function restoreBotPresets() {
    for (const bot of Object.values(state.bots)) {
      const binding = bot.presetBinding
      if (binding === undefined) continue
      try {
        await restoreBotPreset(binding)
      } catch (error) {
        rt.warn('anbot: preset for %s is unavailable: %s', bot.name, error.message)
      }
    }
  }

  Object.assign(rt, {
    createBotPreset,
    dropBotPreset,
    ensureBotPreset,
    refreshBotPreset,
    restoreBotPreset,
    restoreBotPresets,
    botPresetNotice: id => notices.get(id),
  })
  ctx.effect(() => () => Promise.allSettled([...mounts.keys()].map(id => unmount({ id }))), 'anbot: owned Agent presets')
}
