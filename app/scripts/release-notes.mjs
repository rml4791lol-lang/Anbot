// Writes what an Anbot release offers for download: the "Download / 下载" table at the top of its
// notes, SHA256SUMS.txt, and a copy of each application package without the version in its name.
// Usage: node scripts/release-notes.mjs <version> <folder with the packages> <folder for the files to attach> [<current notes>]
// GITHUB_REPOSITORY must name rml4791lol-lang/Anbot when set. MIRROR_BASE, when set, is a URL
// that holds the same release assets under the same names.
import { createHash } from 'node:crypto'
import { copyFileSync, createReadStream, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO = 'rml4791lol-lang/Anbot'
// The catalogue of package kinds a release can offer. A release lists the ones it built: a
// platform that has no package this time (Windows is switched off for v0.0.7) has no file here,
// so it gets no download row and no checksum line. Keep the order: it is the table's order.
export const PACKAGES = [
  { file: 'win-x64.exe', system: '**Windows 10/11 (64-bit / 64 位)**', note: 'Double-click to install / 双击安装' },
  { file: 'mac-arm64.zip', system: 'macOS, Apple chip / Apple 芯片' },
  { file: 'mac-x64.zip', system: 'macOS, Intel' },
  { file: 'android.apk', system: 'Android (phone app / 手机 App)' },
]
export const SUMS = 'SHA256SUMS.txt'
// The extensions a package file can have. A file of this release with another extension (the
// plugin's .tgz, a .blockmap, a .sig) is not a download, so it does not count as undescribed.
const PACKAGE_EXT = /\.(?:exe|zip|apk)$/u
const START = '<!-- downloads -->'
const END = '<!-- /downloads -->'

export function releaseRepository(value = process.env.GITHUB_REPOSITORY) {
  if (value !== undefined && value !== '' && value !== REPO) {
    throw new Error(`release-notes only publishes ${REPO}; ${value} is a different repository`)
  }
  return REPO
}

export const packageName = (version, entry) => `Anbot-${version}-${entry.file}`
export const copyName = entry => `Anbot-${entry.file}`

/** @returns the catalogue entries of `version` that `names` holds, in table order */
export function builtPackages(version, names) {
  const have = new Set(names)
  return PACKAGES.filter(entry => have.has(packageName(version, entry)))
}

/**
 * @returns {string[]} this release's package files that no catalogue entry describes, so they
 * would silently miss the download table and the checksums.
 */
export function undescribedPackages(version, names) {
  const known = new Set(PACKAGES.map(entry => packageName(version, entry)))
  return names
    .filter(name => name.startsWith(`Anbot-${version}-`) && PACKAGE_EXT.test(name) && !known.has(name))
    .sort()
}

export function formatSize(bytes) {
  return `${String(Math.max(1, Math.round(bytes / 1024 ** 2)))} MB`
}

export function releaseUrl({ version, name }) {
  return `https://github.com/${REPO}/releases/download/v${version}/${encodeURIComponent(name)}`
}

function mirrorUrl(mirror, name) {
  return `${mirror.replace(/\/+$/u, '')}/${encodeURIComponent(name)}`
}

/** `sizes`: bytes by package name. Without `mirror` each package has its GitHub link only. */
export function downloadBlock({ version, sizes, mirror }) {
  const links = (name) => {
    const github = releaseUrl({ version, name })
    return mirror ? `${name}: [Mirror / 国内镜像](${mirrorUrl(mirror, name)}) · [GitHub](${github})` : `[${name}](${github})`
  }
  const rows = builtPackages(version, Object.keys(sizes)).map((entry) => {
    const name = packageName(version, entry)
    const system = entry.note === undefined ? entry.system : `${entry.system}<br>${entry.note}`
    return `| ${system} | ${links(name)} | ${formatSize(sizes[name])} |`
  })
  const sums = releaseUrl({ version, name: SUMS })
  return [
    START,
    '## Download / 下载',
    '',
    '| System / 系统 | Download / 下载 | Size / 大小 |',
    '|---|---|---|',
    ...rows,
    '',
    'The `.blockmap`, `latest*.yml` and source code archives are for updates and the repository: you do not need to download them.',
    '',
    '`.blockmap`、`latest*.yml` 和源代码是给自动更新和仓库用的，不用下载。',
    '',
    `To check a download, compare its SHA-256 with [${SUMS}](${sums}). / 下载后可以用 [${SUMS}](${sums}) 核对 SHA-256。`,
    '',
    'Code signing policy: Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org). / 代码签名政策：免费代码签名由 SignPath.io 提供，证书由 SignPath Foundation 颁发。',
    END,
  ].join('\n')
}

/** `hashes`: SHA-256 hex by package name. Each package is listed under both of its names. */
export function checksums(version, hashes) {
  const lines = builtPackages(version, Object.keys(hashes)).flatMap((entry) => {
    const hash = hashes[packageName(version, entry)]
    return [`${hash}  ${packageName(version, entry)}`, `${hash}  ${copyName(entry)}`]
  })
  return `${lines.join('\n')}\n`
}

/** The release notes with `block` on top, in place of a table from an earlier run. */
export function withDownloads(notes, block) {
  const start = notes.indexOf(START)
  const end = notes.indexOf(END, start)
  const rest = start === -1 || end === -1 ? notes : notes.slice(0, start) + notes.slice(end + END.length)
  const body = rest.trim()
  return body === '' ? `${block}\n` : `${block}\n\n${body}\n`
}

async function sha256(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

// sign-update.mjs is the one place that owns the key format; the release step calls it rather
// than keeping a second copy of the signing rules.
async function signZip(file) {
  const { execFileSync } = await import('node:child_process')
  execFileSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'sign-update.mjs'), 'sign', file], { stdio: 'pipe' })
}

