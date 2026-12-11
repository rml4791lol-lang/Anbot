// The storage provider contract. A module describes where its data lives and how to
// measure and clean it; the storage page only aggregates these descriptions, so no page
// and no core file needs to know another module's folder layout. When a module moves its
// files, only that module's provider changes.

// The big kinds a provider belongs to, in the order the page shows them. The color is the
// segment of the device bar and the dot beside the row (see the storage page CSS).
export const CATEGORIES = [
  {
    id: 'conversations',
    label: 'Conversations',
    color: 'yellow',
    description: 'The messages and event logs of every conversation.',
  },
  {
    id: 'cache',
    label: 'Cache and backups',
    color: 'orange',
    description: 'Data Anbot can rebuild or re-download, and the copies it keeps to roll back.',
  },
  {
    id: 'worktrees',
    label: 'Project worktrees',
    color: 'green',
    description: 'The copies of a project a Bot works in, so the main project stays untouched.',
  },
  {
    id: 'files',
    label: 'My files',
    color: 'purple',
    description: 'Attachments and files you added. Never cleaned up for you.',
  },
  {
    id: 'artifacts',
    label: 'Task artifacts',
    color: 'blue',
    description: 'What tasks and Bots produced: reports, screenshots, exports.',
  },
  {
    id: 'runtime',
    label: 'Plugins and runtime',
    color: 'cyan',
    description: 'Installed plugins and the runtimes they bring, with the data those write.',
  },
]

export const CATEGORY_IDS = CATEGORIES.map(category => category.id)

export const categoryOf = id => CATEGORIES.find(category => category.id === id)

// How a row's button leads on when the provider offers no clean: 「管理」 opens the place
// that does own the data, 「打开文件夹」 shows where it is.
export const ACTIONS = ['none', 'manage', 'reveal']

const isText = value => typeof value === 'string' && value.trim() !== ''
const isCount = value => value === undefined || (Number.isInteger(value) && value >= 0)

/** A refusal a provider did not cause: its description does not fit the contract. */
export function contractError(provider, problem) {
  const id = typeof provider?.id === 'string' ? provider.id : '(no id)'
  return Object.assign(new Error(`Storage provider ${id}: ${problem}`), { code: 'bot/invalid' })
}

/**
 * Reads one provider description and returns it unchanged once it fits the contract, so a
 * mistake surfaces where the provider registers instead of on the page.
 * @param {object} provider
 */
export function checkProvider(provider) {
  if (provider === null || typeof provider !== 'object') throw contractError(provider, 'must be an object')
  if (!isText(provider.id) || !/^[a-z0-9]+(?:[.:][a-z0-9-]+)+$/u.test(provider.id)) throw contractError(provider, 'id must look like module:name (lowercase, dots or one colon)')
  if (!isText(provider.name)) throw contractError(provider, 'name is required')
  if (!CATEGORY_IDS.includes(provider.category)) throw contractError(provider, `category must be one of ${CATEGORY_IDS.join(', ')}`)
  if (!isText(provider.what)) throw contractError(provider, 'what is required: one line on what this is')
  // A row that can be cleaned says what cleaning costs; one that cannot says why instead,
  // so every row on the page explains itself.
  if (typeof provider.clean === 'function' && !isText(provider.loss)) throw contractError(provider, 'loss is required: what cleaning it costs')
  if (typeof provider.measure !== 'function') throw contractError(provider, 'measure() is required')
  if (provider.clean !== undefined && typeof provider.clean !== 'function') throw contractError(provider, 'clean must be a function when given')
  if (provider.sweep !== undefined && typeof provider.sweep !== 'function') throw contractError(provider, 'sweep must be a function when given')
  // A provider that offers no clean still says why, so the page can print the reason
  // instead of an empty row.
  if (provider.clean === undefined && !isText(provider.noCleanBecause)) throw contractError(provider, 'noCleanBecause is required when clean is absent')
  if (provider.action !== undefined && !ACTIONS.includes(provider.action)) throw contractError(provider, `action must be one of ${ACTIONS.join(', ')}`)
  // 「打开文件夹」 needs somewhere to open; it is the provider's own folder, so the page
  // never names a path itself.
  if (provider.action === 'reveal' && !isText(provider.revealPath) && typeof provider.revealPath !== 'function') throw contractError(provider, 'revealPath is required when action is reveal: a path or a function of none')
  // What `items` counts, so the page can write 「34 conversations」 instead of 「34」.
  if (provider.unit !== undefined && !isText(provider.unit)) throw contractError(provider, 'unit must be a word such as conversation or worktree')
  return provider
}

/**
 * What measure() may answer, in the shape the registry aggregates.
 * @param {any} result
 * @returns {{ bytes: number, items?: number, detail?: string }}
 */
export function readMeasurement(result) {
  if (result === null || typeof result !== 'object') throw new Error('measure() must answer an object')
  const bytes = result.bytes
  if (!Number.isFinite(bytes) || bytes < 0) throw new Error('measure() must answer bytes as a number of zero or more')
  if (!isCount(result.items)) throw new Error('measure() answered items that is not a count')
  const measurement = { bytes: Math.round(bytes) }
  if (result.items !== undefined) measurement.items = result.items
  if (isText(result.detail)) measurement.detail = result.detail
  return measurement
}
