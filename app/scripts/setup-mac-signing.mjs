// The signing identity a macOS release build uses, and whether a certificate is there.
//
//   node scripts/setup-mac-signing.mjs            # run by the release workflow, before npm run dist
//
// Every build is signed with the same self-signed certificate (scripts/make-signing-cert.mjs), so
// the designated requirement macOS records system permissions against is the same in every
// version. Without one electron-builder ad-hoc signs: the requirement is then a cdhash, which
// changes with every build, and each update asks for every permission again.
//
// The certificate and its password come from the MAC_SIGN_P12 (base64 of the .p12) and
// MAC_SIGN_P12_PASSWORD repository secrets. Nothing of them is printed.
//
// The keychain belongs to the build machine alone: created for the run, holding the certificate,
// and never added to the login or the system keychain or to either one's trust settings. Nothing
// here changes what the machine trusts or prompts for an administrator. None of that is needed:
// codesign checks a bundle against its own designated requirement, and electron-builder lists an
// identity from its keychain alone. On a user's Mac the certificate is never trusted either, and
// the first open is the ordinary Gatekeeper 「仍要打开」, which stays the user's own decision.
//
// The build then reads MAC_SIGN_IDENTITY (the certificate name, or '-') and CSC_KEYCHAIN from
// $GITHUB_ENV.
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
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
 * LibreSSL has no `-legacy`, and this name is what electron-builder is given.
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
 * read it without a prompt. No trust setting, and no `-A`: nothing further is needed to sign.
 * @param {{ p12Path: string, password: string, keychain: string, keychainPassword: string }} options
 * @returns {string} the certificate's common name
 */
export function importCertificate({ p12Path, password, keychain, keychainPassword }) {
  run('security', ['create-keychain', '-p', keychainPassword, keychain])
  run('security', ['set-keychain-settings', '-lut', '21600', keychain])
  run('security', ['unlock-keychain', '-p', keychainPassword, keychain])
  run('security', ['import', p12Path, '-k', keychain, '-P', password, '-T', '/usr/bin/codesign', '-T', '/usr/bin/productbuild'])
  run('security', ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', keychainPassword, keychain])
  const name = certificateName(keychain)
  if (!run('security', ['find-identity', '-v', '-p', 'codesigning', keychain]).includes(name)) {
    throw new Error(`"${name}" is imported but not listed as a valid identity`)
  }
  return name
}

/**
 * Prepare signing for one build run.
 * @param {{ env: NodeJS.ProcessEnv, platform: string, keychainsDir?: string, pid?: number }} options
 * @returns {{ identity: string, keychain?: string }}
 */
export function prepare({ env, platform, keychainsDir = join(homedir(), 'Library', 'Keychains'), pid = process.pid }) {
  const secrets = platform === 'darwin' ? signingSecrets(env) : undefined
  if (secrets === undefined) {
    console.error('::warning::MAC_SIGN_P12 or MAC_SIGN_P12_PASSWORD is not set: the macOS build is ad-hoc signed, and each update asks for the system permissions again. Run `node scripts/make-signing-cert.mjs` once, add both values to the repository secrets, and build again.')
    return { identity: '-' }
  }
  const work = mkdtempSync(join(tmpdir(), 'anbot-mac-sign-'))
  const keychain = join(keychainsDir, `anbot-signing-${String(pid)}.keychain-db`)
  const keychainPassword = `anbot-${String(pid)}-${Date.now().toString(36)}`
  try {
    mkdirSync(keychainsDir, { recursive: true })
    const p12Path = join(work, 'signing.p12')
    writeFileSync(p12Path, Buffer.from(secrets.p12, 'base64'), { mode: 0o600 })
    const name = importCertificate({ p12Path, password: secrets.password, keychain, keychainPassword })
    console.error(`setup-mac-signing: signing with "${name}"`)
    return { identity: name, keychain }
  } catch (error) {
    console.error(`::warning::the signing certificate could not be used (${error instanceof Error ? error.message : String(error)}): this build is ad-hoc signed, so the next update asks for the system permissions again`)
    return { identity: '-' }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const env = process.env
  const { identity, keychain } = prepare({ env, platform: process.platform })
  const lines = `MAC_SIGN_IDENTITY=${identity}\n${keychain === undefined ? '' : `CSC_KEYCHAIN=${keychain}\n`}`
  if (env.GITHUB_ENV === undefined) console.error(lines.trimEnd())
  else appendFileSync(env.GITHUB_ENV, lines)
}
