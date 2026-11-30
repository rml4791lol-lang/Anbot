// Prepare the macOS code-signing identity for a release build.
//
//   node scripts/setup-mac-signing.mjs              # before npm run dist: import the certificate
//   node scripts/setup-mac-signing.mjs --cleanup    # after the build, always: delete the keychain
//
// Every build is signed with the same self-signed certificate (scripts/make-signing-cert.mjs), so
// the designated requirement macOS records system permissions against is the same in every
// version. electron-builder does not look the identity up: its check would reject a certificate
// that is not trusted on the machine, and this one never is. scripts/sign-mac-app.mjs signs in
// the afterPack hook instead, given the certificate name and the keychain.
//
// The certificate and its password come from the MAC_SIGN_P12 (base64 of the .p12) and
// MAC_SIGN_P12_PASSWORD secrets. Nothing of them is printed.
//
// The keychain is a temporary one for this build, made where the build machine keeps its
// scratch files: $RUNNER_TEMP on CI, the system temporary folder elsewhere. Its path goes into
// $RUNNER_TEMP/anbot-signing-keychain (or <tmp>/anbot-signing-keychain), which --cleanup reads.
// Nothing touches the login or system keychain, or any trust setting: signing needs neither.
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The certificate and its password, when the run has them.
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ p12: string, password: string } | undefined}
 */
export function signingSecrets(env) {
  const p12 = (env.MAC_SIGN_P12 ?? '').trim()
  const password = env.MAC_SIGN_P12_PASSWORD ?? ''
  return p12 === '' || password === '' ? undefined : { p12, password }
}

/** Where the keychain's path is kept between the setup and the cleanup steps. */
export const keychainPointer = env => join(env.RUNNER_TEMP ?? tmpdir(), 'anbot-signing-keychain')

