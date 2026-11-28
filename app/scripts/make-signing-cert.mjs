// Make the self-signed certificate that signs every Anbot macOS build.
//
//   MAC_SIGN_P12_PASSWORD='<a password you keep>' node scripts/make-signing-cert.mjs [--dir build/mac-sign]
//
// macOS records every system permission (Accessibility, Screen Recording, Automation, files) per
// app against the code signature's designated requirement. An ad-hoc signed build has no
// certificate, so its requirement is a cdhash that changes with every build: each update would
// ask for every permission again. Signed with the same certificate every time, the requirement
// is `identifier "…" and certificate root = H"…"`, which stays the same across builds and
// versions. No Apple Developer account is involved.
//
// The key, the certificate and the password stay on this machine. Put the .p12 into the
// MAC_SIGN_P12 repository secret (base64) and its password into MAC_SIGN_P12_PASSWORD; the
// release workflow imports them into a temporary keychain and signs with them. Never commit or
// print either one.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const DEFAULT_DIR = join(here, '..', 'build', 'mac-sign')
const DEFAULT_NAME = 'Anbot macOS Code Signing'

// A config file rather than -addext: the macOS runner's LibreSSL does not support -addext.
const CONFIG = `[req]
distinguished_name = dn
prompt = no
x509_extensions = codesign

[dn]
CN = %NAME%
O = Anbot

[codesign]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
`

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}

const dir = resolve(option('dir', DEFAULT_DIR))
const name = option('name', DEFAULT_NAME)
const p12 = join(dir, 'anbot-mac-sign.p12')
const certFile = join(dir, 'anbot-mac-sign.pem')
const keyFile = join(dir, 'anbot-mac-sign.key')
const password = process.env.MAC_SIGN_P12_PASSWORD

if (password === undefined || password === '') {
  console.error('make-signing-cert: set MAC_SIGN_P12_PASSWORD to the password the .p12 should have; it must not be lost, or the key cannot be used again')
  process.exit(2)
}
if (existsSync(p12) || existsSync(keyFile)) {
  console.error(`make-signing-cert: ${dir} already holds a key pair; delete it first if you mean to replace it`)
  process.exit(2)
}

mkdirSync(dir, { recursive: true })
const config = join(dir, 'openssl.cnf')
const passwordFile = join(dir, '.p12-password')
writeFileSync(passwordFile, `${password}\n`, { mode: 0o600 })
writeFileSync(config, CONFIG.replace('%NAME%', name.replaceAll('\n', ' ')))
try {
  // openssl writes the RSA key-generation progress to stderr; it is noise, not an error.
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650',
    '-keyout', keyFile, '-out', certFile, '-config', config], { stdio: ['ignore', 'ignore', 'pipe'] })
  // SHA1 MAC and 3DES: macOS's import accepts these whatever its OpenSSL generation is. The
  // password goes through a 0600 file, so it stays out of `ps`; the file goes with the config.
  execFileSync('openssl', ['pkcs12', '-export', '-inkey', keyFile, '-in', certFile, '-out', p12,
    '-name', name, '-passout', `file:${passwordFile}`,
    '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1'],
  { stdio: ['ignore', 'ignore', 'inherit'] })
} finally {
  rmSync(config, { force: true })
  rmSync(passwordFile, { force: true })
}
chmodSync(p12, 0o600)
chmodSync(keyFile, 0o600)

const subject = execFileSync('openssl', ['x509', '-in', certFile, '-noout', '-subject'], { encoding: 'utf8' }).trim()
const root = execFileSync('openssl', ['x509', '-in', certFile, '-noout', '-fingerprint', '-sha1'], { encoding: 'utf8' })
  .split('=')[1].trim().replaceAll(':', '').toLowerCase()
console.error(`make-signing-cert: ${subject}`)
console.error(`make-signing-cert: the designated requirement will read: identifier "<the app id>" and certificate root = H"${root}"`)
console.error(`make-signing-cert: wrote ${p12} and its key ${keyFile}; build/ is ignored, so neither can be committed`)
console.error('make-signing-cert: put these into the repository secrets yourself (base64 below; never paste them into an issue, a PR or a chat):')
console.error(`  MAC_SIGN_P12          base64 -i ${p12} | tr -d '\\n'`)
console.error(`  MAC_SIGN_P12_PASSWORD the value in MAC_SIGN_P12_PASSWORD`)
console.error(`make-signing-cert: keep ${keyFile} and the password offline; without them no build can carry the same signature again`)
