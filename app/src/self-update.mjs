// macOS updates without a Developer ID. The installed app is ad-hoc signed, so Squirrel.Mac
// (electron-updater) cannot verify a newer build: an ad-hoc bundle has no Team ID and its
// designated requirement collapses to a cdhash that changes with every build. This module
// checks the feed, downloads the zip, and checks an Ed25519 signature over the zip's sha256 —
// our own trust anchor, not Apple's. A detached shell script that outlives the app swaps the
// bundle the way app/scripts/install-local.sh does, and puts the old one back on any failure.
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, readFileSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

import { beginUpdate, recordUpdateResult, STAGE_NAME } from './update-journal.mjs'
import { isNewer, releaseFromPage, RELEASES_URL } from './updates.mjs'

/**
 * The release asset that carries a self-updating build for this architecture: the same zip the
 * release page offers, so a release holds one copy of it. Its detached signature is `<zip>.sig`.
 */
export const selfUpdateAsset = arch => version => `Anbot-${version}-mac-${arch}.zip`

/**
 * Check a feed for a newer self-updating build.
 *
 * A failed check is told apart from one that finds nothing: GitHub's unauthenticated API allows
 * 60 requests per hour per IP, and a rate-limited answer must not read as 「已是最新」. Like the
 * release-page check, a 403 or a 429 falls back to the public release page; a newer version there
 * is downloaded when the page's zip and its detached signature are both reachable, and only when
 * the signature really is absent (a 404) is the page offered alone. Any other failure of the
 * signature probe throws, and the watcher shows 「检查失败」.
 * @param {{ current: string, arch: string, fetch?: typeof fetch, feed: string, log?: Console }} options
 * @returns {Promise<{ version: string, asset: string, url: string, signatureUrl: string, page?: string }
 *   | { version: string, page: string } | undefined>} the signed zip (a page fallback also names
 *   the page it came from), `page` alone when the zip has no signature, or undefined when the
 *   check found nothing newer.
 */
export async function findSelfUpdate({ current, arch, fetch = globalThis.fetch, feed = RELEASES_URL, log = console }) {
  const assetName = selfUpdateAsset(arch)
  const response = await fetch(feed, { headers: { 'user-agent': `Anbot/${current}` } })
  if (!response.ok) {
    if (feed === RELEASES_URL && (response.status === 403 || response.status === 429)) {
      log.info('Anbot: update check falls back to the release page')
      return await releaseFromPage({ current, fetch, assetName, log, probeSignature: true })
    }
    throw new Error(`HTTP ${response.status}`)
  }
  const releases = await response.json().catch(() => undefined)
  if (!Array.isArray(releases)) throw new Error('releases response is not an array')
  let found
  for (const release of releases) {
    if (release === null || typeof release !== 'object' || release.draft === true || release.prerelease === true) continue
    const version = typeof release.tag_name === 'string' ? release.tag_name.replace(/^v/u, '') : ''
    if (!isNewer(version, current)) continue
    const asset = assetName(version)
    const entry = Array.isArray(release.assets) ? release.assets.find(candidate => candidate?.name === asset) : undefined
    if (entry === undefined || typeof entry.browser_download_url !== 'string') continue
    if (found === undefined || isNewer(version, found.version)) {
      // Without its detached signature the zip can never pass the check; offering the release
      // page keeps the app from downloading hundreds of megabytes only to throw them away.
      const signed = Array.isArray(release.assets) && release.assets.some(candidate => candidate?.name === `${asset}.sig`)
      found = signed
        ? { version, asset, url: entry.browser_download_url, signatureUrl: `${entry.browser_download_url}.sig` }
        : { version, page: release.html_url }
    }
  }
  return found
}

/** The key as the release pipeline writes it: base64 of the raw 32 bytes. */
export function publicKeyFromBase64(text) {
  const raw = Buffer.from(String(text).trim(), 'base64')
  if (raw.length !== 32) throw new Error('the update public key is not 32 bytes')
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' })
}

/** The public key the app ships in its resources; a missing one means no update installs. */
export async function readPublicKey(path) {
  const text = await readFile(path, 'utf8').catch(() => undefined)
  if (text === undefined || text.trim() === '') return undefined
  try {
    return publicKeyFromBase64(text)
  } catch {
    return undefined
  }
}

/** The same, for the startup path that decides whether this build can update itself at all. */
export function readPublicKeySync(path) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
  if (text.trim() === '') return undefined
  try {
    return publicKeyFromBase64(text)
  } catch {
    return undefined
  }
}

