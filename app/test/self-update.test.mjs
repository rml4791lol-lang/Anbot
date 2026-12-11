// The macOS self-update: a feed check, a signed download, and the plan for the swap script.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { describe, test } from 'node:test'

import {
  clearFinishedSelfUpdate, clearSelfUpdate, clearUpdateStage, downloadSelfUpdate, findSelfUpdate, markInstalled, prepareSwap,
  publicKeyFromBase64, readPublicKey, readPublicKeySync, selfUpdateAsset, selfUpdateDir, watchSelfUpdate,
} from '../src/self-update.mjs'
import { beginUpdate, readUpdateJournal } from '../src/update-journal.mjs'
import { RELEASE_PAGE, RELEASES_URL, watchReleases } from '../src/updates.mjs'

const quiet = { info() {}, error() {} }

function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-self-update-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function keys() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const raw = publicKey.export({ format: 'jwk' }).x
  return { publicKey, privateKey, base64: Buffer.from(raw, 'base64url').toString('base64') }
}

const release = (version, arch, url = `https://example.test/v${version}/Anbot-${version}-mac-${arch}.zip`, { page = `https://github.com/rml4791lol-lang/Anbot/releases/tag/v${version}`, signed = true } = {}) => ({
  tag_name: `v${version}`,
  html_url: page,
  draft: false,
  prerelease: false,
  assets: signed
    ? [{ name: selfUpdateAsset(arch)(version), browser_download_url: url }, { name: `${selfUpdateAsset(arch)(version)}.sig`, browser_download_url: `${url}.sig` }]
    : [{ name: selfUpdateAsset(arch)(version), browser_download_url: url }],
})

const feedOf = releases => async () => new Response(JSON.stringify(releases), { status: 200, headers: { 'content-type': 'application/json' } })

