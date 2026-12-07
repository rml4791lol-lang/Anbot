// Whether a macOS update package fits the size cap of the app that will download it.
// An installed Anbot refuses a package larger than MAX_SELF_UPDATE_BYTES of its own version
// (app/src/self-update.mjs) before it writes anything, so that cap is a property of the
// installed app, not of the release being built.

/** The cap an installed app applies to its own update package, or null when it has none. */
export function updateSizeCap(source) {
  const match = /MAX_SELF_UPDATE_BYTES\s*=\s*(\d+)(?:\s*\*\s*1024\s*\*\s*1024)?/.exec(String(source ?? ''))
  if (!match) return null
  const value = Number(match[1])
  if (!Number.isFinite(value) || value <= 0) return null
  return match[0].includes('*') ? value * 1024 * 1024 : value
}

/** 'none' without a cap, 'fail' when the package does not fit, 'warn' at or above `warnAt` of the cap. */
export function updateSizeVerdict({ size, cap, warnAt = 0.95 }) {
  if (cap === null || cap === undefined) return 'none'
  if (!Number.isFinite(size) || size <= 0) throw new TypeError('a package size is required')
  if (size > cap) return 'fail'
  return size >= cap * warnAt ? 'warn' : 'ok'
}

/** Whether a file name is a versioned macOS package of this product, pre-release versions included. */
export function isMacPackage(name) {
  return /^Anbot-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?-mac-(arm64|x64)\.zip$/.test(String(name ?? ''))
}