/**
 * A build of this app is far smaller than this; a feed that streams more is broken or hostile,
 * and the download stops rather than filling the disk with a file no signature will accept.
 */
export const MAX_SELF_UPDATE_BYTES = 512 * 1024 * 1024

/**
 * Download a zip and its detached signature, and check both. The signature covers the zip's
 * sha256, so it is checked after the download streams to disk and never needs the whole file
 * in memory. A signature that does not verify is the same failure as a tampered zip: the file
 * is deleted and nothing is installed, and so is a download that breaks or runs past the cap.
 * @returns {Promise<{ zip: string, sha256: string }>}
 */
export async function downloadSelfUpdate({
  found, dir, publicKey, fetch = globalThis.fetch, log = console, maxBytes = MAX_SELF_UPDATE_BYTES,
}) {
  await mkdir(dir, { recursive: true })
  const zip = join(dir, found.asset)
  // The bytes land in a part file and take the zip's name only once the signature holds: a
  // download that breaks, runs past the cap or fails the check leaves no zip to install.
  const part = `${zip}.part`
  // A part file that cannot go now (a file handle Windows has not released yet) is left for the
  // next attempt to overwrite; it must not replace the error that stopped the download.
  const discard = async () => { await rm(part, { force: true }).catch(() => {}) }
  const response = await fetch(found.url, { headers: { 'user-agent': 'Anbot/self-update' } })
  if (!response.ok) throw new Error(`${found.url} returned HTTP ${response.status}`)
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    try { await response.body?.cancel?.() } catch { /* the body is not read */ }
    throw new Error(`${found.url} is larger than ${maxBytes} bytes`)
  }
  const hash = createHash('sha256')
  let written = 0
  try {
    await pipeline(response.body, async function* (source) {
      for await (const chunk of source) {
        written += chunk.length
        if (written > maxBytes) throw new Error(`the update is larger than ${maxBytes} bytes`)
        hash.update(chunk)
        yield chunk
      }
    }, createWriteStream(part))
  } catch (error) {
    await discard()
    throw error
  }
  const sha256 = hash.digest('hex')
  const signature = await fetch(found.signatureUrl, { headers: { 'user-agent': 'Anbot/self-update' } })
  if (!signature.ok) {
    await discard()
    throw new Error(`${found.signatureUrl} returned HTTP ${signature.status}`)
  }
  const signed = Buffer.from(await signature.text(), 'base64')
  if (!verifySignature(null, Buffer.from(sha256), publicKey, signed)) {
    await discard()
    throw new Error(`${found.asset} signature does not verify`)
  }
  await rename(part, zip)
  log.info(`Anbot: update ${found.version} downloaded, signature verified`)
  return { zip, sha256 }
}

/** Where the download and the plan live: beside the app's own data, not in a temp folder. */
export const selfUpdateDir = userData => join(userData, 'self-update')