describe('self-update', () => {
  test('finds the newest self-updating build and ignores other architectures and drafts', async () => {
    const fetch = feedOf([
      release('0.0.4', 'arm64'),
      release('0.0.5', 'arm64'),
      release('0.0.6', 'arm64'),
      { ...release('0.0.9', 'arm64'), draft: true },
      { ...release('0.1.0', 'arm64'), prerelease: true },
    ])
    const found = await findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, feed: 'https://example.test/feed', log: quiet })
    assert.equal(found.version, '0.0.6')
    assert.equal(found.asset, 'Anbot-0.0.6-mac-arm64.zip')
    assert.equal(found.signatureUrl, `${found.url}.sig`)
  })

  test('a release without our asset does not count, and an older one is not offered', async () => {
    const fetch = feedOf([{ tag_name: 'v9.9.9', draft: false, prerelease: false, assets: [{ name: 'other.zip', browser_download_url: 'https://example.test/x.zip' }] }])
    assert.equal(await findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, feed: 'https://example.test/feed', log: quiet }), undefined)
    const older = feedOf([release('0.0.2', 'arm64')])
    assert.equal(await findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch: older, feed: 'https://example.test/feed', log: quiet }), undefined)
  })

  test('a failed check throws so the watcher never reports 「已是最新」', async () => {
    await assert.rejects(findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch: async () => new Response('no', { status: 500 }), feed: 'f', log: quiet }), /HTTP 500/u)
    await assert.rejects(findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch: async () => { throw new Error('offline') }, feed: 'f', log: quiet }), /offline/u)
    await assert.rejects(findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch: async () => new Response('{', { status: 200 }), feed: 'f', log: quiet }), /not an array/u)
  })

  test('a rate-limited feed falls back to the signed zip the release page points at', async () => {
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.4'
    const asset = 'https://github.com/rml4791lol-lang/Anbot/releases/download/v0.0.4/Anbot-0.0.4-mac-arm64.zip'
    const calls = []
    const fetch = async (url, options = {}) => {
      calls.push([url, options.method ?? 'GET'])
      if (url === RELEASES_URL) return new Response('rate limited', { status: 403 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: page }
      if (url === asset) return { ok: true, status: 200 }
      if (url === `${asset}.sig`) return { ok: true, status: 200 }
      throw new Error(`unexpected ${url}`)
    }
    // The page and its asset pair are reachable without the API: the signed zip is offered.
    assert.deepEqual(await findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, feed: RELEASES_URL, log: quiet }), {
      version: '0.0.4', page, asset: 'Anbot-0.0.4-mac-arm64.zip', url: asset, signatureUrl: `${asset}.sig`,
    })
    assert.deepEqual(calls, [[RELEASES_URL, 'GET'], [RELEASE_PAGE, 'GET'], [asset, 'HEAD'], [`${asset}.sig`, 'HEAD']])
  })

  test('a 429 falls back to the same signed zip', async () => {
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.4'
    const asset = 'https://github.com/rml4791lol-lang/Anbot/releases/download/v0.0.4/Anbot-0.0.4-mac-arm64.zip'
    const calls = []
    const fetch = async (url, options = {}) => {
      calls.push([url, options.method ?? 'GET'])
      if (url === RELEASES_URL) return new Response('too many requests', { status: 429 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: page }
      if (url === asset || url === `${asset}.sig`) return { ok: true, status: 200 }
      throw new Error(`unexpected ${url}`)
    }
    assert.deepEqual(await findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, feed: RELEASES_URL, log: quiet }), {
      version: '0.0.4', page, asset: 'Anbot-0.0.4-mac-arm64.zip', url: asset, signatureUrl: `${asset}.sig`,
    })
    assert.deepEqual(calls, [[RELEASES_URL, 'GET'], [RELEASE_PAGE, 'GET'], [asset, 'HEAD'], [`${asset}.sig`, 'HEAD']])
  })

  test('a release page whose zip has no .sig is only offered as a page', async () => {
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.4'
    const asset = 'https://github.com/rml4791lol-lang/Anbot/releases/download/v0.0.4/Anbot-0.0.4-mac-arm64.zip'
    const calls = []
    const fetch = async (url, options = {}) => {
      calls.push([url, options.method ?? 'GET'])
      if (url === RELEASES_URL) return new Response('rate limited', { status: 403 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: page }
      if (url === asset) return { ok: true, status: 200 }
      if (url === `${asset}.sig`) return { ok: false, status: 404 }
      throw new Error(`unexpected ${url}`)
    }
    assert.deepEqual(await findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, feed: RELEASES_URL, log: quiet }), { version: '0.0.4', page })
    // The page-only result rests on the signature really being absent: both assets were checked.
    assert.deepEqual(calls, [[RELEASES_URL, 'GET'], [RELEASE_PAGE, 'GET'], [asset, 'HEAD'], [`${asset}.sig`, 'HEAD']])
  })

  test('a release page with no newer version finds nothing', async () => {
    const calls = []
    const fetch = async (url) => {
      calls.push(String(url))
      if (url === RELEASES_URL) return new Response('rate limited', { status: 403 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.3' }
      throw new Error(`unexpected ${url}`)
    }
    assert.equal(await findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, feed: RELEASES_URL, log: quiet }), undefined)
    assert.deepEqual(calls, [RELEASES_URL, RELEASE_PAGE])
  })

  test('a rate-limited check downloads the signed zip from the release page', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    mkdirSync(appDir, { recursive: true })
    const { privateKey, base64 } = keys()
    const body = Buffer.from('zip')
    const signature = sign(null, Buffer.from(createHash('sha256').update(body).digest('hex')), privateKey).toString('base64')
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.4'
    const asset = 'https://github.com/rml4791lol-lang/Anbot/releases/download/v0.0.4/Anbot-0.0.4-mac-arm64.zip'
    const calls = []
    const fetch = async (url, options = {}) => {
      const method = options.method ?? 'GET'
      calls.push([url, method])
      if (url === RELEASES_URL) return new Response('rate limited', { status: 403 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: page }
      if (method === 'HEAD') return { ok: true, status: 200 }
      if (url === asset) return new Response(body, { status: 200 })
      if (url === `${asset}.sig`) return new Response(signature, { status: 200 })
      throw new Error(`unexpected ${url}`)
    }
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: RELEASES_URL, target: appDir,
      publicKey: publicKeyFromBase64(base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => {},
    })
    t.after(() => watcher.stop())
    const found = await watcher.latest()
    assert.equal(found.version, '0.0.4')
    assert.equal(await found.downloaded, true, 'the zip was downloaded and its signature verified')
    assert.equal(watcher.state().phase, 'downloaded')
    assert.equal(readFileSync(join(dir, 'downloads', 'Anbot-0.0.4-mac-arm64.zip')).toString(), body.toString())
    assert.deepEqual(calls, [
      [RELEASES_URL, 'GET'], [RELEASE_PAGE, 'GET'], [asset, 'HEAD'], [`${asset}.sig`, 'HEAD'],
      [asset, 'GET'], [`${asset}.sig`, 'GET'],
    ])
  })

  test('a signature from the release page that does not verify leaves no zip and installs nothing', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    mkdirSync(appDir, { recursive: true })
    const { base64 } = keys()
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.4'
    const asset = 'https://github.com/rml4791lol-lang/Anbot/releases/download/v0.0.4/Anbot-0.0.4-mac-arm64.zip'
    const name = 'Anbot-0.0.4-mac-arm64.zip'
    // A signature that is well-formed but over different bytes: the zip must not land.
    const wrong = sign(null, Buffer.from('not the digest'), keys().privateKey).toString('base64')
    const fetch = async (url, options = {}) => {
      if (url === RELEASES_URL) return new Response('rate limited', { status: 403 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: page }
      if (options.method === 'HEAD') return { ok: true, status: 200 }
      if (url === asset) return new Response('zip', { status: 200 })
      if (url === `${asset}.sig`) return new Response(wrong, { status: 200 })
      throw new Error(`unexpected ${url}`)
    }
    let quit = 0
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: RELEASES_URL, target: appDir,
      publicKey: publicKeyFromBase64(base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => { quit += 1 }, autoUpdate: false,
    })
    t.after(() => watcher.stop())
    await watcher.latest()
    watcher.check()
    await watcher.latest()
    assert.equal(watcher.state().phase, 'available')
    await assert.rejects(watcher.download(), /signature does not verify/u)
    assert.equal(watcher.state().phase, 'failed')
    assert.equal(existsSync(join(dir, 'downloads', name)), false, 'a failed check leaves no zip to install')
    await watcher.install()
    assert.equal(quit, 0, 'nothing installs without a verified signature')
  })

  test('a failed fallback is a failed check, not an up-to-date one', async () => {
    const fetch = async url => (url === RELEASES_URL ? new Response('rate limited', { status: 429 }) : new Response('gone', { status: 500 }))
    await assert.rejects(findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, feed: RELEASES_URL, log: quiet }), /release page returned HTTP 500/u)
  })

  test('a signature HEAD that answers 500 fails the check instead of offering the page', async () => {
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.4'
    const asset = 'https://github.com/rml4791lol-lang/Anbot/releases/download/v0.0.4/Anbot-0.0.4-mac-arm64.zip'
    const lines = []
    const log = { info: line => lines.push(line), error: line => lines.push(line) }
    const fetch = async (url) => {
      if (url === RELEASES_URL) return new Response('rate limited', { status: 403 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: page }
      if (url === asset) return { ok: true, status: 200 }
      if (url === `${asset}.sig`) return { ok: false, status: 500 }
      throw new Error(`unexpected ${url}`)
    }
    // Only a 404 says the release has no signature; a server error must stay visible as a
    // failed check, never read as an unsigned release.
    await assert.rejects(
      findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, feed: RELEASES_URL, log }),
      /HTTP 500/u,
    )
    assert.deepEqual(lines, [
      'Anbot: update check falls back to the release page',
      'Anbot: update 0.0.4 signature check failed: HTTP 500',
    ])
  })

  test('a signature HEAD that answers 500 shows a failed check, not the release page', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    mkdirSync(appDir, { recursive: true })
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.4'
    const asset = 'https://github.com/rml4791lol-lang/Anbot/releases/download/v0.0.4/Anbot-0.0.4-mac-arm64.zip'
    const lines = []
    const log = { info: line => lines.push(line), error: line => lines.push(line) }
    const fetch = async (url) => {
      if (url === RELEASES_URL) return new Response('rate limited', { status: 403 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: page }
      if (url === asset) return { ok: true, status: 200 }
      if (url === `${asset}.sig`) return { ok: false, status: 500 }
      throw new Error(`unexpected ${url}`)
    }
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: RELEASES_URL, target: appDir,
      publicKey: publicKeyFromBase64(keys().base64), dir: join(dir, 'downloads'), fetch, log,
      beforeInstall: async () => {}, quit: () => {}, autoUpdate: false,
    })
    t.after(() => watcher.stop())
    await watcher.latest()
    watcher.check()
    await watcher.latest()
    assert.equal(watcher.state().phase, 'failed', 'a broken signature probe fails the check')
    assert.match(watcher.state().error, /HTTP 500/u)
    assert.ok(lines.some(line => line.includes('signature check failed: HTTP 500')), lines.join('\n'))
  })

  test('a signature HEAD that breaks fails the check instead of offering the page', async () => {
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.4'
    const asset = 'https://github.com/rml4791lol-lang/Anbot/releases/download/v0.0.4/Anbot-0.0.4-mac-arm64.zip'
    const fetch = async (url) => {
      if (url === RELEASES_URL) return new Response('rate limited', { status: 403 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: page }
      if (url === asset) return { ok: true, status: 200 }
      if (url === `${asset}.sig`) throw new Error('connection reset')
      throw new Error(`unexpected ${url}`)
    }
    await assert.rejects(
      findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, feed: RELEASES_URL, log: quiet }),
      /connection reset/u,
    )
  })

  test('a feed of the user’s own that fails does not fall back to GitHub', async () => {
    const calls = []
    const fetch = async (url) => { calls.push(url); return new Response('no', { status: 403 }) }
    await assert.rejects(findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, feed: 'https://example.test/feed', log: quiet }), /HTTP 403/u)
    assert.deepEqual(calls, ['https://example.test/feed'])
  })

  test('downloads only when the signature over the digest verifies', async (t) => {
    const dir = tmp(t)
    const { privateKey, base64 } = keys()
    const body = Buffer.from('the zip bytes')
    const digest = createHash('sha256').update(body).digest('hex')
    const signature = sign(null, Buffer.from(digest), privateKey).toString('base64')
    const fetch = async (url) => {
      if (url.endsWith('.sig')) return new Response(signature, { status: 200 })
      return new Response(body, { status: 200 })
    }
    const found = { version: '0.0.4', asset: 'Anbot-0.0.4-mac-arm64.zip', url: 'https://example.test/x.zip', signatureUrl: 'https://example.test/x.zip.sig' }
    const result = await downloadSelfUpdate({ found, dir, publicKey: publicKeyFromBase64(base64), fetch, log: quiet })
    assert.equal(result.sha256, digest)
    assert.equal(readFileSync(result.zip).toString(), body.toString())
  })

  test('a wrong signature leaves nothing on disk', async (t) => {
    const dir = tmp(t)
    const { base64 } = keys()
    const other = keys()
    const digest = createHash('sha256').update('bytes').digest('hex')
    const signature = sign(null, Buffer.from(digest), other.privateKey).toString('base64')
    const fetch = async (url) => (url.endsWith('.sig') ? new Response(signature, { status: 200 }) : new Response('bytes', { status: 200 }))
    const found = { version: '0.0.4', asset: 'Anbot-0.0.4-mac-arm64.zip', url: 'https://example.test/x.zip', signatureUrl: 'https://example.test/x.zip.sig' }
    await assert.rejects(
      downloadSelfUpdate({ found, dir, publicKey: publicKeyFromBase64(base64), fetch, log: quiet }),
      /signature does not verify/u,
    )
    assert.equal(existsSync(join(dir, found.asset)), false)
  })

  test('a download over the cap, or one that breaks, leaves no zip to sign', async (t) => {
    const dir = tmp(t)
    const { base64 } = keys()
    const found = { version: '0.0.4', asset: 'Anbot-0.0.4-mac-arm64.zip', url: 'https://example.test/x.zip', signatureUrl: 'https://example.test/x.zip.sig' }
    const body = Buffer.alloc(64, 7)
    const streamed = async (url) => (url.endsWith('.sig') ? new Response('', { status: 200 }) : new Response(body, { status: 200 }))
    await assert.rejects(
      downloadSelfUpdate({ found, dir, publicKey: publicKeyFromBase64(base64), fetch: streamed, log: quiet, maxBytes: 32 }),
      /larger than 32 bytes/u,
    )
    assert.equal(existsSync(join(dir, found.asset)), false)
    // A feed that declares the size is refused before its body is read.
    const declared = async (url) => (url.endsWith('.sig')
      ? new Response('', { status: 200 })
      : new Response(body, { status: 200, headers: { 'content-length': '64' } }))
    await assert.rejects(
      downloadSelfUpdate({ found, dir, publicKey: publicKeyFromBase64(base64), fetch: declared, log: quiet, maxBytes: 32 }),
      /larger than 32 bytes/u,
    )
    assert.equal(existsSync(join(dir, found.asset)), false)
    // Half a zip must not stay behind for the next attempt to append to.
    const broken = async (url) => {
      if (url.endsWith('.sig')) return new Response('', { status: 200 })
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3]))
          controller.error(new Error('connection reset'))
        },
      }), { status: 200 })
    }
    await assert.rejects(
      downloadSelfUpdate({ found, dir, publicKey: publicKeyFromBase64(base64), fetch: broken, log: quiet }),
      /connection reset/u,
    )
    assert.equal(existsSync(join(dir, found.asset)), false)
  })

  test('two asks share one download over the zip', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    mkdirSync(appDir, { recursive: true })
    const { privateKey, base64 } = keys()
    const body = Buffer.from('zip')
    const signature = sign(null, Buffer.from(createHash('sha256').update(body).digest('hex')), privateKey).toString('base64')
    let zipHits = 0
    let openGate
    const gate = new Promise((resolve) => { openGate = resolve })
    const fetch = async (url) => {
      if (String(url).includes('/releases')) return new Response(JSON.stringify([release('0.0.4', 'arm64')]), { status: 200 })
      if (String(url).endsWith('.sig')) return new Response(signature, { status: 200 })
      zipHits += 1
      await gate
      return new Response(body, { status: 200 })
    }
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: 'https://example.test/releases', target: appDir,
      publicKey: publicKeyFromBase64(base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => {}, autoUpdate: false,
    })
    t.after(() => watcher.stop())
    watcher.check()
    await watcher.latest()
    const first = watcher.download()
    const second = watcher.download()
    openGate()
    assert.equal(await first, true)
    assert.equal(await second, true)
    assert.equal(zipHits, 1, 'a second ask joins the download in flight')
  })

  test('a public key has to be 32 bytes', () => {
    assert.throws(() => publicKeyFromBase64(Buffer.from('short').toString('base64')), /32 bytes/u)
    assert.equal(publicKeyFromBase64(keys().base64).asymmetricKeyType, 'ed25519')
  })

  test('a missing or broken key file reads as no key', async (t) => {
    const dir = tmp(t)
    assert.equal(await readPublicKey(join(dir, 'missing')), undefined)
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(dir, 'bad'), 'not a key')
    assert.equal(await readPublicKey(join(dir, 'bad')), undefined)
    writeFileSync(join(dir, 'good'), keys().base64)
    assert.equal((await readPublicKey(join(dir, 'good'))).asymmetricKeyType, 'ed25519')
  })

  test('the swap plan quotes every path and the script is executable', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Applications with a space')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(appDir, { recursive: true })
    const target = join(appDir, "Anbot's.app")
    const { script, plan } = await prepareSwap({ dir, target, zip: join(dir, 'update.zip'), sha256: 'a'.repeat(64) })
    const text = readFileSync(plan, 'utf8')
    const stage = /^stage='(.*)'$/mu.exec(text)[1]
    assert.equal(/^target='(.*)'$/mu.exec(text)[1], target.replaceAll("'", `'\\''`))
    assert.match(text, /^sha256='[a-f]{64}'$/mu)
    // The stage is a folder beside the app, since a rename cannot cross file systems.
    assert.equal(dirname(stage), appDir)
    assert.ok(basename(stage).startsWith('.anbot-update-'), stage)
    if (process.platform !== 'win32') assert.equal(statSync(script).mode & 0o777, 0o755)
    assert.match(readFileSync(script, 'utf8'), /codesign --verify --deep --strict/u)
    await clearSelfUpdate({ dir, stage })
    assert.equal(existsSync(dir), false)
    assert.equal(existsSync(stage), false)
  })

  test('the download folder sits under userData', () => {
    const userData = join(tmpdir(), 'Anbot')
    assert.equal(selfUpdateDir(userData), join(userData, 'self-update'))
  })

  test('a check with autoUpdate on downloads at once and installs on a yes', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(appDir, { recursive: true })
    const { privateKey, base64 } = keys()
    const body = Buffer.from('zip')
    const digest = createHash('sha256').update(body).digest('hex')
    const signature = sign(null, Buffer.from(digest), privateKey).toString('base64')
    const fetch = async (url) => {
      if (String(url).includes('/releases')) return new Response(JSON.stringify([release('0.0.4', 'arm64')]), { status: 200 })
      if (String(url).endsWith('.sig')) return new Response(signature, { status: 200 })
      return new Response(body, { status: 200 })
    }
    const asked = []
    let quit = 0
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: 'https://example.test/releases', target: appDir,
      publicKey: publicKeyFromBase64(base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => { quit += 1 },
      ask: async (version) => { asked.push(version); return false },
    })
    t.after(() => watcher.stop())
    const found = await watcher.latest()
    // latest() settles with the check; the download it hands out settles on its own.
    assert.equal(await found.downloaded, true)
    assert.equal(watcher.state().phase, 'downloaded')
    assert.equal(watcher.state().version, '0.0.4')
    await new Promise(resolve => { setTimeout(resolve, 10) })
    assert.deepEqual(asked, ['0.0.4'])
    assert.equal(quit, 0)
  })

  test('a failed signature leaves the state failed and the feed check on demand works', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(appDir, { recursive: true })
    const { base64 } = keys()
    const fetch = async (url) => {
      if (String(url).includes('/releases')) return new Response(JSON.stringify([release('0.0.4', 'arm64')]), { status: 200 })
      if (String(url).endsWith('.sig')) return new Response(sign(null, Buffer.from('nope'), keys().privateKey).toString('base64'), { status: 200 })
      return new Response('zip', { status: 200 })
    }
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: 'https://example.test/releases', target: appDir,
      publicKey: publicKeyFromBase64(base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => {}, autoUpdate: false,
    })
    t.after(() => watcher.stop())
    await watcher.latest()
    assert.equal(watcher.state().phase, 'idle')
    watcher.check()
    await watcher.latest()
    assert.equal(watcher.state().phase, 'available')
    await assert.rejects(watcher.download(), /signature does not verify/u)
    assert.equal(watcher.state().phase, 'failed', 'a failed download is a failed update, not a check still on')
  })

  test('latest() gives the failure page the version and the download, as watchUpdates does', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(appDir, { recursive: true })
    const { privateKey, base64 } = keys()
    const body = Buffer.from('zip')
    const signature = sign(null, Buffer.from(createHash('sha256').update(body).digest('hex')), privateKey).toString('base64')
    const fetch = async (url) => {
      if (String(url).includes('/releases')) return new Response(JSON.stringify([release('0.0.4', 'arm64')]), { status: 200 })
      if (String(url).endsWith('.sig')) return new Response(signature, { status: 200 })
      return new Response(body, { status: 200 })
    }
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: 'https://example.test/releases', target: appDir,
      publicKey: publicKeyFromBase64(base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => {},
    })
    t.after(() => watcher.stop())
    const found = await watcher.latest()
    assert.equal(found.version, '0.0.4')
    // The banner races `downloaded` against a clock and reads a plain boolean from it.
    assert.equal(await found.downloaded, true)
    assert.equal(watcher.state().phase, 'downloaded')
  })

  test('a fallback to the release page tells the banner so, and installs nothing', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(appDir, { recursive: true })
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.4'
    const asset = 'https://github.com/rml4791lol-lang/Anbot/releases/download/v0.0.4/Anbot-0.0.4-mac-arm64.zip'
    const fetch = async (url) => {
      if (url === RELEASES_URL) return new Response('rate limited', { status: 403 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: page }
      if (url === asset) return { ok: true, status: 200 }
      if (url === `${asset}.sig`) return { ok: false, status: 404 }
      throw new Error(`unexpected ${url}`)
    }
    let quit = 0
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: RELEASES_URL, target: appDir,
      publicKey: publicKeyFromBase64(keys().base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => { quit += 1 },
    })
    t.after(() => watcher.stop())
    const found = await watcher.latest()
    assert.equal(found.page, page, 'the banner opens the release page')
    assert.equal(await found.downloaded, false, 'nothing installs itself without a signed zip')
    assert.deepEqual(watcher.state(), { phase: 'available', version: '0.0.4', page, autoUpdate: true })
    await watcher.install()
    assert.equal(quit, 0, 'no swap without a zip')
  })

  test('the new version clears the zip and the stage it was installed from', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Applications')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(appDir, { recursive: true })
    const downloads = join(dir, 'downloads')
    const zip = join(downloads, 'Anbot-0.0.4-mac-arm64.zip')
    mkdirSync(downloads, { recursive: true })
    const { stage } = await prepareSwap({ dir: downloads, target: join(appDir, 'Anbot.app'), zip, sha256: 'a'.repeat(64) })
    await markInstalled({ dir: downloads, version: '0.0.4', stage })

    // Another version is not this install's update: the leftovers stay for a look.
    assert.equal(await clearFinishedSelfUpdate({ dir: downloads, version: '0.0.3', target: join(appDir, 'Anbot.app') }), false)
    assert.equal(existsSync(stage), true)

    assert.equal(await clearFinishedSelfUpdate({ dir: downloads, version: '0.0.4', target: join(appDir, 'Anbot.app') }), true)
    assert.equal(existsSync(downloads), false, 'the download folder is gone')
    assert.equal(existsSync(stage), false, 'the stage beside the app is gone')
    // A start without a marker does nothing and does not throw.
    assert.equal(await clearFinishedSelfUpdate({ dir: join(dir, 'none'), version: '0.0.4', target: join(appDir, 'Anbot.app') }), false)
  })

  test('the sync key reader matches the async one', async (t) => {
    const dir = tmp(t)
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(dir, 'key'), keys().base64)
    const sync = readPublicKeySync(join(dir, 'key'))
    const async = await readPublicKey(join(dir, 'key'))
    assert.equal(sync.asymmetricKeyType, 'ed25519')
    assert.equal(sync.export({ format: 'jwk' }).x, async.export({ format: 'jwk' }).x)
    assert.equal(readPublicKeySync(join(dir, 'missing')), undefined)
  })
})

