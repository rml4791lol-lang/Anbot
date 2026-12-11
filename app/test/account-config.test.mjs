import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { Arch } from 'electron-builder'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { beforePack, stageAccountConfig } from '../scripts/before-pack.mjs'
import { accountConfigPath, accountEnvValue, hostEnv, parseAccountConfig, readAccountConfig } from '../src/account-config.mjs'

const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-account-'))
  try { return dir } finally { /* the caller removes it */ }
}
const GOOD = '{"name":"Anbot","baseUrl":"https://account.example/","defaultModel":"m1"}'

test('the path is the resources beside the asar when packaged and the app folder in a checkout', () => {
  assert.equal(accountConfigPath({ packaged: true, resourcesPath: '/app/resources', appDir: '/repo/app' }), join('/app/resources', 'account.config.json'))
  assert.equal(accountConfigPath({ packaged: false, resourcesPath: '/app/resources', appDir: '/repo/app' }), join('/repo/app', 'account.config.json'))
})

test('a good config is normalized; a missing one is nothing; a bad one is refused', () => {
  assert.deepEqual(parseAccountConfig('{"name":" Anbot ","baseUrl":"https://account.example/","defaultModel":"m1"}'), { name: 'Anbot', baseUrl: 'https://account.example', defaultModel: 'm1' })
  assert.equal(parseAccountConfig('{"name":"Anbot","baseUrl":"http://127.0.0.1:8871","defaultModel":"m1"}').baseUrl, 'http://127.0.0.1:8871')
  assert.throws(() => parseAccountConfig('{bad'), /not JSON/)
  assert.throws(() => parseAccountConfig('[]'), /not an object/)
  assert.throws(() => parseAccountConfig('{"baseUrl":"https://account.example","defaultModel":"m1"}'), /name/)
  assert.throws(() => parseAccountConfig('{"name":"Anbot","baseUrl":"https://account.example"}'), /default model/)
  assert.throws(() => parseAccountConfig('{"name":"Anbot","baseUrl":"http://account.example","defaultModel":"m1"}'), /https/)
  assert.throws(() => parseAccountConfig('{"name":"Anbot","baseUrl":"account.example","defaultModel":"m1"}'), /https/)
  const dir = temp()
  try {
    assert.equal(readAccountConfig({ packaged: false, appDir: dir }), undefined)
    writeFileSync(join(dir, 'account.config.json'), GOOD)
    assert.deepEqual(readAccountConfig({ packaged: false, appDir: dir }), { name: 'Anbot', baseUrl: 'https://account.example', defaultModel: 'm1' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the models a configuration lists are parsed, de-duplicated and checked against the default', () => {
  const base = { name: 'Anbot', baseUrl: 'https://account.example', defaultModel: 'm1' }
  const of = value => parseAccountConfig(JSON.stringify({ ...base, ...value }))
  assert.deepEqual(of({ models: [' m1 ', 'm2', 'm1'] }), { ...base, models: ['m1', 'm2'] })
  assert.equal('models' in of({}), false)
  // The default comes first, and is kept wherever it stands in the list.
  const many = Array.from({ length: 501 }, (_, index) => `m${index}`)
  const late = of({ defaultModel: 'm500', models: many })
  assert.deepEqual([late.models[0], late.models.length, late.models.includes('m0')], ['m500', 500, true])
  assert.throws(() => of({ models: [] }), /lists no models/)
  assert.throws(() => of({ models: 'm1' }), /lists its models as an array of ids/)
  assert.throws(() => of({ models: ['m1', ''] }), /lists its models as an array of ids/)
  assert.throws(() => of({ models: ['m1', 7] }), /lists its models as an array of ids/)
  assert.throws(() => of({ models: ['m2'] }), /The default model must be one of the listed models/)
  // A model id is one word of at most 200 characters, and so is the default model.
  assert.deepEqual(of({ models: ['m'.repeat(200), 'm1'] }), { ...base, models: ['m1', 'm'.repeat(200)] })
  for (const id of ['m 1', 'm\t1', 'm\n1', 'm\u00001', 'm\u200b1', 'm'.repeat(201)]) {
    assert.throws(() => of({ models: ['m1', id] }), /lists its models as an array of ids/, JSON.stringify(id))
    assert.throws(() => of({ defaultModel: id, models: [id] }), /single model id/, JSON.stringify(id))
  }
})

test('the only value the Host sees is ANBOT_ACCOUNT, the normalized JSON', () => {
  const config = { name: 'Anbot', baseUrl: 'https://account.example', defaultModel: 'm1' }
  assert.equal(accountEnvValue(config), JSON.stringify(config))
  assert.equal(accountEnvValue(undefined), undefined)
  const main = readFileSync(new URL('../src/main.mjs', import.meta.url), 'utf8')
  // The variable is set in one place, for the Host's environment only.
  assert.equal(main.match(/ANBOT_ACCOUNT/g), null)
  assert.match(main, /const account = accountEnvFromApp\(\)/)
  assert.match(main, /env: hostEnv\(\{/)
})

test('a Host gets the account service only when the build carries one; an inherited variable is dropped', () => {
  const inherited = { PATH: '/bin', ANBOT_ACCOUNT: '{"name":"Anbot","baseUrl":"https://account.example","defaultModel":"m1"}' }
  const bare = hostEnv(inherited, undefined)
  assert.deepEqual(bare, { PATH: '/bin' })
  assert.equal(Object.hasOwn(bare, 'ANBOT_ACCOUNT'), false)
  const value = '{"name":"Anbot","baseUrl":"https://account.example","defaultModel":"m2"}'
  assert.deepEqual(hostEnv(inherited, value), { PATH: '/bin', ANBOT_ACCOUNT: value })
  // The environment it was read from is not changed.
  assert.equal(inherited.ANBOT_ACCOUNT.includes('m1'), true)
})

test('beforePack stages the config; without it nothing is staged and a stale copy is removed', () => {
  const dir = temp()
  try {
    assert.equal(stageAccountConfig({ appDir: dir }), undefined)
    assert.equal(existsSync(join(dir, 'build', 'account.config.json')), false)
    writeFileSync(join(dir, 'account.config.json'), GOOD)
    assert.equal(stageAccountConfig({ appDir: dir }), join(dir, 'build', 'account.config.json'))
    assert.equal(readFileSync(join(dir, 'build', 'account.config.json'), 'utf8').includes('account.example'), true)
    rmSync(join(dir, 'account.config.json'))
    assert.equal(stageAccountConfig({ appDir: dir }), undefined)
    assert.equal(existsSync(join(dir, 'build', 'account.config.json')), false)
    writeFileSync(join(dir, 'account.config.json'), '{"name":"Anbot","baseUrl":"http://account.example","defaultModel":"m1"}')
    assert.throws(() => stageAccountConfig({ appDir: dir }), /https/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('beforePack runs the staging and the packaged resources list it', async () => {
  const dir = temp()
  try {
    writeFileSync(join(dir, 'account.config.json'), GOOD)
    const asked = []
    await beforePack(
      { arch: Arch[process.arch], electronPlatformName: process.platform, packager: { projectDir: dir, appDir: dir, appInfo: { version: '0.0.0' } } },
      async request => { asked.push(request) },
      async options => { asked.push(options) },
      ({ appDir }) => { asked.push(stageAccountConfig({ appDir })) },
      async () => { asked.push('seed') },
    )
    // The plugin package, the staged configuration, the plugin seed, then the Office payload.
    assert.deepEqual(asked.map(entry => (entry === 'seed' ? 'seed' : typeof entry === 'string' ? 'staged' : 'asked')), ['asked', 'staged', 'seed', 'asked'])
    assert.equal(existsSync(join(dir, 'build', 'account.config.json')), true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
  const yml = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8')
  assert.match(yml, /from: build\/account\.config\.json\r?\n\s+to: account\.config\.json/u)
})

test('the configuration may sign in with a password, and with nothing but a code or a password', () => {
  const base = { name: 'Anbot', baseUrl: 'https://account.example', defaultModel: 'm1' }
  assert.equal(parseAccountConfig(JSON.stringify({ ...base, signIn: 'password' })).signIn, 'password')
  assert.equal(parseAccountConfig(JSON.stringify(base)).signIn, undefined)
  assert.throws(() => parseAccountConfig(JSON.stringify({ ...base, signIn: 'magic' })), /code or a password/)
})