// The swap script runs detached after the app quits, so it must not depend on anything the
// bundle held. The plan is a shell file it sources: JSON would need an interpreter macOS does
// not ship.
const SWAP_SCRIPT = `#!/bin/bash
# The update that installs this build: it runs after the app quits, detached, so nothing here may
# depend on the running bundle. The plan is sourced: target, stage, zip, sha256, pid, journal.
set -uo pipefail
. "$1"

# The journal the next start reads. A build without one (an older plan, a test) loses only the
# notice that a failed install would have shown.
note() {
  [ -n "\${journal:-}" ] || return 0
  /bin/mkdir -p "$journal" 2>/dev/null || true
  printf '%s\n' "$1" > "$journal/result" 2>/dev/null || true
  printf '%s\n' "\${2:-unknown}" > "$journal/reason" 2>/dev/null || true
  # The stage's folder name and nothing else of it; an end that keeps no stage leaves none.
  if [ -n "\${3:-}" ]; then printf '%s\n' "$3" > "$journal/where" 2>/dev/null || true; else /bin/rm -f "$journal/where" 2>/dev/null || true; fi
  return 0
}

# A failure that leaves the old app in the stage keeps that stage: it is then the only copy the
# user has, and the journal names its folder for the next start to show. Any other end of this
# script takes the stage away, before the old app is touched (nothing to restore) or after the
# new one is in place.
previous=""
settled=""
fail() {
  printf '%s\n' "$3" >&2
  if [ -n "\${previous:-}" ] && [ -e "$previous" ]; then note failed "$2" "\${stage##*/}"; else note failed "$2" ""; fi
  settled=1
  if [ -z "\${previous:-}" ] || [ ! -e "$previous" ]; then /bin/rm -rf "$stage" 2>/dev/null || true; fi
  exit "$1"
}

# The old app may still be running its last steps: the swap waits for its pid to go, for at most
# 30 seconds, and leaves everything as it was when it does not.
for _ in $(/usr/bin/seq 1 60); do
  /bin/kill -0 "$pid" 2>/dev/null || break
  /bin/sleep 0.5
done
if /bin/kill -0 "$pid" 2>/dev/null; then
  fail 6 busy 'the old app is still running after 30 s; the update waits for the next start'
fi

tidy() {
  # A step that failed has already said what it left; this only covers a kill between the moves.
  [ -z "\${settled:-}" ] || return 0
  if [ -n "$previous" ] && [ -e "$previous" ] && [ ! -e "$target" ]; then
    /bin/mv "$previous" "$target" 2>/dev/null || true
  fi
  if [ -z "$previous" ] || [ ! -e "$previous" ]; then /bin/rm -rf "$stage" 2>/dev/null || true; fi
}
trap tidy EXIT

# What the zip holds is unpacked and checked before the app is touched, and the digest is checked
# again here: the download that was verified is the one that installs.
/bin/rm -rf "$stage"
/bin/mkdir -p "$stage/extract" || fail 1 stage "the stage could not be made"
/usr/bin/ditto -x -k "$zip" "$stage/extract" || fail 4 zip 'the zip did not extract'
new="$stage/extract/Anbot.app"
[ -d "$new" ] || fail 4 zip 'the zip holds no Anbot.app'
actual=$(/usr/bin/shasum -a 256 "$zip" | /usr/bin/awk '{print $1}')
[ "$actual" = "$sha256" ] || fail 5 digest 'the zip changed after the check'
/usr/bin/codesign --verify --deep --strict "$new" 2>"$stage/codesign.txt" || fail 7 signature "$(/bin/cat "$stage/codesign.txt" 2>/dev/null)"
/bin/chmod 755 "$stage" || fail 1 stage "the stage is not writable"

old="$stage/previous.app"
if [ -e "$target" ]; then
  /bin/mv "$target" "$old" || fail 8 move "the app at $target could not be moved aside"
  previous="$old"
fi
if ! /bin/mv "$new" "$target"; then
  if [ -n "$previous" ]; then
    /bin/mv "$old" "$target" 2>/dev/null || fail 10 restore "the old app is left at $old; the new one did not go in"
    previous=""
  fi
  fail 8 move 'the new app could not be moved in'
fi
# What the outcome is goes in before the new build opens: the new app reads it as soon as it
# starts, and nothing is written after that, for the new app clears the journal at its first
# start. The stage that holds the old app stays until then: open only says that LaunchServices
# took the request, and a build that starts and then dies must still have the old one to go to.
note installed ok "\${stage##*/}"
settled=1
# A new build that does not open is no better than no update: it goes, the old one comes back and
# opens, and the next start says why.
if ! /usr/bin/open "$target"; then
  # Written before the old app opens, so that a fast old app reads why and not nothing.
  note failed open ""
  /bin/mv "$target" "$stage/newer.app" 2>/dev/null || true
  if [ -n "$previous" ]; then
    /bin/mv "$old" "$target" 2>/dev/null || fail 10 restore "the old app is left at $old; the new one did not open"
    previous=""
  fi
  /usr/bin/open "$target" >/dev/null 2>&1 || true
  fail 9 open 'the new app did not open'
fi
`

