// The account: signing in with an email and a code, setting up the model route the app was
// packaged with on the user's behalf, and reading its real quota. Nothing here runs unless
// the app passed ANBOT_ACCOUNT, and an account is never required to use Anbot: without a
// sign-in every other feature keeps working. The service behind the account is never named
// to the user; what they see is the account's own name.
import { checkKey } from './providers.js'

// The model route the account sets up, and the name of the credential Anbot makes on the
// service for its own use.
export const ACCOUNT_PROVIDER = 'anbot-account'
const TOKEN_NAME = 'Anbot'
// What is kept in DSH's credential store, never in the team's state: the session, the
// email, and a record of the credential Anbot made (so signing out can remove it).
const REF = 'ANBOT_ACCOUNT'
export const ACCOUNT_REFS = Object.freeze({
  access: `${REF}_ACCESS`,
  refresh: `${REF}_REFRESH`,
  email: `${REF}_EMAIL`,
  token: `${REF}_TOKEN`,
})
const REQUEST_TIMEOUT_MS = 15_000
const ACCOUNT_CACHE_MS = 30_000
const MAX_MODELS = 500
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })
// `kind` says what a refusal tells about the sign-in: only the service itself can end one
// (`expired`). One that cannot be reached, or that answers something else, leaves it standing.
const refused = (message, kind) => Object.assign(new Error(message), { code: 'bot/account', ...(kind === undefined ? {} : { kind }) })
const EXPIRED = 'expired'
const UNREACHABLE = 'unreachable'

function serviceOrigin(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  let url
  try { url = new URL(text) } catch { throw invalid('The account service address must be an https:// address') }
  if (url.protocol === 'https:') return url.origin + url.pathname.replace(/\/+$/, '')
  if (url.protocol === 'http:' && LOOPBACK.has(url.hostname.toLowerCase())) return url.origin + url.pathname.replace(/\/+$/, '')
  throw invalid('The account service address must be an https:// address, except for a local test server')
}

const accountModels = (value, defaultModel) => {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw invalid('The account configuration lists its models as an array of ids')
  const models = []
  for (const entry of value) {
    const id = typeof entry === 'string' ? entry.trim() : ''
    if (id === '') throw invalid('The account configuration lists its models as an array of ids')
    if (!models.includes(id)) models.push(id)
  }
  const kept = models.slice(0, MAX_MODELS)
  if (!kept.includes(defaultModel)) throw invalid('The default model must be one of the listed models')
  return kept
}

// The packaged config as it travels: { name, baseUrl, defaultModel, models? }. A missing
// value means no account service; a present but malformed one is refused rather than half
// used. `models` is the route's model list when the package brings it.
export function accountConfig(value) {
  if (value === undefined || value === null || value === '') return undefined
  let body
  try { body = typeof value === 'string' ? JSON.parse(value) : value } catch { throw invalid('The account configuration is not JSON') }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw invalid('The account configuration is not an object')
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : ''
  if (name === '') throw invalid('The account configuration needs a name')
  const defaultModel = typeof body.defaultModel === 'string' ? body.defaultModel.trim() : ''
  if (defaultModel === '') throw invalid('The account configuration needs a default model')
  const models = accountModels(body.models, defaultModel)
  return { name, baseUrl: serviceOrigin(body.baseUrl), defaultModel, ...(models === undefined ? {} : { models }) }
}

export const accountConfigFromEnv = (env = process.env) => accountConfig(env.ANBOT_ACCOUNT)

// What a build without an account service answers, so the interface has one shape to read.
export const ACCOUNT_UNSET = Object.freeze({
  configured: false, name: null, signedIn: false, email: null, quota: null, model: null, modelCount: null, keyConfigured: false, ready: false, step: null,
})

