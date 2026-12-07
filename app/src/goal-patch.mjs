// Reconcile C2 / #133: Bots run Anbot's own group goal, and DSH's session
// goal does not survive conversation parts — in the app the `/goal` command,
// and its tool are dead weight. Removing them needs
// new rows in the bundled presets, which the app must not rewrite, so the
// Host restates the preset rows without the goal rows through a `--patch`
// overlay it writes into its own data area next to the profiles
// (`<DSH_HOME>/profiles/goal.patch.yml`): DSH reads it only through
// `patchFiles` and nothing scans this location. The composer's goal bar
// stays — a DSH goal left from before must still be pausable, and no new
// one can start without the command or the tool. Preset rows carry `!!js`
// expressions; the overlay keeps them by writing through the same
// entry-list dialect the include parses. This reconciliation runs on the
// next launch.
//
// The same overlay can mount Anbot's Workflow engine: the standard preset's
// `delegation` group gets `ds-bot/workflow-engine` in place of DSH's
// `workflow-ptc` row. It has to be the same restatement — a second patch
// over the same preset would replace the first patch's whole `config`. The
// row it replaced, with its position, is left in
// `<DSH_HOME>/profiles/engine-row.yml` for the Bot preset copies whose
// hash was taken before the swap.
//
// The engine plugin is a separate change that is not in this package yet,
// so the switch defaults off: mounting a row for a plugin the installation
// does not have leaves the standard preset broken and the app cannot reach
// the team window. When the engine half lands in this package, that change
// turns the default on here and in its callers, in one step.
import { dirname, join } from 'node:path'
import { rmSync, writeFileSync } from 'node:fs'
import { composeEntries } from '@deepseek-ai/dsh-app-boot'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'
import { dump } from 'js-yaml'
import { composeOwnedRow } from './profile-overlay.mjs'

export const GOAL_PATCH_NAME = 'goal.patch.yml'
export const ENGINE_ROW_NAME = 'engine-row.yml'

const PRESET = '@deepseek-ai/dsh-agent-preset'
const GOAL_ROWS = new Set(['@deepseek-ai/dsh-command-goal', '@deepseek-ai/dsh-tool-goal'])
const ENGINE_PLUGIN = 'ds-bot/workflow-engine'
const BASE_ENGINE_PLUGIN = '@deepseek-ai/dsh-workflow-ptc'
const ENGINE_SWITCHES = ['journal', 'resume', 'escalate', 'holes', 'world', 'report', 'budget']
// A capability is on from the release that gives it its behavior (#68: the journal and the
// resume; #69: the questions and the holes; #74: the budget). A switch without behavior
// stays off: a registered schema costs context.
const ENGINE_OPEN = new Set(['journal', 'resume', 'escalate', 'holes', 'budget'])

/** The row the app mounts instead of DSH's Workflow engine in the standard preset. */
export function engineRow() {
  return { id: 'workflow-engine', name: ENGINE_PLUGIN, config: Object.fromEntries(ENGINE_SWITCHES.map(name => [name, ENGINE_OPEN.has(name)])) }
}

// A group row keeps its child rows in `config`, a plain list.
const hasGoalRow = (rows) => rows.some(row => GOAL_ROWS.has(row?.name)
  || (row?.group === true && Array.isArray(row.config) && hasGoalRow(row.config)))

const stripGoalRows = (rows) => rows
  .map(row => (row?.group === true && Array.isArray(row.config)
    ? { ...row, config: stripGoalRows(row.config) }
    : row))
  .filter(row => GOAL_ROWS.has(row?.name) === false)

const delegationGroup = (rows) => rows.find(row => row?.group === true && row?.id === 'delegation' && Array.isArray(row.config))

// Replace the engine row where the baseline declares it. Returns the rows and the
// row it swapped out, or `undefined` when this baseline has no engine row to swap.
function mountEngine(rows) {
  const group = delegationGroup(rows)
  if (group === undefined) return undefined
  const index = group.config.findIndex(row => row?.name === BASE_ENGINE_PLUGIN)
  if (index === -1) return undefined
  const row = group.config[index]
  const plugins = rows.map(entry => (entry === group
    ? { ...entry, config: group.config.map((child, at) => (at === index ? engineRow() : child)) }
    : entry))
  return { plugins, swapped: { base: 'standard', group: 'delegation', index, row } }
}

/**
 * The overlay rows that restate every preset carrying goal rows without them,
 * plus the standard preset with Anbot's engine row when the switch is on.
 * Composed over the bundles and the profile's own patch, so user edits to a
 * preset survive — minus the rows.
 * @param {import('@deepseek-ai/dsh-app-boot').Profile} profile
 * @param {boolean} [engine] mount Anbot's engine in place of `workflow-ptc`; off until the engine plugin is in this package
 * @returns {import('@deepseek-ai/cordis-plugin-include').PatchOptions[] | undefined}
 */
export function goalPatch(profile, engine = false) {
  const entries = composeEntries([...profile.layers.map(layer => layer.patches), profile.patches])
  const rows = entries
    .filter(entry => entry.name === PRESET && Array.isArray(entry.config?.plugins))
    .map(entry => {
      const plugins = stripGoalRows(entry.config.plugins)
      if (engine && entry.config.id === 'standard') {
        const mounted = mountEngine(plugins)
        if (mounted !== undefined) {
          return composeOwnedRow(entry, { id: entry.id, name: entry.name, config: { plugins: mounted.plugins } })
        }
      }
      // The standard preset always gets its engine row, even without a goal row;
      // every other preset is restated only when it carries one.
      if (hasGoalRow(entry.config.plugins) === false && !(engine && entry.config.id === 'standard')) return undefined
      return composeOwnedRow(entry, { id: entry.id, name: entry.name, config: { plugins } })
    })
    .filter(Boolean)
  return rows.length === 0 ? undefined : rows
}

/**
 * Write the goal overlay next to the profiles and report it for `patchFiles`;
 * when none is needed, drop a stale one from an earlier launch. The engine row
 * the overlay swapped out is left beside it for the next launch's Bot preset
 * copies, or dropped when this launch swaps nothing.
 * @param {import('@deepseek-ai/dsh-app-boot').Profile} profile
 * @param {boolean} [engine] mount Anbot's engine in place of `workflow-ptc`; off until the engine plugin is in this package
 * @returns {string[]} the `patchFiles` argument for this launch
 */
export function reconcileGoal(profile, engine = false) {
  const rows = goalPatch(profile, engine)
  const file = join(dirname(profile.dir), GOAL_PATCH_NAME)
  const engineFile = join(dirname(profile.dir), ENGINE_ROW_NAME)
  let swapped
  if (engine) {
    const entries = composeEntries([...profile.layers.map(layer => layer.patches), profile.patches])
    const standard = entries.find(entry => entry.name === PRESET && entry.config?.id === 'standard' && Array.isArray(entry.config.plugins))
    if (standard !== undefined) swapped = mountEngine(stripGoalRows(standard.config.plugins))?.swapped
  }
  if (rows === undefined) {
    rmSync(file, { force: true })
    rmSync(engineFile, { force: true })
    return []
  }
  writeFileSync(file, dump(rows, { schema: entryListSchema }), 'utf8')
  if (swapped === undefined) rmSync(engineFile, { force: true })
  else writeFileSync(engineFile, dump(swapped, { schema: entryListSchema, noRefs: true, lineWidth: -1 }), 'utf8')
  return [file]
}
