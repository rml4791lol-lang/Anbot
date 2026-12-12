// Scanner and validator for a feature folder's manifest.json, the file that lets a feature declare
// itself instead of the core listing it by hand (docs/plans/2026-12-06-plugin-architecture.md).
//
// A manifest sits at src/features/<feature>/manifest.json. Once features move into their category
// folder it sits at src/features/<category>/<feature>/manifest.json; both layouts are read so the
// move can happen one feature at a time.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const FEATURE_CATEGORIES = ['control', 'orchestration', 'workflow', 'memory', 'skills']
export const FEATURE_TRUST = ['control-plane', 'capability']

const FIELDS = new Set(['id', 'category', 'trust', 'needs', 'host', 'client', 'api', 'tools', 'settings'])
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

// id, category, trust and needs are required: the core cannot register a feature without an id to
// call it, a category to file it under, a trust layer to decide what it may do, and a complete list
// of the features it needs. Everything else depends on what the feature provides.

// An unknown field is an error, not a warning: manifests ship with the plugin and are read at
// startup, so a misspelt key would silently drop a need, tool or api and surface later as a feature
// that does not load. There is no third-party manifest to stay compatible with.
export function validateFeatureManifest(raw, { folderName, featuresDir }) {
  const dir = join(resolve(featuresDir), folderName)
  const file = join(dir, 'manifest.json')
  const errors = []
  const fail = (message) => errors.push({ file, message })

  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('manifest must be a JSON object')
    return { manifest: null, errors }
  }

  for (const field of Object.keys(raw)) {
    if (!FIELDS.has(field)) fail(`unknown field "${field}"`)
  }

  if (typeof raw.id !== 'string' || raw.id === '') fail('id is required')
  else {
    if (!ID.test(raw.id)) fail(`id "${raw.id}" is not lowercase letters, digits and hyphens`)
    if (raw.id !== folderName) fail(`id "${raw.id}" does not match the folder name "${folderName}"`)
  }

  if (typeof raw.category !== 'string' || raw.category === '') fail('category is required')
  else if (!FEATURE_CATEGORIES.includes(raw.category)) {
    fail(`category "${raw.category}" is not one of ${FEATURE_CATEGORIES.join(', ')}`)
  }

  if (typeof raw.trust !== 'string' || raw.trust === '') fail('trust is required')
  else if (!FEATURE_TRUST.includes(raw.trust)) {
    fail(`trust "${raw.trust}" is not one of ${FEATURE_TRUST.join(', ')}`)
  }

  if (raw.needs === undefined) fail('needs is required; use [] when the feature needs nothing')
  else if (!Array.isArray(raw.needs)) fail('needs must be an array of feature ids')
  else {
    raw.needs.forEach((need, index) => {
      if (typeof need !== 'string' || !ID.test(need)) fail(`needs[${index}] must be a lowercase feature id`)
    })
  }

  const checkPath = (field) => {
    const value = raw[field]
    if (value === undefined) return
    if (typeof value !== 'string' || value === '' || isAbsolute(value)) {
      fail(`${field} must be a relative path`)
      return
    }
    const target = resolve(dir, value)
    if (target !== dir && !target.startsWith(dir + sep)) {
      fail(`${field} "${value}" resolves outside the feature folder`)
      return
    }
    if (!existsSync(target)) {
      fail(`${field} "${value}" does not exist`)
      return
    }
    if (!statSync(target).isFile()) fail(`${field} "${value}" is not a file`)
  }
  checkPath('host')
  checkPath('client')

  if (raw.api !== undefined) {
    if (!Array.isArray(raw.api)) fail('api must be an array of handler names')
    else {
      raw.api.forEach((name, index) => {
        if (typeof name !== 'string' || name === '') fail(`api[${index}] must be a non-empty handler name`)
      })
    }
  }

  for (const field of ['tools', 'settings']) {
    if (raw[field] !== undefined && !Array.isArray(raw[field])) fail(`${field} must be an array`)
  }

  if (errors.length > 0) return { manifest: null, errors }
  return { manifest: { ...raw, needs: [...raw.needs] }, errors }
}

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

// Feature folders directly under featuresDir, plus one level down inside each category folder.
const manifestFolders = (root) => {
  const folders = []
  for (const child of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).sort(byName)) {
    const dir = join(root, child.name)
    if (existsSync(join(dir, 'manifest.json'))) {
      folders.push({ dir, folderName: child.name })
      continue
    }
    if (!FEATURE_CATEGORIES.includes(child.name)) continue
    for (const feature of readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).sort(byName)) {
      const featureDir = join(dir, feature.name)
      if (existsSync(join(featureDir, 'manifest.json'))) folders.push({ dir: featureDir, folderName: feature.name })
    }
  }
  return folders
}

export function scanFeatureManifests(featuresDir) {
  const root = resolve(featuresDir)
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return { manifests: [], errors: [{ file: root, message: 'features directory does not exist' }] }
  }

  const manifests = []
  const errors = []
  // Ids are collected from every manifest that is an object with a string id, including manifests
  // that are otherwise invalid: a need that names one of those is not also called missing.
  const declared = new Set()

  for (const { dir, folderName } of manifestFolders(root)) {
    const file = join(dir, 'manifest.json')
    let raw
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      errors.push({ file, message: `manifest.json is not valid JSON: ${error.message}` })
      continue
    }
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw) && typeof raw.id === 'string') declared.add(raw.id)
    // featuresDir is the folder that holds the feature folder: src/features for the flat layout,
    // src/features/<category> when the feature has moved into its category.
    const checked = validateFeatureManifest(raw, { folderName, featuresDir: dirname(dir) })
    if (checked.errors.length > 0) {
      errors.push(...checked.errors)
      continue
    }
    manifests.push({ ...checked.manifest, folderName, dir })
  }

  const byId = new Map()
  for (const manifest of manifests) {
    const first = byId.get(manifest.id)
    if (first === undefined) byId.set(manifest.id, manifest)
    else {
      const firstFolder = relative(root, first.dir)
      errors.push({ file: join(manifest.dir, 'manifest.json'), message: `duplicate id "${manifest.id}", already declared by ${firstFolder}` })
    }
  }

  for (const manifest of manifests) {
    for (const need of manifest.needs) {
      if (!declared.has(need)) errors.push({ file: join(manifest.dir, 'manifest.json'), message: `needs "${need}", which no scanned manifest declares` })
    }
  }

  const state = new Map()
  const stack = []
  const visit = (id) => {
    state.set(id, 'open')
    stack.push(id)
    for (const need of byId.get(id).needs) {
      if (!byId.has(need)) continue
      const seen = state.get(need)
      if (seen === 'open') {
        const cycle = [...stack.slice(stack.indexOf(need)), need]
        errors.push({ file: join(byId.get(need).dir, 'manifest.json'), message: `needs form a cycle: ${cycle.join(' -> ')}` })
      } else if (seen === undefined) visit(need)
    }
    stack.pop()
    state.set(id, 'done')
  }
  for (const id of byId.keys()) if (!state.has(id)) visit(id)

  return { manifests, errors }
}
