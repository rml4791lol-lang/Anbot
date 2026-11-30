// Sign a packaged macOS app after electron-builder has packed it and before the zip is made.
//
// electron-builder's own signing is off (`mac.identity: null`): it takes only an identity that
// validates against the machine's trust settings, and the project certificate is deliberately
// never trusted there, so it always fell back to ad-hoc. Signing here keeps every build on one
// certificate, and the designated requirement — what macOS keys the Accessibility and Screen
// Recording permissions on — the same from one version to the next. Without a certificate the
// app is ad-hoc sealed, as earlier builds were.
//
// The options are per file (`optionsForFile`): @electron/osx-sign reads no top-level
// hardenedRuntime or timestamp at all, and its defaults turn both on. A hardened runtime with a
// certificate that has no Team ID makes dyld refuse every nested binary, and a timestamp makes
// each build wait on Apple's server.
import { execFileSync, spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
// The plists electron-builder used to hand its own signer: the executable allows JIT and its own
// libraries, nested code inherits them. Nothing more is granted.
export const MAIN_ENTITLEMENTS = join(here, '..', 'build', 'entitlements.mac.plist')
export const CHILD_ENTITLEMENTS = join(here, '..', 'build', 'entitlements.mac.inherit.plist')

// codesign resolves an identity by name through the keychain search list on some macOS
// versions, even when `--keychain` names the keychain. Add the signing keychain for the
// duration of the signing and put the list back afterwards; a runner without a user
// search list signs as before.
const searchList = () => execFileSync('security', ['list-keychains', '-d', 'user'], { encoding: 'utf8' })
  .split('\n').map(line => line.trim().replace(/^"|"$/gu, '')).filter(Boolean)
// `security` prints /private/var where mkdtemp hands out /var; compare the same path.
const canonical = path => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}
const writeSearchList = list => {
  if (list.length > 0) execFileSync('security', ['list-keychains', '-d', 'user', '-s', ...list], { stdio: ['ignore', 'ignore', 'pipe'] })
}
let searchQueue = Promise.resolve()
export const withKeychainInSearchList = (keychain, sign) => {
  if (keychain === undefined) return sign()
  const task = searchQueue.then(async () => {
    let before
    try {
      before = searchList()
    } catch {
      return sign()
    }
    const wanted = canonical(keychain)
    if (before.some(entry => canonical(entry) === wanted)) return sign()
    try {
      writeSearchList([...before, keychain])
    } catch {
      return sign()
    }
    try {
      return await sign()
    } finally {
      try {
        const now = searchList()
        if (now.some(entry => canonical(entry) === wanted)) writeSearchList(now.filter(entry => canonical(entry) !== wanted))
      } catch {
        // The temporary keychain is deleted after this; a stale search entry goes with it.
      }
    }
  })
  searchQueue = task.catch(() => {})
  return task
}

/** The same rule signIgnore follows: each entry is a regular expression over the file's path. */
export function ignores(signIgnore) {
  const patterns = signIgnore == null ? [] : Array.isArray(signIgnore) ? signIgnore : [signIgnore]
  const compiled = patterns.map((pattern) => {
    try {
      return new RegExp(pattern)
    } catch {
      return undefined
    }
  }).filter(Boolean)
  return file => compiled.some(pattern => pattern.test(file))
}

/**
 * Sign the app bundle, its helpers, frameworks and libraries included.
 * @param {{ app: string, identity: string, keychain?: string, signIgnore?: unknown,
 *   mainEntitlements?: string, childEntitlements?: string }} options `identity` is a certificate
 *   name, or '-' for ad-hoc; `signIgnore` keeps a nested bundle's own signature
 */
export async function signMacApp({ app, identity, keychain, signIgnore, mainEntitlements = MAIN_ENTITLEMENTS, childEntitlements = CHILD_ENTITLEMENTS }) {
  const { signAsync } = await import('@electron/osx-sign')
  const skip = ignores(signIgnore)
  const sign = () => signAsync({
    app,
    identity,
    // A certificate name comes from the .p12 and is never looked up in the trust settings.
    identityValidation: false,
    ...(keychain === undefined ? {} : { keychain }),
    platform: 'darwin',
    type: 'distribution',
    // The helper keeps the notarized signature it ships with; signing it again would fail.
    ignore: skip,
    // Every file takes the same options: no runtime, no timestamp, and the entitlements the app
    // used to be packed with. Nested code inherits them from the main executable.
    optionsForFile: filePath => ({
      hardenedRuntime: false,
      timestamp: 'none',
      entitlements: filePath === app ? mainEntitlements : childEntitlements,
    }),
  })
  await withKeychainInSearchList(keychain, sign)
}

/**
 * Check what was just signed: the bundle verifies, it carries no hardened runtime and no
 * timestamp, and a certificate build's requirement names the certificate rather than one build's
 * cdhash.
 * @param {string} app @param {{ certificate: boolean }} options
 * @returns {string} the designated requirement, as codesign prints it
 */
export function verifySignedApp(app, { certificate }) {
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: ['ignore', 'pipe', 'pipe'] })
  const shown = execFileSync('/usr/bin/codesign', ['-d', '-r-', app], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
  // `codesign -dv` writes its details to stderr, not stdout: read stdout and every flag below
  // goes unseen.
  const detailed = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=4', app], { encoding: 'utf8' })
  const details = `${detailed.stdout}${detailed.stderr}`
  const requirement = shown.split('\n').find(line => line.includes('designated =>')) ?? ''
  if (requirement === '') throw new Error('the app carries no designated requirement')
  if (certificate && !requirement.includes('certificate root = H"')) {
    throw new Error(`the app is not signed with the certificate (${requirement.trim()})`)
  }
  if (/flags=[^\n]*runtime/u.test(details)) throw new Error('the app carries a hardened runtime, which a certificate without a Team ID cannot use')
  if (/Timestamp=/u.test(details)) throw new Error('the app carries a timestamp, which makes the build wait on Apple')
  return requirement.trim()
}

/** electron-builder's afterPack hook: sign the packed app, with the certificate when there is one. */
export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = `${context.appOutDir}/${context.packager.appInfo.productFilename}.app`
  const configured = process.env.MAC_SIGN_IDENTITY
  const identity = configured === undefined || configured === '' ? '-' : configured
  const keychain = process.env.CSC_KEYCHAIN
  // The entries the packager's mac section keeps for nested code (DSH Computer Use).
  const signIgnore = context.packager.platformSpecificBuildOptions?.signIgnore
  await signMacApp({ app, identity, ...(keychain === undefined ? {} : { keychain }), signIgnore })
  const requirement = verifySignedApp(app, { certificate: identity !== '-' })
  console.error(`sign-mac-app: ${requirement}`)
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const [app, identity = '-', keychain] = process.argv.slice(2)
  if (app === undefined) {
    console.error('usage: node scripts/sign-mac-app.mjs <App.app> [certificate name|-] [keychain]')
    process.exit(2)
  }
  await signMacApp({ app, identity, keychain })
  console.error(`sign-mac-app: ${verifySignedApp(app, { certificate: identity !== '-' })}`)
}