const shellQuote = value => `'${String(value).replaceAll("'", `'\\''`)}'`

/**
 * Write the plan and the swap script. The stage is created beside the app because a rename
 * cannot cross file systems, and the swap keeps the install path from being empty. `journal` is
 * where the script writes its outcome, for the next start to read (update-journal.mjs).
 * @param {{ dir: string, target: string, zip: string, sha256: string, journal?: string }} options
 * @returns {Promise<{ script: string, plan: string, stage: string }>}
 */
export async function prepareSwap({ dir, target, zip, sha256, journal, pid = process.pid }) {
  await mkdir(dir, { recursive: true })
  const stage = await mkdtemp(join(dirname(target), '.anbot-update-'))
  const plan = join(dir, 'plan.sh')
  await writeFile(plan, [
    `target=${shellQuote(target)}`,
    `stage=${shellQuote(stage)}`,
    `zip=${shellQuote(zip)}`,
    `sha256=${shellQuote(sha256)}`,
    `journal=${shellQuote(journal ?? '')}`,
    `pid=${shellQuote(String(pid))}`,
    '',
  ].join('\n'))
  const script = join(dir, 'swap.sh')
  await writeFile(script, SWAP_SCRIPT)
  await chmod(script, 0o755)
  return { script, plan, stage }
}

/** Leftovers of an update that never finished: the download folder and a stage beside the app. */
export async function clearSelfUpdate({ dir, stage }) {
  await rm(dir, { recursive: true, force: true })
  if (typeof stage === 'string' && stage !== '') await rm(stage, { recursive: true, force: true })
}

// The update a swap script is about to put in place: its version and its stage. The new build
// reads it on its first start and, when it is that version, clears the zip and the stage.
const INSTALLED = 'installed.json'

/** Record the update before the app quits into the swap script. */
export async function markInstalled({ dir, version, stage }) {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, INSTALLED), JSON.stringify({ version, stage }))
}

/**
 * Clear what the update that installed this build left: the zip, the plan and the stage. Only
 * when this build is that version—a marker of another version stays for a look.
 *
 * The marker's paths are not trusted blindly: the stage is deleted only when it sits beside
 * `target` and its name begins `.anbot-update-`, which is what prepareSwap makes. Anything else
 * is left alone, so a corrupted or edited marker cannot direct a recursive delete elsewhere.
 * `stage: false` leaves the stage to clearUpdateStage, which the app calls when the journal
 * names the stage the swap kept.
 * @param {{ dir: string, version: string, target?: string, stage?: boolean }} options
 * @returns {Promise<boolean>} whether the leftovers were cleared
 */
export async function clearFinishedSelfUpdate({ dir, version, target, stage: clearStage = true }) {
  const text = await readFile(join(dir, INSTALLED), 'utf8').catch(() => undefined)
  if (text === undefined) return false
  let marker
  try {
    marker = JSON.parse(text)
  } catch {
    return false
  }
  if (marker?.version !== version) return false
  const stage = typeof marker.stage === 'string' ? marker.stage : ''
  const safe = stage === '' || (target !== undefined
    && dirname(stage) === dirname(target)
    && stage.slice(dirname(target).length + 1).startsWith('.anbot-update-'))
  await rm(dir, { recursive: true, force: true })
  if (stage === '' || !clearStage) return true
  if (!safe) {
    console.error(`Anbot: the update marker names a stage outside the app's own beside ${String(target)}; left ${stage} alone`)
    return true
  }
  await rm(stage, { recursive: true, force: true })
  return true
}

/**
 * Delete the stage a swap that installed this build left beside the app: it holds the old
 * bundle, and the journal names it. Only what a swap of this app makes, so that a name in a file
 * cannot send a recursive delete anywhere: macOS only, a folder beside the bundle the app runs
 * from, named as prepareSwap names one, holding the bundle the swap moved aside, and not holding
 * the app that runs now. A stage that is not there is gone already. Never throws.
 * @param {{ target?: string, where: string, execPath?: string, platform?: string }} options
 * @returns {Promise<boolean>} whether the stage is gone
 */
export async function clearUpdateStage({ target, where, execPath = process.execPath, platform = process.platform }) {
  if (platform !== 'darwin' || typeof target !== 'string' || typeof where !== 'string' || !STAGE_NAME.test(where)) return false
  const stage = join(dirname(target), where)
  try {
    if (!existsSync(stage)) return true
    if (!existsSync(join(stage, 'previous.app'))) return false
    if (typeof execPath === 'string' && execPath.startsWith(`${stage}/`)) return false
    await rm(stage, { recursive: true, force: true })
    return !existsSync(stage)
  } catch (error) {
    // The message of a failed delete carries the path; its code does not.
    console.error(`Anbot: the update stage could not be deleted (${typeof error?.code === 'string' ? error.code : 'unknown error'})`)
    return false
  }
}

const CHECK_EVERY_MS = 4 * 60 * 60_000
const UPDATE_BUSY = new Set(['checking', 'downloading', 'downloaded'])

