import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FileMatcher, getNodeModuleFileMatcher } from 'app-builder-lib/out/fileMatcher.js'
import { parse } from 'yaml'

test('packaged auto-updates use the Anbot GitHub release feed', () => {
  const config = parse(readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8'))
  assert.deepEqual(config.publish, { provider: 'github', owner: 'rml4791lol-lang', repo: 'Anbot' })
})

// npm installs the peers that the DSH packages ask for, but electron-builder packs only the
// dependencies it finds through `dependencies` and `optionalDependencies`. A package that npm
// installed only as a peer would be left out of the installer, and the Host would not boot.
test('every package that the app runs on is a dependency, not only a peer', () => {
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
  const peerOnly = Object.entries(lock.packages)
    .filter(([path, entry]) => path !== '' && entry.peer && !entry.dev && !entry.devOptional)
    .map(([path, entry]) => `${path.replace(/^.*node_modules\//u, '')}@${entry.version}`)
  assert.deepEqual(peerOnly, [], `add these to "dependencies" in app/package.json: ${peerOnly.join(' ')}`)
})

// npm ci installs what the lockfile records for the file dependency, not what ds-bot/package.json
// asks for. A merge that keeps a stale record leaves the plugin's imports out of the package, and
// electron-builder only warns "cannot find path for dependency"; the Host then fails at load.
test('the lockfile records the ds-bot plugin with its current dependencies', () => {
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
  const plugin = JSON.parse(readFileSync(new URL('../../ds-bot/package.json', import.meta.url), 'utf8'))
  const entry = lock.packages['node_modules/ds-bot']
  assert.equal(entry?.version, plugin.version, 'run npm install in app/ after changing ds-bot/package.json')
  assert.deepEqual(entry.dependencies, plugin.dependencies, 'run npm install in app/ after changing ds-bot/package.json')
  const missing = Object.keys(plugin.dependencies).filter(name => lock.packages[`node_modules/${name}`] === undefined)
  assert.deepEqual(missing, [], `the lockfile installs none of: ${missing.join(' ')}`)
})

// extract-zip extracts through yauzl, and yauzl 2.10 stalls on a large wheel under Node 24 and 26:
// the process exits 0 partway through the archive and the build never finishes. The override also
// lifts the copy out of devDependencies, so the resolver gives extract-zip yauzl 3.
test('extract-zip unpacks wheels through yauzl 3', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
  assert.match(lock.packages['node_modules/yauzl']?.version ?? '', /^3\./u, 'the lockfile installs yauzl 3')
  assert.equal(lock.packages['node_modules/extract-zip/node_modules/yauzl'], undefined, 'extract-zip has its own yauzl 2 copy')
  const fromExtractZip = createRequire(new URL('../node_modules/extract-zip/index.js', import.meta.url)).resolve('yauzl')
  assert.equal(fromExtractZip, fileURLToPath(new URL('../node_modules/yauzl/index.js', import.meta.url)), 'extract-zip resolves the shared yauzl')
  assert.equal(manifest.overrides.yauzl, '3.4.0')
})