describe('watchReleases where the release page is the whole update', () => {
  test('a reachable zip without a detached signature still opens the page, as before', async (t) => {
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.1.9'
    const asset = 'https://github.com/rml4791lol-lang/Anbot/releases/download/v0.1.9/Anbot-0.1.9-mac-arm64.zip'
    const calls = []
    const lines = []
    const log = { info: line => lines.push(line), error: line => lines.push(line) }
    const fetch = async (url, options = {}) => {
      calls.push({ url, options })
      if (url === RELEASES_URL) return new Response('rate limited', { status: 403 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: page }
      if (url === asset) return { ok: true, status: 200 }
      throw new Error(`unexpected ${url}`)
    }
    const updates = watchReleases({ current: '0.1.7', arch: 'arm64', fetch, log })
    t.after(updates.stop)
    assert.deepEqual(await updates.latest(), { version: '0.1.9', page })
    // Windows, a Linux deb and a macOS build without the update key install nothing: their
    // check never asks for a signature and behaves exactly as before.
    assert.deepEqual(calls.map(call => call.url), [RELEASES_URL, RELEASE_PAGE, asset])
    assert.equal(calls[2].options.method, 'HEAD')
    assert.deepEqual(lines, ['Anbot: update 0.1.9 available'])
    assert.deepEqual(updates.state(), { phase: 'available', version: '0.1.9', page, autoUpdate: true })
  })
})

describe('the feed of a build without ANBOT_UPDATE_URL', () => {
  test('a self-update without a feed checks the GitHub releases and never fails for it', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    mkdirSync(appDir, { recursive: true })
    const { base64 } = keys()
    const calls = []
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.4'
    const asset = 'https://github.com/rml4791lol-lang/Anbot/releases/download/v0.0.4/Anbot-0.0.4-mac-arm64.zip'
    const fetch = async (url) => {
      calls.push(String(url))
      if (url === RELEASES_URL) return new Response('rate limited', { status: 403 })
      if (url === RELEASE_PAGE) return { ok: true, status: 200, url: page }
      if (url === asset) return { ok: true, status: 200 }
      if (url === `${asset}.sig`) return { ok: false, status: 404 }
      throw new Error(`unexpected ${url}`)
    }
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', target: appDir,
      publicKey: publicKeyFromBase64(base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => {},
    })
    t.after(() => watcher.stop())
    const found = await watcher.latest()
    // No feed given: the request goes to the releases API, and a rate-limited answer falls back
    // to the release page; a zip without its signature leaves only the page to offer.
    assert.deepEqual(calls, [RELEASES_URL, RELEASE_PAGE, asset, `${asset}.sig`])
    assert.equal(found.version, '0.0.4')
    assert.equal(found.page, page)
    assert.equal(watcher.state().phase, 'available')
  })

  test('findSelfUpdate defaults to the releases API', async () => {
    const calls = []
    const fetch = async (url) => { calls.push(String(url)); return new Response(JSON.stringify([]), { status: 200 }) }
    assert.equal(await findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, log: quiet }), undefined)
    assert.deepEqual(calls, [RELEASES_URL])
  })
})