// A failure is reported by the tool and its exit status alone: execFileSync's own message quotes
// the whole command line, the import password included.
const run = (command, args) => {
  try {
    return execFileSync(command, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
  } catch (error) {
    const status = error instanceof Error && 'status' in error ? ` (exit ${String(error.status)})` : ''
    const stderr = error instanceof Error && 'stderr' in error && typeof error.stderr === 'string' ? error.stderr.trim().split('\n').at(-1) : ''
    throw new Error(`${command} ${args[0] ?? ''} failed${status}${stderr === '' ? '' : `: ${stderr}`}`)
  }
}

/**
 * The certificate's common name, read through `security` rather than openssl: the macOS runner's
 * LibreSSL has no `-legacy`, and this name is what the signing step is given.
 * @param {string} keychain @returns {string}
 */
export function certificateName(keychain) {
  const line = run('security', ['find-identity', '-p', 'codesigning', keychain]).split('\n').find(entry => entry.includes('"'))
  if (line === undefined) throw new Error('the keychain lists no code-signing certificate')
  return line.slice(line.indexOf('"') + 1, line.lastIndexOf('"'))
}

/**
 * Put the certificate into a keychain of this run's own, ready for codesign.
 *
 * `-T` limits the imported key to the two programs that sign; the partition list then lets those
 * read it without a prompt. No trust setting: a certificate that is not trusted still signs, and
 * the build verifies what it signed.
 * @param {{ p12Path: string, password: string, keychain: string, keychainPassword: string }} options
 * @returns {string} the certificate's common name
 */
export function importCertificate({ p12Path, password, keychain, keychainPassword }) {
  run('security', ['create-keychain', '-p', keychainPassword, keychain])
  run('security', ['set-keychain-settings', '-lut', '21600', keychain])
  run('security', ['unlock-keychain', '-p', keychainPassword, keychain])
  run('security', ['import', p12Path, '-k', keychain, '-P', password, '-T', '/usr/bin/codesign', '-T', '/usr/bin/productbuild'])
  run('security', ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', keychainPassword, keychain])
  // Not `find-identity -v`: the certificate is not trusted on this machine by design, so only the
  // plain listing shows it.
  return certificateName(keychain)
}

/** Delete the keychain at `keychain`, and the pointer to it. Absent already is fine. */
export function removeKeychain(keychain) {
  removeKeychainFromSearchList(keychain)
  if (!existsSync(keychain)) return false
  try {
    run('security', ['delete-keychain', keychain])
  } catch {
    // A keychain the login session already dropped: the file goes either way.
  }
  rmSync(keychain, { force: true })
  return true
}

/** Take a signing keychain out of the user's search list, where sign-mac-app.mjs adds it. */
export function removeKeychainFromSearchList(keychain) {
  const canonical = path => {
    try {
      return realpathSync(path)
    } catch {
      return path
    }
  }
  try {
    const list = run('security', ['list-keychains', '-d', 'user'])
      .split('\n').map(line => line.trim().replace(/^"|"$/gu, '')).filter(Boolean)
    const wanted = canonical(keychain)
    if (!list.some(entry => canonical(entry) === wanted)) return
    const next = list.filter(entry => canonical(entry) !== wanted)
    if (next.length > 0) run('security', ['list-keychains', '-d', 'user', '-s', ...next])
  } catch {
    // No user search list to change: deleting the keychain is enough.
  }
}

/**
 * Prepare signing for one build run.
 * @param {{ env: NodeJS.ProcessEnv, platform: string, workDir?: string, pid?: number }} options
 * @returns {{ identity: string, keychain?: string }}
 */
export function prepare({ env, platform, workDir = env.RUNNER_TEMP ?? tmpdir(), pid = process.pid }) {
  const pointer = keychainPointer(env)
  const secrets = platform === 'darwin' ? signingSecrets(env) : undefined
  if (secrets === undefined) {
    console.error('::warning::MAC_SIGN_P12 or MAC_SIGN_P12_PASSWORD is not set: the macOS build is ad-hoc signed, and each update asks for the system permissions again. Run `node scripts/make-signing-cert.mjs` once, add both values to the repository secrets, and build again.')
    return { identity: '-' }
  }
  const work = mkdtempSync(join(tmpdir(), 'anbot-mac-sign-'))
  const keychain = join(workDir, `anbot-signing-${String(pid)}.keychain-db`)
  const keychainPassword = `anbot-${String(pid)}-${Date.now().toString(36)}`
  try {
    mkdirSync(workDir, { recursive: true })
    const p12Path = join(work, 'signing.p12')
    writeFileSync(p12Path, Buffer.from(secrets.p12, 'base64'), { mode: 0o600 })
    const name = importCertificate({ p12Path, password: secrets.password, keychain, keychainPassword })
    writeFileSync(pointer, keychain)
    console.error(`setup-mac-signing: signing with "${name}" in ${keychain}`)
    return { identity: name, keychain }
  } catch (error) {
    // The half-made keychain holds the private key: it goes before anything else does.
    removeKeychain(keychain)
    console.error(`::warning::the signing certificate could not be used (${error instanceof Error ? error.message : String(error)}): this build is ad-hoc signed, so the next update asks for the system permissions again`)
    return { identity: '-' }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Delete the keychain a previous prepare() made, through the pointer it left. */
export function cleanup(env) {
  const pointer = keychainPointer(env)
  if (!existsSync(pointer)) return false
  const keychain = readFileSync(pointer, 'utf8').trim()
  rmSync(pointer, { force: true })
  return keychain === '' ? false : removeKeychain(keychain)
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const env = process.env
  if (process.argv.includes('--cleanup')) {
    console.error(cleanup(env) ? 'setup-mac-signing: the signing keychain is gone' : 'setup-mac-signing: no signing keychain to delete')
  } else {
    const { identity, keychain } = prepare({ env, platform: process.platform })
    const lines = `MAC_SIGN_IDENTITY=${identity}\n${keychain === undefined ? '' : `CSC_KEYCHAIN=${keychain}\n`}`
    if (env.GITHUB_ENV === undefined) console.error(lines.trimEnd())
    else appendFileSync(env.GITHUB_ENV, lines)
  }
}
