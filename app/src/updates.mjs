// Windows and a Linux AppImage download and install updates; macOS and a Linux deb ask before
// opening the release page. main.mjs asks the questions, in the dialog.update.* copy of
// start/text.mjs.
import { beginUpdate, recordUpdateResult } from './update-journal.mjs'

const CHECK_EVERY_MS = 4 * 60 * 60_000
export const PRODUCT_NAME = 'Anbot'
export const RELEASES_REPOSITORY = 'rml4791lol-lang/Anbot'
export const RELEASES_URL = `https://api.github.com/repos/${RELEASES_REPOSITORY}/releases?per_page=20`
// Where a user downloads the newest version by hand.
export const RELEASE_PAGE = `https://github.com/${RELEASES_REPOSITORY}/releases/latest`
const MB = 1024 * 1024
const LATEST_RELEASE_PAGE = RELEASE_PAGE

/** The release page of one version: the way back to the build the user already has. */
export const releasePageFor = (version) => {
  const tag = String(version).replace(/^v/u, '')
  return `https://github.com/${RELEASES_REPOSITORY}/releases/tag/v${encodeURIComponent(tag)}`
}

/** The public update override. The DS_BOT name remains for existing installations and scripts. */
export const updateFeedFromEnv = (env = process.env) => env.ANBOT_UPDATE_URL || env.DS_BOT_UPDATE_URL || undefined

function parseVersion(version) {
  if (typeof version !== 'string') return null
  const value = version.replace(/^v/u, '')
  const separator = value.indexOf('-')
  const core = separator < 0 ? value : value.slice(0, separator)
  const pre = separator < 0 ? null : value.slice(separator + 1).split('.')
  const parts = core.split('.')
  if (parts.length > 3 || parts.some(part => !/^\d+$/u.test(part)) || pre?.some(part => part === '')) return null
  return {
    core: [0, 1, 2].map(index => (index < parts.length ? BigInt(parts[index]) : 0n)),
    pre,
  }
}

export function isNewer(candidate, current) {
  const newer = parseVersion(candidate)
  const older = parseVersion(current)
  if (newer === null || older === null) return false
  for (let index = 0; index < 3; index += 1) {
    if (newer.core[index] !== older.core[index]) return newer.core[index] > older.core[index]
  }
  if (newer.pre === null) return older.pre !== null
  if (older.pre === null) return false
  for (let index = 0; index < Math.max(newer.pre.length, older.pre.length); index += 1) {
    const left = newer.pre[index]
    const right = older.pre[index]
    if (left === undefined) return false
    if (right === undefined) return true
    if (left === right) continue
    const leftNumeric = /^\d+$/u.test(left)
    const rightNumeric = /^\d+$/u.test(right)
    if (leftNumeric && rightNumeric) return BigInt(left) > BigInt(right)
    if (leftNumeric !== rightNumeric) return !leftNumeric
    return left > right
  }
  return false
}

function isHttpsPage(page) {
  if (typeof page !== 'string') return false
  try {
    return new URL(page).protocol === 'https:'
  } catch {
    return false
  }
}