describe('a release without a detached signature', () => {
  test('is offered as a page, not downloaded again and again', async () => {
    const page = 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.5'
    const zip = { name: 'Anbot-0.0.5-mac-arm64.zip', browser_download_url: 'https://example.test/Anbot-0.0.5-mac-arm64.zip' }
    const published = { tag_name: 'v0.0.5', html_url: page, draft: false, prerelease: false, assets: [zip] }
    const calls = []
    const fetch = async (url) => { calls.push(String(url)); return new Response(JSON.stringify([published]), { status: 200 }) }
    const found = await findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, log: quiet })
    // No .sig asset: the banner opens the release page, and nothing is downloaded.
    assert.deepEqual(found, { version: '0.0.5', page })
    assert.deepEqual(calls, [RELEASES_URL])
  })

  test('a release with the signature downloads, as before', async () => {
    const zip = { name: 'Anbot-0.0.5-mac-arm64.zip', browser_download_url: 'https://example.test/Anbot-0.0.5-mac-arm64.zip' }
    const sig = { name: 'Anbot-0.0.5-mac-arm64.zip.sig', browser_download_url: 'https://example.test/Anbot-0.0.5-mac-arm64.zip.sig' }
    const fetch = async () => new Response(JSON.stringify([{ tag_name: 'v0.0.5', html_url: 'https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.0.5', draft: false, prerelease: false, assets: [zip, sig] }]), { status: 200 })
    const found = await findSelfUpdate({ current: '0.0.3', arch: 'arm64', fetch, log: quiet })
    assert.equal(found.url, zip.browser_download_url)
    assert.equal(found.signatureUrl, sig.browser_download_url)
  })
})

