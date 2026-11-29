// Sign a packaged macOS app after electron-builder has packed it and before the zip is made.
//
// electron-builder's own signing is off (`mac.identity: null`): it takes only an identity that
// validates against the machine's trust settings, and the project certificate is deliberately
// never trusted there, so it always fell back to ad-hoc. Signing here keeps every build on one
// certificate, and the designated requirement — what macOS keys the Accessibility and Screen
// Recording permissions on — the same from one version to the next. Without a certificate the
// app is ad-hoc sealed, as earlier builds were.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/**
 * Sign the app bundle, its helpers, frameworks and libraries included.
 * @param {{ app: string, identity: string, keychain?: string }} options `identity` is a
 *   certificate name, or '-' for ad-hoc
 */
export async function signMacApp({ app, identity, keychain }) {
  const { signAsync } = await import('@electron/osx-sign')
  await signAsync({
    app,
    identity,
    // A certificate name comes from the .p12 and is never looked up in the trust settings.
    identityValidation: false,
    ...(keychain === undefined ? {} : { keychain }),
    platform: 'darwin',
    type: 'distribution',
    hardenedRuntime: false,
    timestamp: false,
    // The helper keeps the notarized signature it ships with; signing it again would fail.
    ignore: /DSH Computer Use\.app/u,
  })
}

/**
 * Check what was just signed: the bundle verifies, and a certificate build's requirement names
 * the certificate rather than one build's cdhash.
 * @param {string} app @param {{ certificate: boolean }} options
 * @returns {string} the designated requirement, as codesign prints it
 */
export function verifySignedApp(app, { certificate }) {
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: ['ignore', 'pipe', 'pipe'] })
  const shown = execFileSync('/usr/bin/codesign', ['-d', '-r-', app], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
  const requirement = shown.split('\n').find(line => line.includes('designated =>')) ?? ''
  if (requirement === '') throw new Error('the app carries no designated requirement')
  if (certificate && !requirement.includes('certificate root = H"')) {
    throw new Error(`the app is not signed with the certificate (${requirement.trim()})`)
  }
  return requirement.trim()
}

/** electron-builder's afterPack hook: sign the packed app, with the certificate when there is one. */
export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = `${context.appOutDir}/${context.packager.appInfo.productFilename}.app`
  const configured = process.env.MAC_SIGN_IDENTITY
  const identity = configured === undefined || configured === '' ? '-' : configured
  const keychain = process.env.CSC_KEYCHAIN
  await signMacApp({ app, identity, ...(keychain === undefined ? {} : { keychain }) })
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
