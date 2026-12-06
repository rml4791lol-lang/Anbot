// The account service the app ships with. The file is not in the repository: a build takes a
// copy from the one place the owner keeps it and puts it beside the asar. A missing file
// means a build with no account service, and the app runs exactly as before.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const MAX_MODELS = 500

const bad = message => Object.assign(new Error(message), { code: 'account/config' })

function modelsOf(value, defaultModel) {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw bad('The account configuration lists its models as an array of ids')
  const models = []
  for (const entry of value) {
    const id = typeof entry === 'string' ? entry.trim() : ''
    if (id === '') throw bad('The account configuration lists its models as an array of ids')
    if (!models.includes(id)) models.push(id)
  }
  const kept = models.slice(0, MAX_MODELS)
  if (!kept.includes(defaultModel)) throw bad('The default model must be one of the listed models')
  return kept
}

export function accountConfigPath({ packaged = false, resourcesPath = '', appDir = '' } = {}) {
  return packaged ? join(resourcesPath, 'account.config.json') : join(appDir, 'account.config.json')
}

export function parseAccountConfig(text) {
  let body
  try { body = JSON.parse(text) } catch { throw bad('The account configuration is not JSON') }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw bad('The account configuration is not an object')
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : ''
  if (name === '') throw bad('The account configuration needs a name')
  const defaultModel = typeof body.defaultModel === 'string' ? body.defaultModel.trim() : ''
  if (defaultModel === '') throw bad('The account configuration needs a default model')
  const models = modelsOf(body.models, defaultModel)
  const textUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : ''
  let url
  try { url = new URL(textUrl) } catch { throw bad('The account service address must be an https:// address') }
  const loopback = url.protocol === 'http:' && LOOPBACK.has(url.hostname.toLowerCase())
  if (url.protocol !== 'https:' && !loopback) throw bad('The account service address must be an https:// address, except for a local test server')
  return { name, baseUrl: url.origin + url.pathname.replace(/\/+$/, ''), defaultModel, ...(models === undefined ? {} : { models }) }
}

export function readAccountConfig(options = {}) {
  let text
  try { text = readFileSync(accountConfigPath(options), 'utf8') } catch (error) {
    if (error?.code === 'ENOENT') return undefined
    throw error
  }
  return parseAccountConfig(text)
}

// The one value the Host sees: the normalized object as JSON. Nothing else about the
// account service travels in the environment.
export const accountEnvValue = config => (config === undefined ? undefined : JSON.stringify(config))

// The environment a Host starts with. The account service is in it only when the build
// carries one: a variable inherited from whoever launched the app is dropped, so a build
// without the service cannot be given one from outside.
export function hostEnv(base, account) {
  const env = { ...base }
  if (account === undefined) delete env.ANBOT_ACCOUNT
  else env.ANBOT_ACCOUNT = account
  return env
}
