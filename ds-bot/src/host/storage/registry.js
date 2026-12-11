// The storage registry: the one place that knows which modules keep data and how much
// each keeps. A module registers a provider describing its own folder; nothing here reads
// another module's files or names another module's paths.
//
// Every call to a provider is isolated. One provider that throws (a folder that vanished,
// a database that will not open) marks its own row as failed and leaves the rest of the
// page working, because a size page that fails whole hides the space the user came to find.
import { CATEGORIES, categoryOf, checkProvider, readMeasurement } from './contract.js'
import { formatBytes } from './measure.js'

// A fresh page open within this window reuses the last walk: measuring a few GB of session
// history takes seconds, and the page reports when it was counted.
const DEFAULT_TTL_MS = 30_000

const refusal = (message, code = 'bot/refused') => Object.assign(new Error(message), { code })

// The module a provider belongs to, from its id: `core:sessions` is core's.
const moduleOf = id => id.slice(0, id.indexOf(':'))

const errorText = error => (typeof error?.message === 'string' && error.message !== '' ? error.message : String(error ?? 'unknown error'))

/**
 * @param {{ ttlMs?: number, now?: () => number, log?: (message: string) => void }} [options]
 */
export function createStorageRegistry({ ttlMs = DEFAULT_TTL_MS, now = Date.now, log } = {}) {
  const providers = new Map()
  let measuredAt
  let last
  let running

  const register = (provider) => {
    checkProvider(provider)
    if (providers.has(provider.id)) throw refusal(`A storage provider is already registered as ${provider.id}`, 'bot/invalid')
    providers.set(provider.id, provider)
    // A new provider makes the last walk out of date.
    measuredAt = undefined
    return provider
  }

  const get = id => providers.get(id)

  const list = () => [...providers.values()]

  // One provider's measurement, in the shape the page reads, never throwing.
  const measureOne = async (provider) => {
    const row = {
      id: provider.id,
      module: moduleOf(provider.id),
      name: provider.name,
      category: provider.category,
      what: provider.what,
      loss: provider.loss,
      action: provider.action ?? 'none',
      unit: provider.unit,
      cleanable: typeof provider.clean === 'function',
      needsConfirm: typeof provider.clean === 'function' ? provider.cleanNeedsConfirm !== false : false,
      noCleanBecause: provider.noCleanBecause,
      bytes: 0,
      text: formatBytes(0),
      failed: false,
    }
    try {
      const measurement = readMeasurement(await provider.measure())
      row.bytes = measurement.bytes
      row.text = formatBytes(measurement.bytes)
      if (measurement.items !== undefined) row.items = measurement.items
      if (measurement.detail !== undefined) row.detail = measurement.detail
    } catch (error) {
      // The row stays, so the space is not silently missing: it says it could not count.
      row.failed = true
      row.error = errorText(error)
      log?.(`storage: ${provider.id} could not be measured: ${row.error}`)
    }
    return row
  }

  // The categories the bar is drawn from: every known kind, in the declared order, with
  // the bytes of the providers that belong to it (a module may contribute several).
  const categoriesOf = (rows, total) => CATEGORIES.map((category) => {
    const mine = rows.filter(row => row.category === category.id)
    const bytes = mine.reduce((sum, row) => sum + row.bytes, 0)
    return {
      id: category.id,
      label: category.label,
      color: category.color,
      description: category.description,
      bytes,
      text: formatBytes(bytes),
      share: total > 0 ? bytes / total : 0,
      providers: mine.length,
      failed: mine.filter(row => row.failed).length,
    }
  })

  const order = row => CATEGORIES.findIndex(category => category.id === row.category)

  /**
   * Measures every provider, in parallel, and answers the whole page in one object.
   * @param {{ force?: boolean }} [options] `force` walks again even inside the reuse window
   */
  const measure = async ({ force = false } = {}) => {
    if (!force && last !== undefined && measuredAt !== undefined && now() - measuredAt < ttlMs) return last
    if (!force && running !== undefined) return running
    const walk = (async () => {
      const rows = await Promise.all(list().map(provider => measureOne(provider)))
      rows.sort((a, b) => order(a) - order(b) || b.bytes - a.bytes || a.name.localeCompare(b.name))
      const total = rows.reduce((sum, row) => sum + row.bytes, 0)
      const countedAt = now()
      const failures = rows.filter(row => row.failed).map(row => ({ id: row.id, module: row.module, name: row.name, error: row.error }))
      const answer = {
        countedAt,
        total,
        totalText: formatBytes(total),
        categories: categoriesOf(rows, total),
        providers: rows,
        failures,
      }
      last = answer
      measuredAt = countedAt
      return answer
    })()
    running = walk
    try {
      return await walk
    } finally {
      running = undefined
    }
  }

  /**
   * Hands a clean-up back to the provider that owns the data, after the page asked the user
   * to confirm when that provider needs it.
   * @param {string} id
   * @param {{ confirm?: boolean }} [options]
   */
  const clean = async (id, { confirm = false } = {}) => {
    const provider = providers.get(id)
    if (provider === undefined) throw refusal(`There is no storage provider called ${id}`, 'bot/not-found')
    if (typeof provider.clean !== 'function') throw refusal(provider.noCleanBecause ?? `${provider.name} cannot be cleaned up from here`)
    if (provider.cleanNeedsConfirm !== false && confirm !== true) throw refusal(`Cleaning ${provider.name} needs your confirmation`)
    try {
      const result = await provider.clean()
      // What is on disk changed under the last walk.
      measuredAt = undefined
      const removed = result !== null && typeof result === 'object' ? result : {}
      return {
        id,
        name: provider.name,
        bytes: Number.isFinite(removed.bytes) ? Math.round(removed.bytes) : 0,
        text: formatBytes(Number.isFinite(removed.bytes) ? removed.bytes : 0),
        message: typeof removed.message === 'string' ? removed.message : undefined,
      }
    } catch (error) {
      // A clean that failed is the user's business: say which one and why.
      throw refusal(`${provider.name} could not be cleaned: ${errorText(error)}`)
    }
  }

  /**
   * The automatic pass behind the smart-clean switch: only providers that declare a sweep,
   * so what runs unattended is what its own module calls safe.
   */
  const sweep = async () => {
    const done = []
    for (const provider of list()) {
      if (typeof provider.sweep !== 'function') continue
      try {
        const result = await provider.sweep()
        const removed = result !== null && typeof result === 'object' ? result : {}
        if (Number.isFinite(removed.bytes) && removed.bytes > 0) {
          done.push({ id: provider.id, name: provider.name, bytes: Math.round(removed.bytes), text: formatBytes(removed.bytes) })
        }
      } catch (error) {
        log?.(`storage: smart clean skipped ${provider.id}: ${errorText(error)}`)
      }
    }
    if (done.length > 0) measuredAt = undefined
    return done
  }

  return {
    register,
    get,
    list,
    measure,
    clean,
    sweep,
    // What the page needs to describe a provider it is about to clean, without measuring.
    describe: id => {
      const provider = providers.get(id)
      if (provider === undefined) return undefined
      return {
        id: provider.id,
        name: provider.name,
        category: provider.category,
        what: provider.what,
        loss: provider.loss,
        cleanable: typeof provider.clean === 'function',
        needsConfirm: typeof provider.clean === 'function' ? provider.cleanNeedsConfirm !== false : false,
        noCleanBecause: provider.noCleanBecause,
        action: provider.action ?? 'none',
        revealPath: provider.revealPath,
      }
    },
    category: categoryOf,
  }
}