// The Bot team ships beside the asar as a complete tree, so a fixed plugin needs no whole-app
// update: the app loads it from its own data directory, and falls back to this copy.
test('the Bot team ships as a plain seed beside the asar, not inside it', () => {
  const config = parse(readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8'))
  assert.ok(config.files.includes('!node_modules/ds-bot{,/**/*}'), 'the team is left out of the asar')
  assert.equal(config.asarUnpack.some(entry => entry.startsWith('node_modules/ds-bot')), false, 'and is not unpacked from it')
  // The source is node_modules itself: electron-builder drops a node_modules at the root of what
  // it copies (app-builder-lib/out/util/filter.js), and nothing else of the seed is needed at run
  // time.
  const seed = config.extraResources.find(set => set.to === 'ds-bot-seed/node_modules')
  assert.equal(seed?.from, 'build/plugin-seed/node_modules', 'the seed is the built tree')
})

test('sharp native modules and versioned libvips libraries are unpacked together', () => {
  const config = parse(readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8'))
  const root = resolve('app-fixture')
  const filter = new FileMatcher(root, root, value => value, config.asarUnpack).createFilter()
  const stat = { isDirectory: () => false }
  for (const file of [
    '@img/sharp-linux-x64/lib/sharp-linux-x64-0.35.5.node',
    '@img/sharp-libvips-linux-x64/lib/libvips-cpp.so.8.18.7',
    '@img/sharp-linux-arm64/lib/sharp-linux-arm64.node',
    '@img/sharp-libvips-linux-arm64/lib/libvips-cpp.so.8.18.7',
    '@img/sharp-libvips-linuxmusl-x64/lib/libvips-cpp.so.8.18.7',
    '@img/sharp-libvips-darwin-arm64/lib/libvips-cpp.8.18.7.dylib',
    '@img/sharp-win32-x64/lib/libvips-42.dll',
    'pnpm/bin/pnpm.cjs',

  ]) assert.equal(filter(join(root, 'node_modules', file), stat), true, file)
  assert.equal(filter(join(root, 'node_modules/yaml/dist/index.js'), stat), false)
})

// The kit resolves its engine package and starts the program in it. Electron cannot start a
// program by a path inside the asar, so every file preview failed (#679).
test('the LibreOffice engine ships as plain files beside the asar, the kit inside it', () => {
  const config = parse(readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8'))
  const root = resolve('app-fixture')
  const stat = { isDirectory: () => false }
  const modules = getNodeModuleFileMatcher(root, root, value => value, {}, { config, debugLogger: { isEnabled: false } }).createFilter()
  const packed = file => modules(join(root, 'node_modules', file), { ...stat, moduleFullFilePath: join('node_modules', file) })
  for (const engine of ['win32-x64', 'win32-arm64', 'darwin-arm64', 'darwin-x64', 'wasm']) {
    assert.equal(packed(`@deepseek-ai/libreoffice-kit-${engine}/package.json`), false, engine)
  }
  assert.equal(packed('@deepseek-ai/libreoffice-kit/lib/index.js'), true)
  assert.equal(packed('yaml/dist/index.js'), true)

  // Each platform copies the engine the kit resolves there, never every engine package.
  const beside = platform => {
    const set = config[platform].extraResources.find(entry => entry.to === 'node_modules/@deepseek-ai')
    assert.ok(set !== undefined, `${platform} copies no engine beside the asar`)
    return { set, filter: new FileMatcher(join(root, set.from), set.to, value => value, set.filter).createFilter() }
  }
  const engine = (platform, name, file) => beside(platform).filter(join(root, 'node_modules/@deepseek-ai', `libreoffice-kit-${name}`, file), stat)
  // A macOS and a Windows host run their native engine; Linux has no native package, so the kit
  // resolves the shared WASM engine there.
  assert.equal(engine('mac', 'darwin-arm64', 'bin/soffice'), true)
  assert.equal(engine('win', 'win32-x64', 'bin/libreoffice-kit.exe'), true)
  assert.equal(engine('linux', 'wasm', 'assets/dsoffice.wasm'), true)
  for (const platform of ['mac', 'win', 'linux'])
    assert.equal(beside(platform).filter(join(root, 'node_modules/@deepseek-ai', 'libreoffice-kit/lib/index.js'), stat), false, platform)
  // The WASM fallback is what a native host never loads; shipping it spent 42.5 MiB of the
  // macOS zip on nothing (#171).
  assert.equal(engine('mac', 'wasm', 'assets/dsoffice.wasm'), false)
  assert.equal(engine('win', 'wasm', 'assets/dsoffice.wasm'), false)
  assert.equal(engine('mac', 'win32-x64', 'bin/libreoffice-kit.exe'), false)
})

// The Cua Driver SDK passes its DLL's path, derived from its own module, to Windows' loader,
// which cannot open a file inside the asar (#1025).
test('on Windows the Cua Driver SDK and its runtime ship as plain files beside the asar', () => {
  const config = parse(readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8'))
  const root = resolve('app-fixture')
  const stat = { isDirectory: () => false }
  const modules = getNodeModuleFileMatcher(root, root, value => value, config.win, { config, debugLogger: { isEnabled: false } }).createFilter()
  const packed = file => modules(join(root, 'node_modules', file), { ...stat, moduleFullFilePath: join('node_modules', file) })
  for (const file of ['@trycua/cua-driver/dist/native/node-runtime.js', '@trycua/cua-driver-win32-x64-msvc/cua_driver_sdk.dll', '@ubjs/node/index.js', '@ubjs/core/package.json']) {
    assert.equal(packed(file), false, file)
  }
  assert.equal(packed('@deepseek-ai/dsh-experimental-computer-use-cua-driver-native/lib/index.js'), true)
  for (const scope of ['@trycua', '@ubjs']) {
    const beside = config.win.extraResources.find(set => set.to === `node_modules/${scope}`)
    assert.equal(beside?.from, `node_modules/${scope}`, scope)
  }
})

test('Linux leaves the Host and its dependencies readable by plain Node', () => {
  const config = parse(readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8'))
  assert.equal(config.linux.asar, false)
  assert.notEqual(config.mac.asar, false)
  assert.notEqual(config.win.asar, false)
})

// A release is tagged with the version of the anbot plugin, and the installed apps compare their own
// version with the one in the release's latest.yml.
test('the app has the version of anbot', () => {
  const version = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')).version
  assert.equal(version('../package.json'), version('../../ds-bot/package.json'))
})

// Tool processes (bash, scripts a Bot runs) connect to devices on the local network;
// macOS blocks them outright when Info.plist has no NSLocalNetworkUsageDescription.
test('the mac package asks macOS for local network access', () => {
  const config = parse(readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8'))
  assert.equal(typeof config.mac?.extendInfo?.NSLocalNetworkUsageDescription, 'string')
  assert.notEqual(config.mac.extendInfo.NSLocalNetworkUsageDescription.trim(), '')
})