/**
 * The macOS updater, with the surface main.mjs drives on every platform: a check on a timer or
 * on demand, a download, and an install that quits the app into the swap script.
 * @param {{
 *   current: string, arch: string, feed: string, target: string, publicKey: import('node:crypto').KeyObject,
 *   dir: string, journalDir?: string, beforeInstall: () => Promise<void>, quit: () => void,
 *   ask?: (version: string) => Promise<boolean>, autoUpdate?: boolean,
 *   fetch?: typeof fetch, log?: Console,
 * }} options `ask` answers whether to restart now; without it the update installs at the next
 *   quit through `install`. `beforeInstall` stops the Host, which runs from the files the swap
 *   replaces, and `quit` ends the app. `journalDir` is where the attempt is written so that a
 *   swap failing while the app is closed reaches the next start (update-journal.mjs).
 */
export function watchSelfUpdate(options) {
  const {
    current, arch, feed = RELEASES_URL, target, publicKey, dir, journalDir, beforeInstall, quit,
    ask, fetch = globalThis.fetch, log = console, spawn: spawnImpl = spawn,
  } = options
  let auto = options.autoUpdate !== false
  let timer = null
  let found
  let asked
  let latest = Promise.resolve(null)
  let state = { phase: auto ? 'checking' : 'idle', autoUpdate: auto }
  const listeners = new Set()
  const set = (next) => {
    state = { ...next, autoUpdate: auto }
    // A listener may unsubscribe while it runs, so the loop goes over a snapshot of the set.
    // oxlint-disable-next-line unicorn/no-useless-spread -- the snapshot is the point
    for (const listener of [...listeners]) {
      try { listener(state) } catch (error) { log.error(`Anbot: an update state listener failed: ${error instanceof Error ? error.message : String(error)}`) }
    }
  }

  // The plan, the marker and the swap script, without ending the app: the quit flow starts the
  // swap itself once the Host is down, so 「稍后重启」 really installs at the next quit.
  //
  // One quit can reach this twice — install() quits, and the quit's before-quit calls
  // installAtQuit again — and two swap scripts over one app fight over the same plan, the same
  // stage and the same bundle, which leaves the old version or a broken seal. So a zip is staged
  // once and launched once; a later zip stages anew and takes the stage of the one before with
  // it.
  let plan
  const stageFor = (zip) => {
    if (plan !== undefined && plan.zip === zip) return plan.promise
    const previous = plan
    const promise = (async () => {
      if (previous !== undefined) {
        const old = await previous.promise.catch(() => undefined)
        if (old !== undefined) await rm(old.stage, { recursive: true, force: true }).catch(() => {})
      }
      const { zip: file, sha256 } = found
      const made = await prepareSwap({ dir, target, zip: file, sha256, journal: journalDir })
      // The new build reads this on its first start and clears the zip and the stage.
      await markInstalled({ dir, version: found.version, stage: made.stage })
      // The swap runs while the app is closed: a failure there is only visible to the next
      // start, which reads this intent first and the outcome the script writes (update-journal).
      if (journalDir !== undefined) beginUpdate({ dir: journalDir, version: found.version, via: 'swap' })
      return made
    })()
    const staged = { zip, promise, launched: false }
    plan = staged
    // A staging that failed is not kept: the next attempt stages anew, so that a cause which
    // has passed (a file handle, a busy disk) does not need a restart of the app to be tried.
    promise.catch(() => { if (plan === staged) plan = undefined })
    return promise
  }
  const stageInstall = async () => {
    // A page-only fallback result has no zip: nothing was checked, so nothing swaps.
    if (found === undefined || found.zip === undefined) return undefined
    if (plan !== undefined && plan.zip === found.zip && plan.launched) return undefined
    const made = await stageFor(found.zip)
    return { ...made, zip: found.zip }
  }
  const launch = (staged) => {
    // Two quits, or a quit and a 「restart」, all lead here: the bundle is swapped once.
    const current = plan
    if (current === undefined || current.zip !== staged.zip || current.launched) return false
    current.launched = true
    const child = spawnImpl('/bin/bash', [staged.script, staged.plan], { detached: true, stdio: 'ignore' })
    child.unref()
    return true
  }
  // A staging step that fails leaves the app running on the old version: the failed state says
  // so, with the step it failed at, instead of the click doing nothing (issue #36).
  const installFailed = (error) => {
    const message = error instanceof Error ? error.message : String(error)
    log.error(`Anbot: update ${String(found?.version)} not installed: ${message}`)
    set({ phase: 'failed', version: found?.version, stage: 'install', reason: 'stage', error: message })
    return false
  }
  const install = async () => {
    let staged
    try {
      staged = await stageInstall()
      if (staged === undefined) return false
      await beforeInstall()
    } catch (error) {
      return installFailed(error)
    }
    launch(staged)
    quit()
    return true
  }
  // Called as the app quits, after the Host is down: the swap then runs while the last window
  // closes, and the new build opens when it is done.
  const installAtQuit = async () => {
    try {
      const staged = await stageInstall()
      if (staged === undefined) return false
      return launch(staged)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.error(`Anbot: update ${String(found?.version)} not installed: ${message}`)
      // The app is already leaving: nothing can be shown now, so the next start is told.
      if (journalDir !== undefined && found !== undefined) {
        beginUpdate({ dir: journalDir, version: found.version, via: 'swap' })
        recordUpdateResult({ dir: journalDir, outcome: 'failed', reason: 'stage' })
      }
      return false
    }
  }

  // One download at a time: a second ask joins the one in flight instead of writing a second
  // stream over the same zip, which would leave a file no side's digest describes.
  let downloading
  const download = () => {
    if (downloading !== undefined) return downloading
    downloading = runDownload().finally(() => { downloading = undefined })
    return downloading
  }
  const runDownload = async () => {
    if (found === undefined) return false
    set({ phase: 'downloading', version: found.version })
    let zip, sha256
    try {
      ({ zip, sha256 } = await downloadSelfUpdate({ found, dir, publicKey, fetch, log }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.error(`Anbot: update ${found.version} not downloaded: ${message}`)
      set({ phase: 'failed', version: found.version, error: message })
      throw error
    }
    found = { ...found, zip, sha256 }
    set({ phase: 'downloaded', version: found.version })
    if (ask === undefined || asked === found.version) return true
    asked = found.version
    void ask(found.version).then(now => (now ? install() : undefined))
      .catch((error) => { log.error(`Anbot: update ${found.version} not installed: ${error instanceof Error ? error.message : String(error)}`) })
    return true
  }

  // What the failure page's banner waits for: the version and whether its download finished,
  // the same shape watchUpdates gives `latest()`.
  const run = async () => {
    set({ phase: 'checking' })
    let next
    try {
      next = await findSelfUpdate({ current, arch, fetch, feed, log })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.error(`Anbot: update check failed: ${message}`)
      set({ phase: 'failed', error: message })
      return null
    }
    if (next === undefined) {
      set({ phase: 'current' })
      return null
    }
    found = next
    log.info(`Anbot: update ${next.version} available`)
    // No zip and signature pair to download: only the release page could be reached, and the
    // banner opens it while nothing installs here.
    if (next.url === undefined) {
      set({ phase: 'available', version: next.version, page: next.page })
      return { version: next.version, page: next.page, downloaded: Promise.resolve(false) }
    }
    set({ phase: 'available', version: next.version, canDownload: true })
    if (!auto) return { version: next.version, downloaded: Promise.resolve(false) }
    // The download is handed out, not awaited: the banner reads the version at once and races
    // `downloaded` against its own clock.
    return { version: next.version, downloaded: download().then(() => true, () => false) }
  }

  const check = () => {
    if (UPDATE_BUSY.has(state.phase)) return
    latest = Promise.resolve().then(run).catch(() => null)
  }
  const startTimer = () => {
    if (timer !== null || !auto) return
    timer = setInterval(() => { if (auto && !UPDATE_BUSY.has(state.phase)) check() }, CHECK_EVERY_MS)
    timer.unref?.()
  }
  const setAutoUpdate = (enabled) => {
    const wanted = Boolean(enabled)
    if (wanted === auto) return state
    auto = wanted
    if (auto) {
      startTimer()
      if (state.phase === 'idle' || state.phase === 'failed') check()
      else set({ ...state })
    } else {
      if (timer !== null) { clearInterval(timer); timer = null }
      latest = Promise.resolve(null)
      set({ phase: 'idle' })
    }
    return state
  }
  if (auto) {
    latest = Promise.resolve().then(run).catch(() => null)
    startTimer()
  }
  return {
    stop: () => { if (timer !== null) { clearInterval(timer); timer = null } },
    latest: () => latest, state: () => state, subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    check, download, install, installAtQuit, setAutoUpdate,
  }
}