describe('the update marker', () => {
  test('cannot point the delete outside the app it belongs to', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Applications')
    const precious = join(dir, 'Documents')
    mkdirSync(appDir, { recursive: true })
    mkdirSync(precious, { recursive: true })
    writeFileSync(join(precious, 'thesis.txt'), 'do not delete')
    const downloads = join(dir, 'downloads')
    const zip = join(downloads, 'Anbot-0.0.4-mac-arm64.zip')
    mkdirSync(downloads, { recursive: true })
    writeFileSync(zip, 'zip')

    // A marker whose stage is a folder somewhere else entirely.
    await markInstalled({ dir: downloads, version: '0.0.4', stage: precious })
    assert.equal(await clearFinishedSelfUpdate({ dir: downloads, version: '0.0.4', target: join(appDir, 'Anbot.app') }), true)
    assert.equal(existsSync(join(precious, 'thesis.txt')), true, 'a path outside the app is left alone')

    // A marker naming a stage beside the app that is not one of ours.
    const other = join(appDir, 'Anbot.app')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'ours.txt'), 'still here')
    await markInstalled({ dir: downloads, version: '0.0.4', stage: other })
    assert.equal(await clearFinishedSelfUpdate({ dir: downloads, version: '0.0.4', target: join(appDir, 'Anbot.app') }), true)
    assert.equal(existsSync(join(other, 'ours.txt')), true, 'a folder not named .anbot-update- is left alone')

    // The stage prepareSwap makes is deleted.
    const { stage } = await prepareSwap({ dir: downloads, target: join(appDir, 'Anbot.app'), zip, sha256: 'a'.repeat(64) })
    await markInstalled({ dir: downloads, version: '0.0.4', stage })
    await clearFinishedSelfUpdate({ dir: downloads, version: '0.0.4', target: join(appDir, 'Anbot.app') })
    assert.equal(existsSync(stage), false)
  })

  test('leaves the stage for the journal to name', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Applications')
    mkdirSync(appDir, { recursive: true })
    const downloads = join(dir, 'downloads')
    const zip = join(downloads, 'Anbot-0.0.4-mac-arm64.zip')
    mkdirSync(downloads, { recursive: true })
    writeFileSync(zip, 'zip')
    const { stage } = await prepareSwap({ dir: downloads, target: join(appDir, 'Anbot.app'), zip, sha256: 'a'.repeat(64) })
    await markInstalled({ dir: downloads, version: '0.0.4', stage })
    // The journal names the stage when the swap kept it: the app deletes it there, with the
    // guards of clearUpdateStage.
    assert.equal(await clearFinishedSelfUpdate({ dir: downloads, version: '0.0.4', target: join(appDir, 'Anbot.app'), stage: false }), true)
    assert.equal(existsSync(downloads), false, 'the download folder is gone')
    assert.equal(existsSync(stage), true, 'the stage stays for clearUpdateStage')
  })
})

describe('the swap script', () => {
  test('waits for the old app to quit before it moves anything', () => {
    const source = readFileSync(new URL('../src/self-update.mjs', import.meta.url), 'utf8')
    const swap = source.match(/const SWAP_SCRIPT = `([\s\S]*?)`\r?\n/u)[1]
    // A pid arrives from the plan; the script polls it, gives up after 30 s, and touches no
    // bundle until the old app is gone.
    assert.match(swap, /\. "\$1"/u)
    assert.match(swap, /\bpid\b/u)
    assert.match(swap, /^.*\/bin\/kill -0 "\$pid".*$/mu)
    assert.match(swap, /(30|thirty)/iu)
    const waitAt = swap.indexOf('kill -0')
    const firstMove = swap.search(/^\s*\/bin\/mv "/mu)
    assert.ok(waitAt > 0 && firstMove > waitAt, 'the wait comes before the first move')
  })
})

describe('installing at the next quit', () => {
  test('a downloaded update is swapped in as the app quits, without the ask', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    mkdirSync(appDir, { recursive: true })
    const { privateKey, base64 } = keys()
    const body = Buffer.from('zip')
    const signature = sign(null, Buffer.from(createHash('sha256').update(body).digest('hex')), privateKey).toString('base64')
    const fetch = async (url) => {
      if (String(url).includes('/releases')) return new Response(JSON.stringify([release('0.0.4', 'arm64')]), { status: 200 })
      if (String(url).endsWith('.sig')) return new Response(signature, { status: 200 })
      return new Response(body, { status: 200 })
    }
    const launched = []
    let quit = 0
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: 'https://example.test/releases', target: appDir,
      publicKey: publicKeyFromBase64(base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => { quit += 1 },
      ask: async () => false,
      spawn: (command, args) => { launched.push([command, ...args]); return { unref() {} } },
    })
    t.after(() => watcher.stop())
    const found = await watcher.latest()
    assert.equal(await found.downloaded, true)
    // The user said 「later」: nothing is swapped yet, and the app goes on.
    assert.equal(quit, 0)
    assert.deepEqual(launched, [])
    // As the app quits, the swap starts; the marker is there for the new build.
    assert.equal(await watcher.installAtQuit(), true)
    assert.equal(launched.length, 1)
    assert.equal(launched[0][0], '/bin/bash')
    assert.equal(existsSync(join(dir, 'downloads', 'installed.json')), true)
    assert.equal(quit, 0, 'installAtQuit does not quit: the caller is already on its way out')
  })

  test('no downloaded update means nothing runs at the quit', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    mkdirSync(appDir, { recursive: true })
    const launched = []
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: 'https://example.test/releases', target: appDir,
      publicKey: publicKeyFromBase64(keys().base64), dir: join(dir, 'downloads'), log: quiet,
      fetch: async () => new Response(JSON.stringify([]), { status: 200 }),
      beforeInstall: async () => {}, quit: () => {}, autoUpdate: false,
      spawn: (...args) => { launched.push(args); return { unref() {} } },
    })
    t.after(() => watcher.stop())
    await watcher.latest()
    assert.equal(await watcher.installAtQuit(), false)
    assert.deepEqual(launched, [])
  })
})