async function main([version, from, to, notesFile]) {
  if (!version || !from || !to) {
    console.error('release-notes: usage: node scripts/release-notes.mjs <version> <folder with the packages> <folder for the files to attach> [<current notes>]')
    process.exit(2)
  }
  releaseRepository()
  const files = readdirSync(from)
  const built = builtPackages(version, files)
  if (built.length === 0) {
    console.error(`release-notes: ${from} has no package of ${version}; expected any of ${PACKAGES.map(entry => packageName(version, entry)).join(', ')}`)
    process.exit(1)
  }
  // A package this release built but the catalogue does not name would get no download row and no
  // checksum line, so stop instead of publishing a release that hides it.
  const undescribed = undescribedPackages(version, files)
  if (undescribed.length > 0) {
    console.error(`release-notes: ${from} holds ${undescribed.join(', ')}, which no download row describes; add it to PACKAGES in this script`)
    process.exit(1)
  }
  mkdirSync(to, { recursive: true })
  const sizes = {}
  const hashes = {}
  for (const entry of built) {
    const name = packageName(version, entry)
    sizes[name] = statSync(join(from, name)).size
    hashes[name] = await sha256(join(from, name))
    copyFileSync(join(from, name), join(to, copyName(entry)))
  }
  writeFileSync(join(to, SUMS), checksums(version, hashes))
  // The macOS zips carry a detached Ed25519 signature over their sha256, which is how an
  // installed Anbot verifies a self-update (app/src/self-update.mjs). ANBOT_UPDATE_KEY or
  // ANBOT_UPDATE_KEY_FILE holds the private key. A release sets ANBOT_REQUIRE_UPDATE_SIGNATURE
  // so a missing key fails the run; a local run without a key skips the signature.
  if (process.env.ANBOT_UPDATE_KEY || process.env.ANBOT_UPDATE_KEY_FILE || process.env.ANBOT_REQUIRE_UPDATE_SIGNATURE) {
    for (const entry of built.filter(candidate => candidate.file.startsWith('mac-'))) {
      const name = packageName(version, entry)
      const zip = join(from, name)
      try {
        await signZip(zip)
        // signZip writes the signature beside the zip; keep it there, because the release
        // uploads the packages folder. A second copy in the attach folder uploads the same
        // asset name twice and GitHub refuses the second one.
        console.error(`release-notes: signed ${name}`)
      } catch (error) {
        console.error(`release-notes: ${name} is not signed: ${error instanceof Error ? error.message : String(error)}`)
        process.exitCode = 1
      }
    }
  }
  const block = downloadBlock({ version, sizes, mirror: process.env.MIRROR_BASE || undefined })
  process.stdout.write(withDownloads(notesFile === undefined ? '' : readFileSync(notesFile, 'utf8'), block))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(`release-notes: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
