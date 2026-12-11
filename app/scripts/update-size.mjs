// Whether a macOS update package fits the size cap of the app that will download it.
// An installed Anbot refuses a package larger than MAX_SELF_UPDATE_BYTES of its own version
// (app/src/self-update.mjs) before it writes anything, so that cap is a property of the
// installed app, not of the release being built.

/**
 * The cap an installed app applies to its own update package, or null when it declares none.
 * A declaration this check cannot read throws: guessing no cap would let the release through.
 */
export function updateSizeCap(source) {
  const text = String(source ?? '')
  if (!/\bMAX_SELF_UPDATE_BYTES\b/u.test(text)) return null
  const declared = /MAX_SELF_UPDATE_BYTES\s*=\s*([^\n;]*)/u.exec(text)
  if (!declared) return null
  const value = declared[1].trim()
  const literal = /^(\d+)(?:\s*\*\s*1024\s*\*\s*1024)?$/u.exec(value)
  if (!literal) throw new TypeError(`Cannot read the update size cap: MAX_SELF_UPDATE_BYTES = ${value}`)
  const bytes = Number(literal[1]) * (literal[0].includes('*') ? 1024 * 1024 : 1)
  if (!Number.isFinite(bytes) || bytes <= 0) throw new TypeError(`The update size cap has to be a positive number of bytes: ${value}`)
  return bytes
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

/**
 * Tags of published releases, the one being built left out, in the order the API returns them.
 * A draft is not released, and the current tag is the release being built.
 */
export function publishedTags(releases, current = '') {
  return (Array.isArray(releases) ? releases : [])
    .filter(release => release?.draft === false && release.tag_name && release.tag_name !== current)
    .map(release => release.tag_name)
}