describe('a staging that failed', () => {
  test('is staged again by the next attempt, not replayed', async (t) => {
    const dir = tmp(t)
    // The app's folder is not there yet: making the stage beside it fails, and nothing else does.
    const target = join(dir, 'Applications', 'Anbot.app')
    const { privateKey, base64 } = keys()
    const body = Buffer.from('zip')
    const signature = sign(null, Buffer.from(createHash('sha256').update(body).digest('hex')), privateKey).toString('base64')
    const fetch = async (url) => {
      if (String(url).includes('/releases')) return new Response(JSON.stringify([release('0.0.4', 'arm64')]), { status: 200 })
      if (String(url).endsWith('.sig')) return new Response(signature, { status: 200 })
      return new Response(body, { status: 200 })
    }
    const launched = []
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: 'https://example.test/releases', target,
      publicKey: publicKeyFromBase64(base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => {},
      spawn: (command, args) => { launched.push([command, ...args]); return { unref() {} } },
    })
    t.after(() => watcher.stop())
    await (await watcher.latest()).downloaded
    assert.equal(await watcher.install(), false, 'the stage could not be made')
    assert.equal(watcher.state().phase, 'failed')
    assert.equal(watcher.state().stage, 'install')
    assert.equal(watcher.state().reason, 'stage')
    assert.deepEqual(launched, [])
    // The cause has passed: the same session must be able to try again, without a restart.
    mkdirSync(join(dir, 'Applications'), { recursive: true })
    assert.equal(await watcher.install(), true)
    assert.equal(launched.length, 1)
  })
})

describe('a swap that gives up', { skip: process.platform !== 'darwin' && 'the swap extracts with macOS ditto' }, () => {
  const runSwap = ({ plan, script }) => spawnSync('/bin/bash', [script, plan], { encoding: 'utf8', timeout: 60_000 })

  // The pid the swap waits for is gone, so the wait passes and the test reaches what it is about.
  const deadPid = () => {
    const done = spawnSync(process.execPath, ['-e', ''], { stdio: 'ignore' })
    return done.pid
  }

  test('a zip without Anbot.app leaves no stage behind', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Applications')
    mkdirSync(appDir, { recursive: true })
    const downloads = join(dir, 'downloads')
    const zip = join(downloads, 'Anbot-0.0.4-mac-arm64.zip')
    mkdirSync(join(downloads, 'other'), { recursive: true })
    writeFileSync(join(downloads, 'other', 'readme.txt'), 'not an app')
    execFileSync('/usr/bin/ditto', ['-c', '-k', join(downloads, 'other'), zip])
    const { script, plan, stage } = await prepareSwap({ dir: downloads, target: join(appDir, 'Anbot.app'), zip, sha256: 'a'.repeat(64), pid: deadPid() })
    const ran = runSwap({ plan, script })
    assert.notEqual(ran.status, 0, 'a zip without the app fails the swap')
    assert.equal(existsSync(stage), false, 'the stage is gone whatever way the swap ended')
  })

  test('a digest that changed leaves no stage behind', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Applications')
    mkdirSync(appDir, { recursive: true })
    const downloads = join(dir, 'downloads')
    const zip = join(downloads, 'Anbot-0.0.4-mac-arm64.zip')
    mkdirSync(join(downloads, 'pkgs', 'Anbot.app', 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(join(downloads, 'pkgs', 'Anbot.app', 'Contents', 'MacOS', 'Anbot'), '#!/bin/sh\n', { mode: 0o755 })
    // ditto stores the folder's contents: archiving `pkgs` puts Anbot.app at the zip's top level.
    execFileSync('/usr/bin/ditto', ['-c', '-k', join(downloads, 'pkgs'), zip])
    const { script, plan, stage } = await prepareSwap({ dir: downloads, target: join(appDir, 'Anbot.app'), zip, sha256: 'b'.repeat(64), pid: deadPid() })
    const ran = runSwap({ plan, script })
    assert.equal(ran.status, 5)
    assert.equal(existsSync(stage), false, 'the stage is gone after a changed digest')
  })

  test('a wait that gives up leaves no stage behind', async (t) => {
    const dir = tmp(t)
    const appDir = join(dir, 'Applications')
    mkdirSync(appDir, { recursive: true })
    const downloads = join(dir, 'downloads')
    const zip = join(downloads, 'Anbot-0.0.4-mac-arm64.zip')
    mkdirSync(downloads, { recursive: true })
    writeFileSync(zip, 'zip')
    // A process that answers kill -0 but never ends: the app this swap waits for.
    const alive = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' })
    t.after(() => alive.kill())
    const { script, plan, stage } = await prepareSwap({ dir: downloads, target: join(appDir, 'Anbot.app'), zip, sha256: 'a'.repeat(64), pid: alive.pid })
    // The wait is 60 half-seconds; the same script with a shorter wait is what the test runs.
    const slower = readFileSync(script, 'utf8').replace('seq 1 60', 'seq 1 4')
    writeFileSync(script, slower)
    const ran = runSwap({ plan, script })
    assert.equal(ran.status, 6, 'a wait that gives up ends with 6')
    assert.equal(existsSync(stage), false, 'the stage is gone after the wait gave up')
    assert.equal(existsSync(join(appDir, 'Anbot.app')), false, 'nothing was moved before the wait gave up')
  })
})

describe('the quit before the Host is up', () => {
  test('stages the update at once and never waits for the swap', async (t) => {
    // The early quit branch in main.mjs: installAtQuit is started, not awaited, before the quit.
    const dir = tmp(t)
    const appDir = join(dir, 'Anbot.app')
    mkdirSync(appDir, { recursive: true })
    const { privateKey, base64 } = keys()
    const body = Buffer.from('zip')
    const signature = sign(null, Buffer.from(createHash('sha256').update(body).digest('hex')), privateKey).toString('base64')
    const fetch = async (url) => {
      if (String(url).includes('/releases')) return new Response(JSON.stringify([release('0.0.4', 'arm64')]), { status: 200 })
      if (String(url).endsWith('.sig')) return new Response(signature, { status: 200 })
      return new Response(body, { status: 200 })
    }
    const launched = []
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: 'https://example.test/releases', target: appDir,
      publicKey: publicKeyFromBase64(base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => {}, ask: async () => false,
      spawn: (command, args) => { launched.push([command, ...args]); return { unref() {} } },
    })
    t.after(() => watcher.stop())
    await (await watcher.latest()).downloaded
    // The source orders the call before shell.beginQuit and does not await it.
    const main = readFileSync(new URL('../src/main.mjs', import.meta.url), 'utf8')
    const early = main.match(/if \(stopped \|\| host === undefined\) \{([^}]*)\}/u)[1]
    assert.match(early, /updates\?\.installAtQuit\?\.\(\)/u)
    assert.ok(early.indexOf('installAtQuit') < early.indexOf('shell.beginQuit'), 'staged before the quit begins')
    assert.equal(await watcher.installAtQuit(), true)
    assert.equal(launched.length, 1)
  })
})

