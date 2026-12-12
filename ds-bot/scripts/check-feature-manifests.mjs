// A feature folder may carry a manifest.json that says what the feature is and what it needs
// (docs/plans/2026-12-06-plugin-architecture.md). This script scans src/features and fails on any
// manifest the core could not register: a bad or missing field, a need that no manifest declares, a
// cycle, a duplicate id, or a host or client file that is not there. No feature declares one yet,
// so today's tree prints no errors and exits 0.
//
//   node scripts/check-feature-manifests.mjs [features dir]
import { join, relative, resolve } from 'node:path'
import { scanFeatureManifests } from '../src/host/feature-manifests.js'

const plugin = resolve(import.meta.dirname, '..')
const featuresDir = resolve(process.argv[2] ?? join(plugin, 'src', 'features'))
const { manifests, errors } = scanFeatureManifests(featuresDir)

console.log(`feature manifests: ${manifests.length} valid, ${errors.length} failed`)
for (const { file, message } of errors) console.log(`  FAIL ${relative(plugin, file)}: ${message}`)
console.log(errors.length === 0 ? 'feature manifests: ok' : 'feature manifests: RED')
// exitCode rather than exit(): a process exit can cut short a pipe that a caller reads.
process.exitCode = errors.length === 0 ? 0 : 1