// GitHub's unauthenticated API allows 60 requests per hour per IP. A shared or office IP can
// exhaust that, which makes the normal feed answer 403 even though the public release page is
// reachable. The release page redirects to the newest tag without using the API, and the asset
// HEAD confirms the package for this machine is actually attached. A caller that installs the
// package itself sets `probeSignature`: the signature HEAD then confirms the detached signature
// beside it, without which the macOS self-update cannot install the package. When both are there
// the result names them, so a rate-limited check still downloads. Platforms that only open the
// release page leave the probe off, so their check makes the same requests as before.
export async function releaseFromPage({ current, fetch, assetName, log, probeSignature = false }) {
  const response = await fetch(LATEST_RELEASE_PAGE, {
    redirect: 'follow',
    headers: { 'user-agent': `${PRODUCT_NAME}/${current}` },
  })
  if (!response.ok) throw new Error(`release page returned HTTP ${response.status}`)
  const page = response.url
  if (!isHttpsPage(page)) throw new Error('release page URL is not HTTPS')
  const match = String(page).match(/\/releases\/tag\/([^/?#]+)/u)
  if (match === null) throw new Error('release page has no tag')
  const version = decodeURIComponent(match[1]).replace(/^v/u, '')
  if (!isNewer(version, current)) return undefined
  const asset = assetName(version)
  const assetUrl = String(page).replace('/tag/', '/download/') + `/${encodeURIComponent(asset)}`
  const assetResponse = await fetch(assetUrl, {
    method: 'HEAD',
    redirect: 'follow',
    headers: { 'user-agent': `${PRODUCT_NAME}/${current}` },
  })
  if (!assetResponse.ok) {
    log?.info?.(`${PRODUCT_NAME}: update ${version} has no ${asset}`)
    return undefined
  }
  if (!probeSignature) return { version, page }
  const signatureUrl = `${assetUrl}.sig`
  const signatureResponse = await fetch(signatureUrl, {
    method: 'HEAD',
    redirect: 'follow',
    headers: { 'user-agent': `${PRODUCT_NAME}/${current}` },
  })
  // Only a 404 says the release really has no signature, and the page alone is then the offer.
  // Any other failure (403, 429, a 5xx, a broken connection) throws instead, so it reaches the
  // caller's failed path and is never read as an unsigned release.
  if (signatureResponse.status === 404) return { version, page }
  if (!signatureResponse.ok) {
    const message = `${signatureUrl} returned HTTP ${signatureResponse.status}`
    log?.error?.(`${PRODUCT_NAME}: update ${version} signature check failed: HTTP ${signatureResponse.status}`)
    throw new Error(message)
  }
  return { version, page, asset, url: assetUrl, signatureUrl }
}

// The About row shows the checker's phase: idle | checking → current | downloading →
// downloaded | available | failed. While a check, a download or a ready install is on, a
// new check must not start, so `check()` is a no-op in those phases.
const UPDATE_BUSY = new Set(['checking', 'downloading', 'downloaded'])

function stateHolder(log, initial = { phase: 'checking' }) {
  let state = initial
  const listeners = new Set()
  return {
    state: () => state,
    set: (next) => {
      state = next
      for (const listener of [...listeners]) {
        try { listener(next) } catch (error) { log.error(`${PRODUCT_NAME}: an update state listener failed: ${error instanceof Error ? error.message : String(error)}`) }
      }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

// `asset` names the release asset of this install (default: the macOS zip); a release without
// it does not count.
export function watchReleases({ current, arch, fetch = globalThis.fetch, ask, open, feed = RELEASES_URL, log = console, asset, autoUpdate = true }) {
  const assetName = asset ?? (version => `${PRODUCT_NAME}-${version}-mac-${arch}.zip`)
  let auto = autoUpdate !== false
  let timer = null
  let asked
  let latest = Promise.resolve(null)
  const holder = stateHolder(log, { phase: auto ? 'checking' : 'idle', autoUpdate: auto })
  const set = (next) => { holder.set({ ...next, autoUpdate: auto }) }
  const run = ({ manual = false } = {}) => {
    set({ phase: 'checking' })
    const finish = (found) => {
      if (found === undefined) {
        set({ phase: 'current' })
        return null
      }
      log.info(`${PRODUCT_NAME}: update ${found.version} available`)
      if (!manual && auto && ask !== undefined && asked !== found.version) {
        const { version, page } = found
        void Promise.resolve().then(() => {
          if (!auto || asked === version) return false
          asked = version
          return ask(version)
        })
          .then(yes => (yes && auto ? open(page) : undefined))
          .catch((error) => { log.error(`${PRODUCT_NAME}: update ${version} not opened: ${error instanceof Error ? error.message : String(error)}`) })
      }
      set({ phase: 'available', version: found.version, page: found.page })
      return found
    }
    const fallback = async (reason) => {
      try {
        const found = await releaseFromPage({ current, fetch, assetName, log })
        return found === undefined ? finish(undefined) : finish(found)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const combined = `${reason}; fallback failed: ${message}`
        log.error(`${PRODUCT_NAME}: update check failed: ${combined}`)
        set({ phase: 'failed', error: combined })
        return null
      }
    }
    latest = (async () => {
      let response
      try {
        response = await fetch(feed, {
          headers: { accept: 'application/vnd.github+json', 'user-agent': `${PRODUCT_NAME}/${current}` },
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error(`${PRODUCT_NAME}: update check failed: ${message}`)
        set({ phase: 'failed', error: message })
        return null
      }
      if (!response.ok) {
        const status = String(response.status)
        const detailed = feed === RELEASES_URL && [401, 403, 404].includes(response.status)
        const error = detailed
          ? `release feed returned HTTP ${status} (rate-limited or the address is unreachable)`
          : `HTTP ${status}`
        if (feed === RELEASES_URL && (response.status === 403 || response.status === 429)) return fallback(error)
        log.error(`${PRODUCT_NAME}: update check failed: ${error}`)
        set({ phase: 'failed', error })
        return null
      }
      let releases
      try {
        releases = await response.json()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error(`${PRODUCT_NAME}: update check failed: ${message}`)
        set({ phase: 'failed', error: message })
        return null
      }
      if (!Array.isArray(releases)) {
        const error = 'releases response is not an array'
        log.error(`${PRODUCT_NAME}: update check failed: ${error}`)
        set({ phase: 'failed', error })
        return null
      }
      const currentVersion = parseVersion(current)
      const allowPrerelease = currentVersion !== null && currentVersion.pre !== null
      let found
      for (const release of releases) {
        if (release === null || typeof release !== 'object' || release.draft === true
          || (release.prerelease === true && !allowPrerelease)) continue
        const version = typeof release.tag_name === 'string' ? release.tag_name.replace(/^v/u, '') : ''
        if (!isNewer(version, current)) continue
        if (!Array.isArray(release.assets) || !release.assets.some(entry => entry?.name === assetName(version))) continue
        if (!isHttpsPage(release.html_url)) {
          log.error(`${PRODUCT_NAME}: update check failed: release page URL is not HTTPS`)
          continue
        }
        if (found === undefined || isNewer(version, found.version)) found = { version, page: release.html_url }
      }
      return finish(found)
    })()
  }
  const stopTimer = () => {
    if (timer === null) return
    clearInterval(timer)
    timer = null
  }
  const startTimer = () => {
    if (timer !== null || !auto) return
    timer = setInterval(() => { if (auto && !UPDATE_BUSY.has(holder.state().phase)) run({ manual: false }) }, CHECK_EVERY_MS)
    timer.unref?.()
  }
  // A manual check only starts when none is on, and leaves the About row to offer the download.
  const check = () => { if (!UPDATE_BUSY.has(holder.state().phase)) run({ manual: true }) }
  const setAutoUpdate = (enabled) => {
    const next = Boolean(enabled)
    if (next === auto) return holder.state()
    auto = next
    if (auto) startTimer()
    else {
      stopTimer()
      latest = Promise.resolve(null)
    }
    const phase = holder.state().phase
    if (auto && (phase === 'idle' || phase === 'failed')) run({ manual: false })
    else set(holder.state())
    return holder.state()
  }
  if (auto) {
    run({ manual: false })
    startTimer()
  }
  return { stop: stopTimer, latest: () => latest, state: holder.state, subscribe: holder.subscribe, check, setAutoUpdate }
}

/**
 * @param {{
 *   updater: import('electron-updater').AppUpdater,
 *   beforeInstall: () => Promise<void>,
 *   ask?: (version: string) => Promise<boolean>,
 *   feed?: string,
 *   log?: Pick<Console, 'info' | 'error'>,
 *   autoUpdate?: boolean,
 *   journalDir?: string,
 * }} options `ask` answers whether to restart now; without it the update waits for the next
 *   quit. `beforeInstall` stops the Host, which runs from the files the installer replaces.
 *   `feed` is a folder URL with a latest.yml, in place of the GitHub releases. `journalDir` is
 *   where an install intent is written, so that an installer failing after the app quit reaches
 *   the next start (update-journal.mjs).
 * @returns {{
 *   stop: () => void,
 *   latest: () => Promise<{ version: string, downloaded: Promise<boolean> } | null>,
 *   install: () => Promise<void>,
 *   download: () => void,
 *   state: () => { phase: string, version?: string, page?: string, percent?: number, received?: number, total?: number, canDownload?: boolean, autoInstall?: boolean, autoUpdate: boolean },
 *   subscribe: (listener: (state: { phase: string, autoUpdate: boolean }) => void) => () => void,
 *   check: () => void,
 *   setAutoUpdate: (enabled: boolean) => { phase: string, autoUpdate: boolean },
 * }} `latest` is what the newest check found: the version and whether its download finished.
 *   `install` stops the Host and runs the installer, which opens the app again. `state` is
 *   the phase the About row shows, with the download's per cent and MB while it downloads;
 *   `check` runs the same check the timer does and does nothing while a check, a download or a
 *   ready install is on.
 */
export function watchUpdates({ updater, beforeInstall, ask, feed, journalDir, log = console, autoUpdate = true }) {
  let auto = autoUpdate !== false
  let timer = null
  let activeCancel = null
  let activeDownload = null
  let cancelling = null
  let manualDownload = false
  let autoInstallReady = false
  updater.autoDownload = auto
  updater.autoInstallOnAppQuit = auto
  if (feed) updater.setFeedURL({ provider: 'generic', url: feed })
  const holder = stateHolder(log, { phase: auto ? 'checking' : 'idle', autoUpdate: auto })
  const set = (next) => { holder.set({ ...next, autoUpdate: auto }) }
  const cancelBackgroundDownload = (cancel, downloadPromise) => {
    if (downloadPromise) {
      const wait = Promise.resolve(downloadPromise).catch(() => {})
      cancelling = wait
      void wait.finally(() => { if (cancelling === wait) cancelling = null })
    }
    try { cancel?.cancel?.() } catch { /* ignore */ }
  }
  // An install step that fails leaves the app running on the old version: the failed state says
  // so, with the step it failed at, instead of the click doing nothing (issue #36). `reason` is
  // the token the card and the failure page name it by: the files (`stage`) or the installer.
  const installFailed = (error, reason, noted = false) => {
    const message = error instanceof Error ? error.message : String(error)
    log.error(`${PRODUCT_NAME}: update not installed: ${message}`)
    // The intent is on record, and so is the step that failed: the next start names it when no
    // card could be shown here.
    if (noted) recordUpdateResult({ dir: journalDir, outcome: 'failed', reason })
    set({ phase: 'failed', version: holder.state().version, stage: 'install', reason, error: message })
    return false
  }
  // One install at a time. The Host's shutdown takes seconds and the About row's button stays
  // live through it: a second call would stop the Host twice, write the intent twice and run the
  // installer twice, and two failures would each start an engine. It gets the answer of the one
  // that is running.
  let installing
  const install = () => {
    installing ??= runInstall().finally(() => { installing = undefined })
    return installing
  }
  const runInstall = async () => {
    const version = holder.state().version
    try {
      await beforeInstall()
    } catch (error) {
      return installFailed(error, 'stage')
    }
    // The installer runs after this process is gone: the next start reads the intent to know
    // whether the version it runs is the one that was installed (update-journal.mjs).
    const noted = journalDir !== undefined && typeof version === 'string'
    if (noted) beginUpdate({ dir: journalDir, version })
    // electron-updater reports an install step that cannot start through an `error` event and
    // not by throwing: its install() catches what the step throws, emits `error` and returns.
    // Only an error emitted while quitAndInstall runs is caught here; one that arrives later (an
    // installer the system could not spawn) comes after electron-updater has asked the app to
    // quit, and is the next start's to tell.
    let refusal
    const refused = (error) => { refusal = error }
    updater.on('error', refused)
    try {
      updater.quitAndInstall(true, true)
    } catch (error) {
      return installFailed(error, 'installer', noted)
    } finally {
      updater.off('error', refused)
    }
    if (refusal !== undefined) return installFailed(refusal, 'installer', noted)
    return true
  }
  // The update that installs itself at the quit (autoInstallOnAppQuit) never takes the path
  // above; the quit calls this to leave the same record behind. Only when this quit really
  // installs: with auto-install off, or a download made while it was off (the updater's quit
  // handler is not armed then), nothing runs, and a record would make the next start tell of an
  // install that never began.
  const noteInstall = () => {
    const current = holder.state()
    if (journalDir === undefined || current.phase !== 'downloaded' || current.autoInstall !== true || typeof current.version !== 'string') return false
    return beginUpdate({ dir: journalDir, version: current.version })
  }
  let asked
  updater.on('checking-for-update', () => {
    const current = holder.state()
    if (current.phase === 'checking' && current.autoUpdate === auto) return
    set({ phase: 'checking' })
  })
  updater.on('update-not-available', () => {
    activeCancel = null
    activeDownload = null
    set({ phase: 'current' })
  })
  updater.on('update-available', (info) => {
    if (auto && updater.autoDownload) set({ phase: 'downloading', version: info?.version })
    else set({ phase: 'available', version: info?.version, canDownload: true })
  })
  // The download's progress, for the failure page's update banner: once per whole per cent.
  updater.on('download-progress', (progress) => {
    if (cancelling !== null) return
    const current = holder.state()
    const percent = Math.floor(Number(progress?.percent))
    if (current.phase !== 'downloading' || !Number.isFinite(percent) || percent === current.percent) return
    set({ ...current, percent, received: Math.round(Number(progress.transferred) / MB) || 0, total: Math.round(Number(progress.total) / MB) || 0 })
  })
  updater.on('update-downloaded', ({ version }) => {
    activeCancel = null
    activeDownload = null
    manualDownload = false
    // electron-updater adds its quit handler at most once per process, and only when
    // autoInstallOnAppQuit is true at download time; once registered, the quit handler stays
    // armed and reads autoInstallOnAppQuit dynamically at quit.
    autoInstallReady = autoInstallReady || updater.autoInstallOnAppQuit === true
    log.info(`${PRODUCT_NAME}: update ${version} downloaded`)
    set({ phase: 'downloaded', version, autoInstall: auto && autoInstallReady })
    if (!auto || ask === undefined || asked === version) return
    asked = version
    void ask(version).then(now => (now ? install() : undefined))
      .catch((error) => { log.error(`${PRODUCT_NAME}: update ${version} not installed: ${error instanceof Error ? error.message : String(error)}`) })
  })
  // A downloaded update stays ready: a later failed check does not hide it.
  updater.on('error', (error) => {
    activeCancel = null
    activeDownload = null
    manualDownload = false
    const message = error instanceof Error ? error.message : String(error)
    log.error(`${PRODUCT_NAME}: update failed: ${message}`)
    if (holder.state().phase !== 'downloaded') set({ phase: 'failed', error: message })
  })
  let latest = Promise.resolve(null)
  // A failed check or download also comes as an 'error' event.
  // The events normally move the phase; a check that settles without one must not leave it
  // on `checking`, or the busy guard would also stop the timer's checks.
  const settled = (next) => { if (holder.state().phase === 'checking') set(next) }
  const run = () => {
    const prev = holder.state()
    if (prev.phase !== 'checking' || prev.autoUpdate !== auto) set({ phase: 'checking' })
    latest = updater.checkForUpdates().then((result) => {
      const version = result?.updateInfo?.version
      activeCancel = result?.cancellationToken ?? null
      activeDownload = result?.downloadPromise ?? null
      if (result?.isUpdateAvailable && result.downloadPromise) {
        if (!auto && !manualDownload) {
          const cancel = activeCancel
          const dl = activeDownload
          activeCancel = null
          activeDownload = null
          cancelBackgroundDownload(cancel, dl)
          if (holder.state().phase !== 'downloaded') set(version ? { phase: 'available', version, canDownload: true } : { phase: 'idle' })
          return null
        }
        settled({ phase: 'downloading', version })
        return { version, downloaded: result.downloadPromise.then(() => true, () => false) }
      }
      if (result?.isUpdateAvailable) {
        activeDownload = null
        settled({ phase: 'available', version, canDownload: true })
        return null
      }
      activeCancel = null
      activeDownload = null
      settled({ phase: 'current' })
      return null
    }, () => { activeCancel = null; activeDownload = null; settled({ phase: 'failed' }); return null })
  }
  const stopTimer = () => {
    if (timer === null) return
    clearInterval(timer)
    timer = null
  }
  const startTimer = () => {
    if (timer !== null || !auto) return
    timer = setInterval(() => { if (auto && !UPDATE_BUSY.has(holder.state().phase)) run() }, CHECK_EVERY_MS)
    timer.unref?.()
  }
  const check = () => { if (!UPDATE_BUSY.has(holder.state().phase)) run() }
  const download = () => {
    const current = holder.state()
    if (current.phase !== 'available' || typeof updater.downloadUpdate !== 'function') return
    manualDownload = true
    set({ phase: 'downloading', version: current.version })
    void (async () => {
      try {
        // Wait for any cancelled background download's cleanup so electron-updater clears its
        // internal downloadPromise slot before starting the manual download.
        if (cancelling !== null) await cancelling
        if (holder.state().phase !== 'downloading') return
        await updater.downloadUpdate()
      } catch (error) {
        if (holder.state().phase === 'downloading') {
          log.error(`${PRODUCT_NAME}: update failed: ${error instanceof Error ? error.message : String(error)}`)
          set({ phase: 'failed' })
        }
      } finally {
        manualDownload = false
      }
    })()
  }
  const setAutoUpdate = (enabled) => {
    const next = Boolean(enabled)
    if (next === auto) return holder.state()
    auto = next
    updater.autoDownload = auto
    updater.autoInstallOnAppQuit = auto
    if (auto) startTimer()
    else {
      stopTimer()
      latest = Promise.resolve(null)
    }
    const current = holder.state()
    if (!auto) {
      if (current.phase === 'downloading' && !manualDownload) {
        const cancel = activeCancel
        const dl = activeDownload
        activeCancel = null
        activeDownload = null
        cancelBackgroundDownload(cancel, dl)
        set(current.version ? { phase: 'available', version: current.version, canDownload: true } : { phase: 'idle' })
      } else if (current.phase === 'downloaded') {
        set({ phase: 'downloaded', version: current.version, autoInstall: false })
      } else {
        set(current)
      }
    } else if (current.phase === 'idle' || current.phase === 'failed') {
      run()
    } else if (current.phase === 'downloaded') {
      set({ phase: 'downloaded', version: current.version, autoInstall: autoInstallReady })
    } else {
      set(current)
    }
    return holder.state()
  }
  if (auto) {
    run()
    startTimer()
  }
  return { stop: stopTimer, latest: () => latest, install, noteInstall, download, state: holder.state, subscribe: holder.subscribe, check, setAutoUpdate }
}