describe('an update is swapped in once', () => {
  // A downloaded zip, a watcher that records launches, and an app folder to look beside.
  const setup = async (t, version = '0.0.4') => {
    const dir = tmp(t)
    const appDir = join(dir, 'Applications')
    mkdirSync(appDir, { recursive: true })
    const { privateKey, base64 } = keys()
    const body = Buffer.from('zip')
    const signature = sign(null, Buffer.from(createHash('sha256').update(body).digest('hex')), privateKey).toString('base64')
    let current = version
    const fetch = async (url) => {
      if (String(url).includes('/releases')) return new Response(JSON.stringify([release(current, 'arm64')]), { status: 200 })
      if (String(url).endsWith('.sig')) return new Response(signature, { status: 200 })
      return new Response(body, { status: 200 })
    }
    const launched = []
    const watcher = watchSelfUpdate({
      current: '0.0.3', arch: 'arm64', feed: 'https://example.test/releases', target: join(appDir, 'Anbot.app'),
      publicKey: publicKeyFromBase64(base64), dir: join(dir, 'downloads'), fetch, log: quiet,
      beforeInstall: async () => {}, quit: () => {}, ask: async () => false,
      spawn: (command, args) => { launched.push([command, ...args]); return { unref() {} } },
    })
    t.after(() => watcher.stop())
    await (await watcher.latest()).downloaded
    const stages = () => (existsSync(appDir) ? readdirSync(appDir) : []).filter(name => name.startsWith('.anbot-update-'))
    const bump = (next) => { current = next }
    return { dir, appDir, launched, watcher, stages, bump }
  }

  test('install() followed by installAtQuit() swaps once', async (t) => {
    const { launched, watcher, stages } = await setup(t)
    await watcher.install()
    // install() quits the app; the quit calls installAtQuit() again. One swap, not two.
    assert.equal(await watcher.installAtQuit(), false, 'nothing left to install')
    assert.equal(launched.length, 1)
    assert.equal(stages().length, 1, 'only one stage beside the app')
  })

  test('installAtQuit() twice swaps once', async (t) => {
    const { launched, watcher, stages } = await setup(t)
    assert.equal(await watcher.installAtQuit(), true)
    assert.equal(await watcher.installAtQuit(), false)
    assert.equal(launched.length, 1)
    assert.equal(stages().length, 1)
  })

  test('two installAtQuit() calls that do not wait for each other swap once', async (t) => {
    const { launched, watcher, stages } = await setup(t)
    const [a, b] = await Promise.all([watcher.installAtQuit(), watcher.installAtQuit()])
    assert.deepEqual([a, b].sort(), [false, true], 'exactly one call staged the swap')
    assert.equal(launched.length, 1)
    assert.equal(stages().length, 1)
  })

  test('a newer download replaces the stage the last one made', async (t) => {
    const { launched, watcher, stages, bump } = await setup(t)
    await watcher.installAtQuit()
    assert.equal(launched.length, 1)
    // A newer version arrives (automatic updates toggled off and on so a check may run) and the
    // user answers 「restart」 again: the old stage goes.
    bump('0.0.5')
    watcher.setAutoUpdate(false)
    watcher.setAutoUpdate(true)
    await (await watcher.latest()).downloaded
    assert.equal(await watcher.installAtQuit(), true)
    assert.equal(launched.length, 2)
    assert.equal(stages().length, 1, 'only the newest stage is left beside the app')
  })
})