const tokenFrom = (body) => {
  const data = body?.data !== undefined && body.data !== null ? body.data : body
  const value = typeof data === 'string' ? data : data?.access_token ?? data?.token ?? data?.accessToken
  return typeof value === 'string' && value !== '' ? value : undefined
}
const whole = value => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export function install(rt) {
  let config
  try {
    config = accountConfigFromEnv()
  } catch (error) {
    rt.warn?.('anbot: the account configuration was refused: %s', error?.message ?? error)
    return
  }
  if (config === undefined) return
  // The model the packaged configuration names for the Bots to start on.
  const builtinRef = `${ACCOUNT_PROVIDER}/${config.defaultModel}`

  const session = {
    access: undefined,
    refresh: undefined,
    email: undefined,
    key: undefined,
    ownedToken: undefined,
    modelReason: undefined,
  }
  // The account as the service last described it, the route as DSH last listed it, and how
  // the service shows a quota.
  let account
  let accountAt = 0
  let keyed = false
  let declared = []
  let quotaDisplay = { unit: 'tokens', perUnit: null }
  let loaded = false
  let signingIn = false
  let stepName = null
  // When the service was last found unreachable; 0 while it answers.
  let outageAt = 0
  // The service refused the stored sign-in, and this window cannot write to end it: the
  // sign-in is gone as far as this window shows, and stays stored for the window that can.
  let lapsed = false

  const credentials = () => rt.ctx.get?.('credentials')
  const readStored = async (ref) => {
    try {
      const read = await credentials()?.resolve?.(ref)
      return typeof read?.value === 'string' && read.value !== '' ? read.value : undefined
    } catch { return undefined }
  }
  const writeStored = async (ref, value) => {
    const service = credentials()
    if (service?.set === undefined) throw refused('This DeepSeek Harness cannot keep a sign-in')
    await service.set(ref, value)
  }
  const forgetStored = async (refs) => {
    const service = credentials()
    if (service?.unset === undefined) return
    await Promise.all(refs.map(ref => service.unset(ref).catch(() => {})))
  }

  async function loadSession() {
    if (loaded) return
    loaded = true
    session.access = await readStored(ACCOUNT_REFS.access)
    session.refresh = await readStored(ACCOUNT_REFS.refresh)
    session.email = await readStored(ACCOUNT_REFS.email)
    const record = await readStored(ACCOUNT_REFS.token)
    if (record !== undefined) {
      try {
        const parsed = JSON.parse(record)
        if (parsed !== null && typeof parsed.id === 'number' && typeof parsed.created === 'boolean') session.ownedToken = parsed
      } catch { /* an unreadable record is no record */ }
    }
  }

  // `keepToken`: the route keeps the credential Anbot made (a sign-in that expired), so the
  // record of it stays too: the next sign-out finds it again and removes the credential.
  async function dropSession({ keepToken = false } = {}) {
    session.access = undefined
    session.refresh = undefined
    session.email = undefined
    session.key = undefined
    if (!keepToken) session.ownedToken = undefined
    account = undefined
    outageAt = 0
    lapsed = false
    await forgetStored(Object.values(ACCOUNT_REFS).filter(ref => !(keepToken && ref === ACCOUNT_REFS.token)))
  }

  const urlFor = path => `${config.baseUrl}${path}`
  async function request(path, { method = 'GET', body, bearer } = {}) {
    let response
    try {
      response = await fetch(urlFor(path), {
        method,
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      throw refused('The account service could not be reached', UNREACHABLE)
    }
    const text = await response.text().catch(() => '')
    let value
    try { value = text === '' ? undefined : JSON.parse(text) } catch { value = undefined }
    return { status: response.status, body: value }
  }

  // One step of the sign-in, as the interface shows it while it runs.
  const step = name => { stepName = name }

  async function refreshSession() {
    if (session.refresh === undefined) throw refused('The sign-in expired', EXPIRED)
    const answer = await request('/api/account/session/refresh', { method: 'POST', body: { refresh_token: session.refresh } })
    // Only the service's own refusal ends a sign-in. Any other answer, from the service or
    // from something in between, is a renewal that did not happen.
    if (answer.status === 401 || answer.status === 403) throw refused('The sign-in expired', EXPIRED)
    if (answer.status !== 200) throw refused('The account service did not renew the sign-in')
    const access = tokenFrom(answer.body)
    if (access === undefined) throw refused('The account service did not renew the sign-in')
    session.access = access
    await writeStored(ACCOUNT_REFS.access, access)
  }

  async function authed(path, options = {}) {
    if (session.access === undefined && session.refresh !== undefined) await refreshSession()
    let answer = await request(path, { ...options, bearer: session.access })
    if (answer.status === 401 && session.refresh !== undefined) {
      await refreshSession()
      answer = await request(path, { ...options, bearer: session.access })
    }
    if (answer.status === 401) throw refused('The sign-in expired', EXPIRED)
    return answer
  }

  async function self() {
    const answer = await authed('/api/user/self')
    if (answer.status !== 200) throw refused('The account service did not return the account')
    const data = answer.body?.data !== undefined ? answer.body.data : answer.body
    if (data === null || typeof data !== 'object') throw refused('The account service did not return the account')
    if (typeof data.email === 'string' && data.email !== '') session.email = data.email
    return data
  }

  // How the service itself shows a quota: as money when it is set to, else as plain units.
  // Nothing is estimated here; a setting that cannot be read leaves the plain units.
  async function readQuotaDisplay() {
    const answer = await request('/api/status')
    const data = answer.status === 200 ? answer.body?.data : undefined
    if (data === null || typeof data !== 'object') return
    quotaDisplay = data.display_in_currency === true
      ? { unit: 'USD', perUnit: whole(data.quota_per_unit) }
      : { unit: 'tokens', perUnit: null }
  }
  const quotaOf = (data) => ({
    remaining: whole(data.quota),
    used: whole(data.used_quota),
    unit: quotaDisplay.unit,
    perUnit: quotaDisplay.perUnit,
  })

  // The credential Anbot uses on the service. One is made for it the first time and found
  // again by its name; it neither expires nor has a quota of its own, so it never stops the
  // Bots in the middle of work.
  async function tokenKey() {
    if (session.key !== undefined) return session.key
    const listed = await authed('/api/token/')
    if (listed.status !== 200) throw refused('The account service did not answer')
    const list = Array.isArray(listed.body?.data) ? listed.body.data : Array.isArray(listed.body) ? listed.body : []
    let record = list.find(token => token?.name === TOKEN_NAME)
    let created = false
    if (record === undefined) {
      const made = await authed('/api/token/', { method: 'POST', body: { name: TOKEN_NAME, expired_time: -1, unlimited_quota: true } })
      if (made.status !== 200) throw refused('The account service did not set the account up')
      record = made.body?.data !== undefined ? made.body.data : made.body
      created = true
    }
    const id = record?.id
    if (typeof id !== 'number') throw refused('The account service did not set the account up')
    // An older service answers the making with the credential itself; a list never carries it.
    const direct = created && typeof record.key === 'string' && record.key.startsWith('sk-') ? record.key : undefined
    if (direct !== undefined) {
      session.key = direct
    } else {
      const answer = await authed(`/api/token/${String(id)}/key`, { method: 'POST', body: {} })
      const data = answer.body?.data
      const value = typeof data === 'string' ? data : data?.key ?? answer.body?.key
      if (answer.status !== 200 || typeof value !== 'string' || value === '') throw refused('The account service did not set the account up')
      session.key = value
    }
    // A credential Anbot made on an earlier sign-in is still its own to remove on a sign-out,
    // when its record outlived the sign-in it was made in.
    const madeHere = created || (session.ownedToken?.created === true && session.ownedToken.id === id)
    session.ownedToken = { id, created: madeHere }
    await writeStored(ACCOUNT_REFS.token, JSON.stringify(session.ownedToken))
    return session.key
  }

  async function modelIds(key) {
    const answer = await request('/v1/models', { bearer: key })
    if (answer.status === 401 || answer.status === 403) throw refused('This account cannot use the models')
    if (answer.status !== 200) throw refused('The model list could not be read')
    const list = answer.body?.data
    if (!Array.isArray(list)) throw refused('The model list could not be read')
    return list.map(model => (typeof model === 'string' ? model : model?.id)).filter(id => typeof id === 'string' && id !== '')
  }

  // The route the packaged configuration describes, there from the first start. It has
  // no credential: DSH lists its models as needing one until the user sets a key or
  // signs in. A stored promise keeps two calls from adding it twice.
  let builtinRoute
  function ensureBuiltinRoute() {
    if (config.models === undefined) return Promise.resolve()
    builtinRoute ??= (async () => {
      const view = await rt.providersView()
      if (view?.providers?.some(provider => provider.id === ACCOUNT_PROVIDER)) return
      await rt.addProvider({
        custom: true,
        provider: ACCOUNT_PROVIDER,
        name: config.name,
        baseURL: `${config.baseUrl}/v1`,
        api: 'openai-completions',
        models: config.models.map(id => ({ id })),
        askKey: true,
      })
      // The address is recorded as it is for a route a sign-in makes, so that the sign-in only
      // brings the key. Where the record cannot be written, the sign-in makes the route anew,
      // as it does for any route whose address is not recorded.
      session.route = config.baseUrl
      await writeStored(ACCOUNT_REFS.route, session.route).catch(() => {})
    })()
    return builtinRoute
  }

  // The route in DSH: made the first time with the models the service lists, the default
  // first; later sign-ins only bring its key back.
  async function ensureRoute(key, ids) {
    const view = await rt.providersView()
    if (view?.providers?.some(provider => provider.id === ACCOUNT_PROVIDER)) {
      await rt.setProviderKey(ACCOUNT_PROVIDER, key)
      return
    }
    // The route is born with one model: the default, or the first the service lists when
    // the default is not among them.
    const list = Array.isArray(ids) ? ids : []
    const first = list.length > 0 && !list.includes(config.defaultModel) ? list[0] : config.defaultModel
    await rt.addProvider({
      custom: true,
      provider: ACCOUNT_PROVIDER,
      name: config.name,
      baseURL: `${config.baseUrl}/v1`,
      api: 'openai-completions',
      models: [{ id: first }],
      key,
    })
  }

  // The user does not pick a model: the first Main Bot opens on the account's default model
  // unless it already runs on one, and the team default follows.
  async function applyDefaultModel(ids) {
    const ref = `${ACCOUNT_PROVIDER}/${config.defaultModel}`
    if (ids === undefined) {
      session.modelReason = 'The model list could not be read'
      return
    }
    if (!ids.includes(config.defaultModel)) {
      session.modelReason = 'The default model is not on this account'
      return
    }
    session.modelReason = undefined
    rt.state.prefs ??= {}
    if (rt.state.prefs.defaultBotModel !== ref) {
      rt.state.prefs.defaultBotModel = ref
      await rt.save?.()
    }
    const mainId = rt.state.mainBotIds?.[0]
    const bot = mainId === undefined ? undefined : rt.botOf?.(mainId) ?? rt.state.bots?.[mainId]
    if (bot !== undefined && !bot.model) await rt.updateBot?.(mainId, { model: ref })
  }

  // What signing in does for the user, one step at a time: the route gets its credential
  // and the models, then the account's quota is read. Each step is reported while it runs.
  async function prepare() {
    session.modelReason = undefined
    step('models')
    const key = checkKey(await tokenKey())
    let ids
    try { ids = await modelIds(key) } catch { ids = undefined }
    await ensureRoute(key, ids)
    if (ids !== undefined && ids.length > 0) {
      // Every model the service lists, the default first when it is among them.
      const listed = ids.includes(config.defaultModel)
      await rt.saveProviderModels({ provider: ACCOUNT_PROVIDER, models: [...(listed ? [config.defaultModel] : []), ...ids.filter(id => id !== config.defaultModel)].slice(0, 500) })
    }
    await applyDefaultModel(ids)
    step('quota')
    account = await self()
    outageAt = 0
    await readQuotaDisplay().catch(() => {})
    accountAt = Date.now()
    step(null)
  }

  async function sendCode({ email } = {}) {
    const mail = typeof email === 'string' ? email.trim().toLowerCase() : ''
    if (!EMAIL.test(mail)) throw invalid('Enter an email address')
    const answer = await request('/api/account/session/code', { method: 'POST', body: { email: mail } })
    if (answer.status === 429) throw refused('Too many codes were sent. Wait a minute, then ask for another')
    if (answer.status !== 204 && answer.status !== 200) throw refused('The code could not be sent')
    return { sent: true }
  }

  async function signIn({ email, code } = {}) {
    const mail = typeof email === 'string' ? email.trim().toLowerCase() : ''
    const secret = typeof code === 'string' ? code.trim() : ''
    if (!EMAIL.test(mail)) throw invalid('Enter an email address')
    if (secret === '') throw invalid('Enter the code')
    // The record of the credential Anbot made may be all that is stored: it is read before the
    // sign-in sets the session, so a later sign-out still removes that credential.
    await loadSession()
    signingIn = true
    step('code')
    try {
      // A first-time email makes its account here; there is no separate sign-up.
      const answer = await request('/api/account/session', { method: 'POST', body: { email: mail, code: secret } })
      if (answer.status === 401 || answer.status === 400) throw refused('The code is wrong')
      if (answer.status !== 200) throw refused('The account service refused the sign-in')
      const data = answer.body?.data
      const access = tokenFrom(answer.body)
      if (access === undefined) throw refused('The account service did not start the sign-in')
      session.access = access
      lapsed = false
      session.refresh = typeof data?.refresh_token === 'string' && data.refresh_token !== '' ? data.refresh_token : undefined
      session.email = typeof data?.user?.email === 'string' && data.user.email !== '' ? data.user.email : mail
      await writeStored(ACCOUNT_REFS.access, access)
      if (session.refresh !== undefined) await writeStored(ACCOUNT_REFS.refresh, session.refresh)
      else await forgetStored([ACCOUNT_REFS.refresh])
      await writeStored(ACCOUNT_REFS.email, session.email)
      // The sign-in stands even when the setup after it fails; the status then says why.
      await prepare().catch((error) => { session.modelReason = error?.message ?? String(error) })
    } finally {
      step(null)
      signingIn = false
    }
    return status()
  }

  // Again what signing in set up, for an account that is signed in but not ready.
  async function prepareAgain() {
    await loadSession()
    if (session.access === undefined && session.refresh === undefined) throw refused('Sign in first')
    signingIn = true
    try {
      await prepare()
    } finally {
      step(null)
      signingIn = false
    }
    return status()
  }

  // Signing out removes the credential Anbot made, clears the route's key and forgets the
  // sign-in; the route itself stays, so the Bots find their models again on the next sign-in.
  async function signOut() {
    await loadSession()
    if (session.ownedToken?.created === true && (session.access !== undefined || session.refresh !== undefined)) {
      await authed(`/api/token/${String(session.ownedToken.id)}`, { method: 'DELETE' }).catch(() => {})
    }
    await rt.clearProviderKey?.(ACCOUNT_PROVIDER).catch(() => {})
    await dropSession()
    return status()
  }

  async function readRoute() {
    try {
      const provider = (await rt.providersView())?.providers?.find(item => item.id === ACCOUNT_PROVIDER)
      keyed = provider?.key?.configured === true
      declared = (provider?.declaredModels ?? []).map(model => model.id)
    } catch {
      keyed = false
      declared = []
    }
  }

  async function status({ fresh = false } = {}) {
    // While a sign-in runs, the interface only asks which step is on; nothing is asked of
    // the service or of DSH.
    if (signingIn) return view()
    await loadSession()
    // A window that could not write when the service refused the sign-in asks again once it
    // can. What is stored may have changed while it could not, so it is read again first.
    if (lapsed && rt.readOnly?.() === undefined) {
      loaded = false
      await loadSession()
      lapsed = false
      accountAt = 0
    }
    const signedIn = isSignedIn()
    // A service that could not be asked is left alone for a while, so a start without a
    // network is not one slow attempt after another.
    const due = account === undefined || Date.now() - accountAt > ACCOUNT_CACHE_MS
    const resting = Date.now() - outageAt < ACCOUNT_CACHE_MS
    if (signedIn && (fresh || (due && !resting))) {
      try {
        account = await self()
        await readQuotaDisplay().catch(() => {})
        accountAt = Date.now()
        outageAt = 0
      } catch (error) {
        // Only the service itself ends a sign-in. An app that starts before its network is
        // up, or while the service is down, keeps it and says that the account was not read.
        if (error?.kind === EXPIRED) {
          // The route keeps its key, and the record of the credential Anbot made for it stays:
          // the credential neither expires nor has a quota of its own, so the Bots go on
          // working. Only signing out removes it.
          if (rt.readOnly?.() === undefined) await dropSession({ keepToken: true })
          else { lapsed = true; accountAt = Date.now() }
        } else outageAt = Date.now()
      }
    }
    await readRoute()
    return view()
  }

  // The sign-in is what is stored, unless the service refused it and this window cannot
  // write; the account is what the service last said of it.
  const isSignedIn = () => !lapsed && (session.access !== undefined || session.refresh !== undefined)

  function view() {
    const signedIn = isSignedIn()
    const listed = declared.includes(config.defaultModel)
    const ready = signedIn && keyed && listed && session.modelReason === undefined
    const reason = !signedIn ? 'Sign in to your account'
      : !keyed ? 'The models are not connected yet'
        : session.modelReason ?? (listed ? undefined : 'The default model is not on this account')
    return {
      configured: true,
      name: config.name,
      signedIn,
      email: signedIn ? (typeof account?.email === 'string' ? account.email : session.email ?? null) : null,
      // Nothing is shown of a quota that was not read now.
      quota: signedIn && account !== undefined && outageAt === 0 ? quotaOf(account) : null,
      model: { id: config.defaultModel, ref: `${ACCOUNT_PROVIDER}/${config.defaultModel}` },
      modelCount: declared.length,
      keyConfigured: keyed,
      ready,
      step: stepName,
      // The service could not be asked; the sign-in and the models stand.
      ...(outageAt === 0 ? {} : { unreachable: true }),
      ...(reason === undefined ? {} : { reason }),
    }
  }

  Object.assign(rt, {
    accountStatus: status,
    accountSendCode: sendCode,
    accountSignIn: signIn,
    accountPrepare: prepareAgain,
    accountSignOut: signOut,
    ensureBuiltinRoute,
    // The team's own default wins. Without one, the packaged default leads while the route
    // can run: the catalog lists its model, and the model needs no key.
    builtinBotDefault: (entries) => (entries?.some(entry => entry.ref === builtinRef && entry.needsKey !== true) ? builtinRef : undefined),
  })
  // It writes DSH's provider settings, not the team, so a window that cannot write the
  // team runs it too. Install is synchronous, so the setup runs on its own.
  void ensureBuiltinRoute().catch(error => rt.warn?.('anbot: the account route was not set up: %s', error?.message ?? error))
}
