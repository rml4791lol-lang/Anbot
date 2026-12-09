// Bench-only preset overlay that swaps DSH's Workflow engine row for ds-bot/workflow-engine
// in the web-app bundle's standard preset. The desktop Host does this at launch from its real
// profile (app/src/goal-patch.mjs); the bench has no app, so it restates the bundle's preset
// row with the same engine row. Delete this file when the bench can use the desktop overlay.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'
import { dump, load } from 'js-yaml'

const BASE_ENGINE = '@deepseek-ai/dsh-workflow-ptc'
const ENGINE_PLUGIN = 'ds-bot/workflow-engine'
const SWITCHES = ['journal', 'resume', 'escalate', 'holes', 'world', 'report', 'budget']
// What the desktop overlay writes when nothing was changed in its settings: a capability is
// on from the release that gives it its behavior (#68: the journal and the resume; #69: the
// questions and the holes; #74: the budget).
const OPEN = new Set(['journal', 'resume', 'escalate', 'holes', 'budget'])

export function engineRow() {
  return { id: 'workflow-engine', name: ENGINE_PLUGIN, config: Object.fromEntries(SWITCHES.map(name => [name, OPEN.has(name)])) }
}

const presetsDir = (harness) => {
  const candidates = [
    join(harness, 'packages/bundle/web-app/presets'),
    join(harness, 'node_modules/@deepseek-ai/dsh-web-app/presets'),
  ]
  const found = candidates.find(dir => existsSync(join(dir, 'standard.patch.yml')))
  if (found === undefined) throw new Error(`no dsh-web-app presets under ${harness}`)
  return found
}

// Read the bundle's standard preset row; its file is a patch list with an `insert` entry.
export function standardPreset(harness) {
  const document = load(readFileSync(join(presetsDir(harness), 'standard.patch.yml'), 'utf8'), { schema: entryListSchema })
  if (!Array.isArray(document)) throw new Error('the standard preset patch is not a list')
  for (const patch of document) {
    for (const row of patch?.insert ?? []) {
      if (row?.name === '@deepseek-ai/dsh-agent-preset' && row?.config?.id === 'standard' && Array.isArray(row.config.plugins)) return row
    }
  }
  throw new Error('the web-app bundle does not declare the standard preset')
}

const delegationGroup = rows => rows.find(row => row?.group === true && row?.id === 'delegation' && Array.isArray(row.config))

export function enginePatch(harness, engine = 'anbot') {
  if (engine !== 'anbot') return undefined
  const preset = standardPreset(harness)
  const group = delegationGroup(preset.config.plugins)
  if (group === undefined) throw new Error('the standard preset has no delegation group')
  const index = group.config.findIndex(row => row?.name === BASE_ENGINE)
  if (index === -1) throw new Error(`the standard preset has no ${BASE_ENGINE} row`)
  const plugins = preset.config.plugins.map(row => (row === group
    ? { ...row, config: group.config.map((child, at) => (at === index ? engineRow() : child)) }
    : row))
  return [{ id: preset.id, name: preset.name, config: { ...preset.config, plugins } }]
}

const arg = name => {
  const index = process.argv.indexOf(name)
  return index === -1 ? undefined : process.argv[index + 1]
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const harness = arg('--harness') ?? process.env.DSH_HARNESS
  const out = arg('--out')
  const engine = arg('--engine') ?? 'anbot'
  if (harness === undefined || out === undefined) {
    console.error('usage: engine-patch.mjs --harness <dir> --out <file> [--engine anbot|ptc]')
    process.exit(1)
  }
  const rows = enginePatch(harness, engine)
  if (rows === undefined) rmSync(out, { force: true })
  else writeFileSync(out, dump(rows, { schema: entryListSchema, noRefs: true, lineWidth: -1 }), 'utf8')
}