describe('a swap that fails while the app is closed', { skip: process.platform !== 'darwin' && 'the swap extracts with macOS ditto' }, () => {
  const runSwap = ({ plan, script }) => spawnSync('/bin/bash', [script, plan], { encoding: 'utf8', timeout: 60_000 })

  const deadPid = () => {
    const done = spawnSync(process.execPath, ['-e', ''], { stdio: 'ignore' })
    return done.pid
  }

  // An app folder that is the old build, a zip that unzips to a bundle, and the plan of a swap
  // that runs against them. The journal is beside the download, as the app keeps it.
  const stageSwap = async (t, { appName = 'Anbot.app' } = {}) => {
    const dir = tmp(t)
    const applications = join(dir, 'Applications')
    const target = join(applications, appName)
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'old.txt'), 'the old version')
    const downloads = join(dir, 'downloads')
    const zip = join(downloads, 'Anbot-0.0.4-mac-arm64.zip')
    mkdirSync(join(downloads, 'pkgs', 'Anbot.app', 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(join(downloads, 'pkgs', 'Anbot.app', 'Contents', 'MacOS', 'Anbot'), '#!/bin/sh\n', { mode: 0o755 })
    execFileSync('/usr/bin/ditto', ['-c', '-k', join(downloads, 'pkgs'), zip])
    const journal = join(dir, 'journal')
    const sha256 = createHash('sha256').update(readFileSync(zip)).digest('hex')
    // The app writes the intent before it quits; the script writes the outcome beside it.
    beginUpdate({ dir: journal, version: '0.0.4', via: 'swap' })
    const made = await prepareSwap({ dir: downloads, target, zip, sha256, journal, pid: deadPid() })
    return { dir, target, downloads, zip, journal, ...made, run: (script = made.script) => runSwap({ plan: made.plan, script }) }
  }

  const journalOf = (dir) => readUpdateJournal({ dir })

  test('a zip without the app touches nothing and says why', async (t) => {
    const setup = await stageSwap(t)
    // The zip holds a bundle that is not called Anbot.app: the check before the move finds it.
    const other = join(setup.dir, 'other')
    mkdirSync(join(other, 'Other.app'), { recursive: true })
    execFileSync('/usr/bin/ditto', ['-c', '-k', other, setup.zip])
    const ran = setup.run()
    assert.notEqual(ran.status, 0)
    assert.equal(readFileSync(join(setup.target, 'old.txt'), 'utf8'), 'the old version', 'the old app is untouched')
    assert.deepEqual(journalOf(setup.journal).result, { outcome: 'failed', reason: 'zip' })
  })

  test('a new build that does not open puts the old one back', async (t) => {
    const setup = await stageSwap(t)
    // A bundle that passes the signature check and then refuses to open: the swap must undo
    // itself rather than leave the user with an app that does not start.
    const forced = readFileSync(setup.script, 'utf8')
      .replace('/usr/bin/codesign --verify --deep --strict "$new" 2>"$stage/codesign.txt" || fail 7 signature "$(/bin/cat "$stage/codesign.txt" 2>/dev/null)"', 'true')
      .replace('if ! /usr/bin/open "$target"; then', 'if true; then')
    writeFileSync(setup.script, forced)
    const ran = setup.run()
    assert.equal(ran.status, 9, 'the exit code names the step that failed')
    assert.equal(readFileSync(join(setup.target, 'old.txt'), 'utf8'), 'the old version', 'the old app is back in place')
    assert.deepEqual(journalOf(setup.journal).result?.outcome, 'failed')
    assert.equal(journalOf(setup.journal).result?.reason, 'open')
    assert.equal(existsSync(setup.stage), false, 'nothing is left beside the app')
  })

  test('an old app that cannot be put back keeps the stage that holds it', async (t) => {
    const setup = await stageSwap(t)
    // Both moves fail: the second puts the new bundle in place and the restore cannot bring the
    // old one back. The stage is then the only copy of the old app and must stay.
    const forced = readFileSync(setup.script, 'utf8')
      .replace('/usr/bin/codesign --verify --deep --strict "$new" 2>"$stage/codesign.txt" || fail 7 signature "$(/bin/cat "$stage/codesign.txt" 2>/dev/null)"', 'true')
      .replace('if ! /bin/mv "$new" "$target"; then', 'if ! /bin/false; then')
      .replaceAll('/bin/mv "$old" "$target" 2>/dev/null || fail 10 restore', '/bin/false || fail 10 restore')
    writeFileSync(setup.script, forced)
    const ran = setup.run()
    assert.equal(ran.status, 10)
    assert.equal(existsSync(join(setup.stage, 'previous.app', 'old.txt')), true, 'the old app is kept in the stage')
    assert.deepEqual(journalOf(setup.journal).result, { outcome: 'failed', reason: 'restore', where: basename(setup.stage) })
  })

  // The signature check of a bundle the test makes is not what the next two are about.
  const signatureCheck = '/usr/bin/codesign --verify --deep --strict "$new" 2>"$stage/codesign.txt" || fail 7 signature "$(/bin/cat "$stage/codesign.txt" 2>/dev/null)"'

  test('a swap that took leaves the old app in the stage, and writes nothing once the new app has started', async (t) => {
    const setup = await stageSwap(t)
    // The new app's first start, in place of the open: it copies what the journal holds and then
    // clears the journal, as the app does when it finds its own version.
    const helper = join(setup.dir, 'new-app.sh')
    const snapshot = join(setup.dir, 'snapshot')
    writeFileSync(helper, '#!/bin/bash\n/bin/cp -R "$1" "$2"\n/bin/rm -rf "$1"\n')
    const forced = readFileSync(setup.script, 'utf8')
      .replace(signatureCheck, 'true')
      .replace('if ! /usr/bin/open "$target"; then', `if ! /bin/bash '${helper}' "$journal" '${snapshot}'; then`)
    writeFileSync(setup.script, forced)
    const ran = setup.run()
    assert.equal(ran.status, 0)
    // What the script wrote before it opened anything: the outcome, and the stage's name only.
    assert.deepEqual(journalOf(snapshot).result, { outcome: 'installed', reason: 'ok', where: basename(setup.stage) })
    assert.equal(existsSync(setup.journal), false, 'nothing is written after the new app has started')
    assert.equal(existsSync(join(setup.stage, 'previous.app', 'old.txt')), true, 'the old app is still in the stage for the new app to delete')
    assert.equal(existsSync(join(setup.target, 'Contents', 'MacOS', 'Anbot')), true, 'the new app is in place')
    // What the new app then does at its own start, once its engine is up.
    assert.equal(await clearUpdateStage({ target: setup.target, where: basename(setup.stage) }), true)
    assert.equal(existsSync(setup.stage), false)
  })

  test('the old app that opens after a failed open reads why, not nothing', async (t) => {
    const setup = await stageSwap(t)
    // The old app's first start, in place of the open that brings it back: it reads the reason.
    const helper = join(setup.dir, 'old-app.sh')
    const seen = join(setup.dir, 'seen')
    writeFileSync(helper, `#!/bin/bash\n/bin/cat "$1/reason" > '${seen}'\n`)
    const forced = readFileSync(setup.script, 'utf8')
      .replace(signatureCheck, 'true')
      .replace('if ! /usr/bin/open "$target"; then', 'if true; then')
      .replace('/usr/bin/open "$target" >/dev/null 2>&1 || true', `/bin/bash '${helper}' "$journal"`)
    writeFileSync(setup.script, forced)
    const ran = setup.run()
    assert.equal(ran.status, 9)
    assert.equal(readFileSync(seen, 'utf8').trim(), 'open', 'the reason was written before the old app opened')
    assert.deepEqual(journalOf(setup.journal).result, { outcome: 'failed', reason: 'open' })
    assert.deepEqual(readdirSync(setup.journal).sort(), ['pending.json', 'reason', 'result'], 'the name of a stage that is gone is left behind')
    assert.equal(existsSync(setup.stage), false, 'nothing of the old app is left beside the app')
  })
})

describe('the stage the new app deletes', () => {
  // Only macOS swaps a bundle, so every case but the one that checks the refusal names
  // `platform: 'darwin'`: on another platform clearUpdateStage returns at its first line,
  // and a case that expects `false` would pass without testing what it says it does.
  // An app in a folder of its own, and beside it the stage a swap left: the old bundle.
  const beside = (t, name = '.anbot-update-Ab3_x9') => {
    const dir = tmp(t)
    const applications = join(dir, 'Applications')
    const target = join(applications, 'Anbot.app')
    const stage = join(applications, name)
    mkdirSync(join(target, 'Contents', 'MacOS'), { recursive: true })
    mkdirSync(join(stage, 'previous.app', 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(join(stage, 'previous.app', 'old.txt'), 'the old version')
    return { applications, target, stage, where: name }
  }

  test('goes when the journal names it, and one that is not there is gone already', async (t) => {
    const { target, stage, where } = beside(t)
    assert.equal(await clearUpdateStage({ target, where, platform: 'darwin' }), true)
    assert.equal(existsSync(stage), false)
    assert.equal(await clearUpdateStage({ target, where, platform: 'darwin' }), true)
  })

  test('is left alone when it is not what a swap of this app left', async (t) => {
    const { target, stage, where } = beside(t)
    // Only macOS swaps a bundle.
    assert.equal(await clearUpdateStage({ target, where, platform: 'linux' }), false)
    // A name that is not a stage's: the app itself, a path, a folder somewhere up the tree.
    assert.equal(await clearUpdateStage({ target, where: 'Anbot.app', platform: 'darwin' }), false)
    assert.equal(existsSync(join(target, 'Contents', 'MacOS')), true, 'the app that runs is still there')
    assert.equal(await clearUpdateStage({ target, where: `../Applications/${where}`, platform: 'darwin' }), false)
    assert.equal(await clearUpdateStage({ target, where: `${where}/previous.app`, platform: 'darwin' }), false)
    assert.equal(await clearUpdateStage({ target: undefined, where, platform: 'darwin' }), false)
    assert.equal(existsSync(stage), true)
  })

  test('goes when the swap had no old app to keep in it', async (t) => {
    const { target, stage, where } = beside(t)
    // The swap ran with no app at the target: the stage holds what the zip was unpacked into
    // and nothing else. It goes with the record, or both would stay for ever.
    rmSync(join(stage, 'previous.app'), { recursive: true, force: true })
    mkdirSync(join(stage, 'extract'))
    assert.equal(await clearUpdateStage({ target, where, platform: 'darwin' }), true)
    assert.equal(existsSync(stage), false)
  })

  // The guard compares POSIX separators, and a stage is only ever cleared on macOS: on Windows
  // the path a running app reports uses backslashes, which that guard would not match.
  test('is left alone when it holds the app that runs now', { skip: process.platform === 'win32' && 'the guard compares POSIX separators' }, async (t) => {
    const { target, stage, where } = beside(t)
    const running = join(stage, 'previous.app', 'Contents', 'MacOS', 'Anbot')
    assert.equal(await clearUpdateStage({ target, where, execPath: running, platform: 'darwin' }), false)
    assert.equal(existsSync(join(stage, 'previous.app', 'old.txt')), true)
  })
})
