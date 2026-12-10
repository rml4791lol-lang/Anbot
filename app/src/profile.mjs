// The app's own DSH profile: its name, its bundles and its installation.
import { fileURLToPath } from 'node:url'
import { LEGACY_ENGINE } from './legacy.mjs'
import { linkProfile } from './plugin-source.mjs'
import { initProfile, loadProfileDirectory, readProfileManifest, resolveProfileDir, writeProfileBundles } from '@deepseek-ai/dsh-app-boot'

// The profile folder is a path in the user's data, and moving it is step one of the rename
// migration (docs/plans/2026-12-06-rename-to-anbot.md, after the backups); a new profile name
// without that migration leaves the old folder behind and the bundles the user installed with it.
export const PROFILE = 'ds-bot'
// DSH's shared core, DSH's web front end (the window), voice input and the inline UI
// renderer. The Bot team is not one of these: the app keeps it in its own data directory, so a
// fixed plugin needs no whole-app update, and names it in the profile after them (BOT_TEAM).
// Bundles the user installs follow.
// dsh-auto-memory rides along as its own bundle: it is a dsh.bundle.patch package, so DSH
// applies the package's own cordis.patch.yml and its `auto-memory` row is never restated in
// a patch file of ours. Anbot keeps its seven memory_* tools away from every Bot (the memory
// feature's mask) and reads it only when `anbot:memory-auto` is on.
export const BUNDLES = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-experimental-voice-input-bundle', '@changfenhuang/dsh-genui', 'dsh-auto-memory']
// The Bot team's package name in the profile's bundle list and in its node_modules.
export const BOT_TEAM = 'ds-bot'
// The first-run check reads a copy of the team's chats without the Bot team running on them.
// DSH reads a log the same way whatever the profile mounts.
export const CHECK_PROFILE = 'import-check'
export const CHECK_BUNDLES = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']
// Bundles that earlier builds of the app put in its profile: the engine layer of its own window (../engine).
const RETIRED_BUNDLES = [LEGACY_ENGINE, 'dsbot-engine']
// The app's own manifest is the installation: DSH imports plugins only from the installation's dependency
// graph, resolves bundles there first, and keeps the bundles it names as direct dependencies from removal.
export const INSTALL_ANCHOR = fileURLToPath(new URL('../package.json', import.meta.url))

/**
 * Put the app's bundles at the head of a profile's bundle list and keep the user's after them.
 * initProfile writes the list only into a new profile, so a profile from an earlier build keeps its old list.
 * @param {string} dir - the profile directory
 */
export function claimBundles(dir, { withBotTeam = true } = {}) {
  const manifest = readProfileManifest('dsh', dir)
  const listed = manifest.dsh?.profile?.bundles ?? []
  const kept = listed.filter((name) => !BUNDLES.includes(name) && name !== BOT_TEAM && !RETIRED_BUNDLES.includes(name))
  // The team comes after the app's own bundles and before the user's, which is where it was when
  // it was one of them: the rows they insert are what its patch layer reads.
  const bundles = [...BUNDLES, ...(withBotTeam ? [BOT_TEAM] : []), ...kept]
  if (bundles.join('\n') !== listed.join('\n')) writeProfileBundles(dir, manifest, bundles)
}

/**
 * Create or update the profile under the current DSH_HOME and load it.
 * @returns {import('@deepseek-ai/dsh-app-boot').Profile} the loaded profile
 * @throws when one of the app's own bundles does not load
 */
export function loadAppProfile({ pluginSource } = {}) {
  // Without the team there is no app to show: say so here, rather than let DSH skip the bundle
  // and leave the window looking like a team that never loaded.
  if (pluginSource === undefined) throw new Error('The Bot team is missing: neither the copy in the data directory nor the one that shipped with the app can run.')
  const dir = resolveProfileDir(PROFILE)
  initProfile(dir, BUNDLES)
  claimBundles(dir)
  // DSH resolves a profile's bundles from the installation first, then from the profile's own
  // package.json, where existsSync follows this link: the team runs from the data directory.
  linkProfile({ profileDir: dir, pluginDir: pluginSource.dir })
  // Naming the team here is also the check: a bundle DSH had to skip throws below, with its
  // reason, instead of the window quietly showing no team.
  return loadOwnBundles(dir, [...BUNDLES, BOT_TEAM])
}

/** The profile of the first-run check, under the current DSH_HOME. */
export function loadCheckProfile() {
  const dir = resolveProfileDir(CHECK_PROFILE)
  initProfile(dir, CHECK_BUNDLES)
  return loadOwnBundles(dir, CHECK_BUNDLES)
}

function loadOwnBundles(dir, bundles) {
  const profile = loadProfileDirectory('dsh', dir, INSTALL_ANCHOR)
  // The provider is listed with the bundles but is not one of Anbot's own: a machine that
  // cannot load it must still start, and the memory module reports the provider as missing.
  const lost = profile.skippedBundles.filter(({ packageName }) => bundles.includes(packageName) && packageName !== 'dsh-auto-memory')
  if (lost.length > 0) throw new Error(`The app could not load its own bundles:\n${lost.map(({ packageName, reason }) => `${packageName}: ${reason}`).join('\n')}`)
  return profile
}
