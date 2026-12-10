// The account: signing in with an email and a code, or with a username and a password where
// the packaged configuration says so (`signIn: 'password'`, with sign-up in the app too), setting up the model route the app was
// packaged with on the user's behalf, and reading its real quota. Nothing here runs unless
// the app passed ANBOT_ACCOUNT, and an account is never required to use Anbot: without a
// sign-in every other feature keeps working. The service behind the account is never named
// to the user; what they see is the account's own name.
import { checkKey } from '../../models/host.js'

// The model route the account sets up, and the name of the credential Anbot makes on the
// service for its own use.
export const ACCOUNT_PROVIDER = 'anbot-account'
const TOKEN_NAME = 'Anbot'
// What is kept in DSH's credential store, never in the team's state: the session, the
// email, a record of the credential Anbot made (so signing out can remove it), the address
// the route was made for, and, while a setup did not finish, why.
const REF = 'ANBOT_ACCOUNT'
export const ACCOUNT_REFS = Object.freeze({
  access: `${REF}_ACCESS`,
  refresh: `${REF}_REFRESH`,
  email: `${REF}_EMAIL`,
  token: `${REF}_TOKEN`,
  route: `${REF}_ROUTE`,
  pending: `${REF}_PENDING`,
  user: `${REF}_USER`,
})
const USERNAME_MAX = 20
const PASSWORD_MIN = 8
const PASSWORD_MAX = 20
const REQUEST_TIMEOUT_MS = 15_000
const ACCOUNT_CACHE_MS = 30_000
const MAX_MODELS = 500
const MAX_MODEL_ID = 200
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })
// The route the install writes for the packaged configuration. The packaged mark reads
// the same profile, so a change to the install cannot silently drop the mark.
// How long one stream read of a model answer may stay silent before the turn fails. DSH's
// adapter waits five minutes by default, which the user reads as a frozen turn: the wait shows
// only as an unchanged thinking line, and the retry notice arrives after it. Two minutes still
// admits a slow first token after a long reasoning step and fails while the turn can still be
// explained. The route is Anbot's own, so the bound is written with it.
const STREAM_IDLE_TIMEOUT_MS = 120_000
const routeProfile = baseUrl => ({ baseURL: `${baseUrl}/v1`, api: 'openai-completions', streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS })
// `expired` marks the one refusal that ends a sign-in: the service said so itself.
const refused = (message, expired = false) => Object.assign(new Error(message), { code: 'bot/account', expired })

function serviceOrigin(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  let url
  try { url = new URL(text) } catch { throw invalid('The account service address must be an https:// address') }
  if (url.protocol === 'https:') return url.origin + url.pathname.replace(/\/+$/, '')
  if (url.protocol === 'http:' && LOOPBACK.has(url.hostname.toLowerCase())) return url.origin + url.pathname.replace(/\/+$/, '')
  throw invalid('The account service address must be an https:// address, except for a local test server')
}

// A model id is one word: an id is put into a ref and shown wherever the model is named.
const modelId = value => (typeof value === 'string' ? value.trim() : '')
const isModelId = id => id !== '' && id.length <= MAX_MODEL_ID && !/[\s\p{C}]/u.test(id)

const accountModels = (value, defaultModel) => {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw invalid('The account configuration lists its models as an array of ids')
  const models = []
  for (const entry of value) {
    const id = modelId(entry)
    if (!isModelId(id)) throw invalid('The account configuration lists its models as an array of ids')
    if (!models.includes(id)) models.push(id)
  }
  if (models.length === 0) throw invalid('The account configuration lists no models')
  if (!models.includes(defaultModel)) throw invalid('The default model must be one of the listed models')
  // The default comes first, and is kept wherever it stands in the list.
  return [defaultModel, ...models.filter(id => id !== defaultModel)].slice(0, MAX_MODELS)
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
  const defaultModel = modelId(body.defaultModel)
  if (defaultModel === '') throw invalid('The account configuration needs a default model')
  if (!isModelId(defaultModel)) throw invalid('The default model must be a single model id of at most 200 characters, without spaces')
  const models = accountModels(body.models, defaultModel)
  if (body.signIn !== undefined && body.signIn !== 'code' && body.signIn !== 'password') throw invalid('The account configuration signs in with a code or a password')
  const signIn = body.signIn === 'password' ? 'password' : 'code'
  return { name, baseUrl: serviceOrigin(body.baseUrl), defaultModel, ...(models === undefined ? {} : { models }), ...(signIn === 'password' ? { signIn } : {}) }
}

export const accountConfigFromEnv = (env = process.env) => accountConfig(env.ANBOT_ACCOUNT)

// What a build without an account service answers, so the interface has one shape to read.
export const ACCOUNT_UNSET = Object.freeze({
  configured: false, name: null, signedIn: false, email: null, quota: null, model: null, modelCount: null, keyConfigured: false, ready: false, step: null,
})

const tokenText = (value) => (typeof value === 'string' && value !== '' ? value : undefined)
// The access sits on `data` (rc.49: data.access_token, id at data.user.id) or, when a
// service puts the user under `data` and the access beside it, on the body itself.
const tokenFrom = (body) => {
  if (body === null || typeof body !== 'object') return undefined
  const data = body.data
  const nested = typeof data === 'string' ? tokenText(data) : tokenText(data?.access_token) ?? tokenText(data?.token) ?? tokenText(data?.accessToken)
  return nested ?? tokenText(body.access_token) ?? tokenText(body.token) ?? tokenText(body.accessToken)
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
    route: undefined,
    modelReason: undefined,
    // The account's number on the service, sent with every request a password sign-in makes.
    userId: undefined,
  }
  const byPassword = config.signIn === 'password'
  // Whether making an account needs an email code, as the service says; read once.
  let emailRequired = false
  let serviceRead
  // The account as the service last described it, the route as DSH last listed it, and how
  // the service shows a quota.
  let account
  let accountAt = 0
  // The last read of the service failed, so no number of an earlier one is shown; a read
  // that is not asked for fresh waits a while after it, so a start without a network is not
  // one slow attempt after another.
  let unread = false
  let failedAt = 0
  // Counts the sign-ins and the sign-outs. A status read remembers the count it began under:
  // what the service answers for an earlier sign-in says nothing of the one now.
  let generation = 0
  let keyed = false
  let declared = []
  let quotaDisplay = { unit: 'tokens', perUnit: null }
  let signingIn = false
  let stepName = null
  // One account action at a time: two sign-ins that overlap would each make a credential.
  let turn = Promise.resolve()
  const inTurn = (run) => {
    const next = turn.then(run, run)
    turn = next.catch(() => {})
    return next
  }

  // A reading host (another DSH has this Bot team open) keeps nothing here and forgets nothing.
  const writable = () => rt.readOnly?.() === undefined
  const credentials = () => rt.ctx.get?.('credentials')
  const readStored = async (ref) => {
    try {
      const read = await credentials()?.resolve?.(ref)
      return typeof read?.value === 'string' && read.value !== '' ? read.value : undefined
    } catch { return undefined }
  }
  const writeStored = async (ref, value) => {
    if (!writable()) return
    const service = credentials()
    if (service?.set === undefined) throw refused('This DeepSeek Harness cannot keep a sign-in')
    await service.set(ref, value)
  }
  const forgetStored = async (refs) => {
    if (!writable()) return
    const service = credentials()
    if (service?.unset === undefined) return
    await Promise.all(refs.map(ref => service.unset(ref).catch(() => {})))
  }

  // What was read before is not kept: a credential this window remembers may be gone, and
  // what is stored may have changed. A read that is on is shared, so no caller sees half of one.
  let loading
  async function loadSession() {
    if (loading !== undefined) return loading
    loading = (async () => {
      session.key = undefined
      session.ownedToken = undefined
      session.access = await readStored(ACCOUNT_REFS.access)
      session.refresh = await readStored(ACCOUNT_REFS.refresh)
      session.email = await readStored(ACCOUNT_REFS.email)
      session.route = await readStored(ACCOUNT_REFS.route)
      session.modelReason = await readStored(ACCOUNT_REFS.pending)
      session.userId = await readStored(ACCOUNT_REFS.user)
      const record = await readStored(ACCOUNT_REFS.token)
      if (record !== undefined) {
        try {
          const parsed = JSON.parse(record)
          if (parsed !== null && typeof parsed.id === 'number' && typeof parsed.created === 'boolean') session.ownedToken = parsed
        } catch { /* an unreadable record is no record */ }
      }
    })()
    return loading
  }

  // Why the models are not the account's yet. It is kept with the session, so that a
  // restart does not call a setup that did not finish ready.
  async function holdModels(reason) {
    session.modelReason = reason
    await writeStored(ACCOUNT_REFS.pending, reason)
  }

  // The sign-in is over and nothing of it is kept here. The route itself stays, so the Bots
  // find their models again on the next sign-in. The record of the credential Anbot made
  // stays when the service ended the sign-in: it cannot be removed without one, so the next
  // sign-in finds the same credential and a sign-out removes it then.
  async function release({ forgetCredential = false } = {}) {
    session.access = undefined
    session.refresh = undefined
    session.email = undefined
    session.key = undefined
    session.modelReason = undefined
    session.userId = undefined
    account = undefined
    accountAt = 0
    unread = false
    failedAt = 0
    generation += 1
    if (forgetCredential) session.ownedToken = undefined
    await forgetStored([ACCOUNT_REFS.access, ACCOUNT_REFS.refresh, ACCOUNT_REFS.email, ACCOUNT_REFS.pending, ACCOUNT_REFS.user, ...(forgetCredential ? [ACCOUNT_REFS.token] : [])])
  }

  const urlFor = path => `${config.baseUrl}${path}`
  async function request(path, { method = 'GET', body, bearer, headers: extra = {} } = {}) {
    let response
    try {
      response = await fetch(urlFor(path), {
        method,
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` }),
          ...extra,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      throw refused('The account service could not be reached')
    }
    const text = await response.text().catch(() => '')
    let value
    try { value = text === '' ? undefined : JSON.parse(text) } catch { value = undefined }
    // A service that answers a refusal as a success with `success: false` refuses it all the same.
    const status = response.status === 200 && value?.success === false ? 400 : response.status
    const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
    return { status, body: value, cookies }
  }

  // One step of the sign-in, as the interface shows it while it runs.
  const step = name => { stepName = name }

  // A password sign-in keeps the service's renewal cookie; the service changes it at every
  // renewal, so the new one is kept in its place.
  const refreshCookie = cookies => cookies.map(line => line.split(';')[0]).find(pair => /refresh/iu.test(pair.split('=')[0]) && pair.includes('='))
  async function refreshSession() {
    if (session.refresh === undefined) throw refused('The sign-in expired', true)
    const answer = byPassword
      ? await request('/api/user/auth/refresh', { method: 'POST', headers: { cookie: session.refresh } })
      : await request('/api/account/session/refresh', { method: 'POST', body: { refresh_token: session.refresh } })
    if (byPassword && answer.status === 200) {
      const renewed = refreshCookie(answer.cookies)
      if (renewed !== undefined && renewed !== session.refresh) {
        session.refresh = renewed
        await writeStored(ACCOUNT_REFS.refresh, renewed)
      }
    }
    // Only the service refusing the renewal ends the sign-in; a service that fails or
    // answers strangely keeps it for the next read.
    if (answer.status === 401 || answer.status === 403) throw refused('The sign-in expired', true)
    if (answer.status !== 200) throw refused('The account service did not renew the sign-in')
    const access = tokenFrom(answer.body)
    if (access === undefined) throw refused('The account service did not renew the sign-in')
    session.access = access
    await writeStored(ACCOUNT_REFS.access, access)
  }

  async function authed(path, options = {}) {
    if (session.access === undefined && session.refresh !== undefined) await refreshSession()
    const user = session.userId === undefined ? {} : { 'New-Api-User': session.userId }
    let answer = await request(path, { ...options, bearer: session.access, headers: user })
    if (answer.status === 401 && session.refresh !== undefined) {
      await refreshSession()
      answer = await request(path, { ...options, bearer: session.access, headers: user })
    }
    if (answer.status === 401) throw refused('The sign-in expired', true)
    return answer
  }

  // `seen` is the count of sign-ins and sign-outs the caller began under; the email is taken
  // into the session only while it is still that one.
  async function self(seen = generation) {
    const answer = await authed('/api/user/self')
    if (answer.status !== 200) throw refused('The account service did not return the account')
    const data = answer.body?.data !== undefined ? answer.body.data : answer.body
    if (data === null || typeof data !== 'object') throw refused('The account service did not return the account')
    if (seen === generation && !byPassword && typeof data.email === 'string' && data.email !== '') session.email = data.email
    return data
  }

  // How the service itself shows a quota: as money when it is set to, else as plain units.
  // Nothing is estimated here; a setting that cannot be read leaves the plain units.
  async function readQuotaDisplay() {
    const answer = await request('/api/status')
    const data = answer.status === 200 ? answer.body?.data : undefined
    if (data === null || typeof data !== 'object') return
    emailRequired = data.email_verification === true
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
  // The group Anbot's credential runs in, for a service that serves a model only in some
  // groups: the first group that serves the default model and the account may use. None is
  // named where the account's own group serves it, or where the service does not say.
  async function tokenGroup() {
    const [groups, pricing] = await Promise.all([authed('/api/user/self/groups').catch(() => undefined), request('/api/pricing').catch(() => undefined)])
    const usable = groups?.status === 200 && groups.body?.data !== null && typeof groups.body?.data === 'object' ? Object.keys(groups.body.data) : []
    const entry = Array.isArray(pricing?.body?.data) ? pricing.body.data.find(model => model?.model_name === config.defaultModel) : undefined
    const serving = Array.isArray(entry?.enable_groups) ? entry.enable_groups.filter(group => typeof group === 'string') : []
    if (usable.length === 0 || serving.length === 0 || serving.includes('default')) return undefined
    return serving.find(group => usable.includes(group))
  }

  async function tokenKey() {
    if (session.key !== undefined) return session.key
    const group = byPassword ? await tokenGroup() : undefined
    const listed = await authed('/api/token/')
    if (listed.status !== 200) throw refused('The account service did not answer')
    // A list comes as an array, or as a page of items.
    const list = Array.isArray(listed.body?.data) ? listed.body.data
      : Array.isArray(listed.body?.data?.items) ? listed.body.data.items
        : Array.isArray(listed.body) ? listed.body : []
    let record = list.find(token => token?.name === TOKEN_NAME)
    let created = false
    if (record === undefined) {
      const made = await authed('/api/token/', { method: 'POST', body: { name: TOKEN_NAME, expired_time: -1, unlimited_quota: true, ...(group === undefined ? {} : { group }) } })
      if (made.status !== 200) throw refused('The account service did not set the account up')
      record = made.body?.data !== undefined && made.body?.data !== null ? made.body.data : undefined
      // A service that answers the making with no record of it is listed again to find it.
      if (typeof record?.id !== 'number') {
        const again = await authed('/api/token/')
        const items = Array.isArray(again.body?.data) ? again.body.data : Array.isArray(again.body?.data?.items) ? again.body.data.items : []
        record = items.filter(token => token?.name === TOKEN_NAME).sort((x, y) => (y?.id ?? 0) - (x?.id ?? 0))[0]
      }
      created = true
    }
    const id = record?.id
    if (typeof id !== 'number') throw refused('The account service did not set the account up')
    // A credential found in another group is moved to the one that serves the default model.
    if (!created && group !== undefined && typeof record.group === 'string' && record.group !== group) {
      await authed('/api/token/', { method: 'PUT', body: { ...record, group } }).catch(() => {})
    }
    // An older service answers the making with the credential itself; a list never carries it.
    const direct = created && typeof record.key === 'string' && record.key.startsWith('sk-') ? record.key : undefined
    if (direct !== undefined) {
      session.key = direct
    } else {
      const answer = await authed(`/api/token/${String(id)}/key`, { method: 'POST', body: {} })
      if (answer.status === 429) throw refused('Too many sign-in attempts. Wait a few minutes, then try again')
      const data = answer.body?.data
      const value = typeof data === 'string' ? data : data?.key ?? answer.body?.key
      if (answer.status !== 200 || typeof value !== 'string' || value === '') throw refused('The account service did not set the account up')
      // Some services keep the key without its prefix; the model service wants it with one.
      session.key = value.startsWith('sk-') ? value : `sk-${value}`
    }
    // A credential this installation made stays Anbot's when the service ended a sign-in in
    // between: the list finds it again, and a sign-out still removes it.
    session.ownedToken = { id, created: created || (session.ownedToken?.id === id && session.ownedToken.created === true) }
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
      if (view?.providers?.some(provider => provider.id === ACCOUNT_PROVIDER)) {
        // An install that predates the idle bound keeps its key and gets the bound in place.
        await rt.patchRoute?.(ACCOUNT_PROVIDER, { streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS })
        return
      }
      await rt.addProvider({
        custom: true,
        provider: ACCOUNT_PROVIDER,
        name: config.name,
        ...routeProfile(config.baseUrl),
        models: config.models.map(id => ({ id })),
        askKey: true,
      })
      // The address is recorded as it is for a route a sign-in makes, so that the sign-in only
      // brings the key. Where the record cannot be written, the sign-in makes the route anew,
      // as it does for any route whose address is not recorded.
      try {
        await writeStored(ACCOUNT_REFS.route, config.baseUrl)
        session.route = config.baseUrl
      } catch (error) {
        rt.warn?.('anbot: the address of the account route was not recorded: %s', error?.message ?? error)
      }
    })()
    return builtinRoute
  }

  // The route in DSH: made the first time with the models the service lists, the default
  // first; later sign-ins only bring its key back. A route whose address is not recorded as
  // this one (an older build made it, or the record could not be written) is made anew, so a
  // new credential is never used against the old address.
  async function ensureRoute(key, ids) {
    let present = (await rt.providersView())?.providers?.some(provider => provider.id === ACCOUNT_PROVIDER) === true
    // Where DSH cannot remove a route, an existing one stays and only gets the key.
    if (present && (session.route === config.baseUrl || typeof rt.removeProvider !== 'function')) {
      await rt.patchRoute?.(ACCOUNT_PROVIDER, { streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS })
      await rt.setProviderKey(ACCOUNT_PROVIDER, key)
      return
    }
    if (present) await rt.removeProvider(ACCOUNT_PROVIDER)
    // The route is born with one model: the default, or the first the service lists when
    // the default is not among them.
    const list = Array.isArray(ids) ? ids : []
    const first = list.length > 0 && !list.includes(config.defaultModel) ? list[0] : config.defaultModel
    await rt.addProvider({
      custom: true,
      provider: ACCOUNT_PROVIDER,
      name: config.name,
      ...routeProfile(config.baseUrl),
      models: [{ id: first }],
      key,
    })
    // The address is recorded only for a route made for it.
    session.route = config.baseUrl
    await writeStored(ACCOUNT_REFS.route, session.route)
  }

  // The user does not pick a model: the first Main Bot opens on the account's default model
  // unless it already runs on one, and the team default follows.
  async function applyDefaultModel(ids) {
    const ref = `${ACCOUNT_PROVIDER}/${config.defaultModel}`
    if (ids === undefined) return holdModels('The model list could not be read')
    if (!ids.includes(config.defaultModel)) return holdModels('The default model is not on this account')
    session.modelReason = undefined
    await forgetStored([ACCOUNT_REFS.pending])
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
  // The reason of a setup that did not finish is kept until the models are the account's:
  // a run that fails before that leaves the one it had, and the caller writes why it failed.
  async function prepare() {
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
    try {
      account = await self()
      await readQuotaDisplay().catch(() => {})
      accountAt = Date.now()
      unread = false
      failedAt = 0
    } catch (error) {
      if (error?.expired === true && writable()) {
        // The service ended the sign-in on the way: it ends here as it does on a later read.
        await rt.clearProviderKey?.(ACCOUNT_PROVIDER).catch(() => {})
        await release()
        throw error
      }
      // The models are the account's now. A quota that could not be read is said as that.
      unread = true
      failedAt = Date.now()
    }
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
      // Another address than the one signed in: that account is signed out first, so the
      // credential made for it is removed and nothing of it is used for this one. It waits
      // for the code, so a wrong code costs the account that is signed in nothing.
      if ((session.access !== undefined || session.refresh !== undefined) && session.email !== mail) await signOut()
      session.access = access
      session.refresh = typeof data?.refresh_token === 'string' && data.refresh_token !== '' ? data.refresh_token : undefined
      session.email = typeof data?.user?.email === 'string' && data.user.email !== '' ? data.user.email : mail
      generation += 1
      await writeStored(ACCOUNT_REFS.access, access)
      if (session.refresh !== undefined) await writeStored(ACCOUNT_REFS.refresh, session.refresh)
      else await forgetStored([ACCOUNT_REFS.refresh])
      await writeStored(ACCOUNT_REFS.email, session.email)
      // The sign-in stands even when the setup after it fails; the status then says why. One
      // the service ended on the way is over, and the caller hears why.
      await prepare().catch((error) => {
        if (session.access === undefined && session.refresh === undefined) throw error
        return holdModels(error?.message ?? String(error))
      })
    } finally {
      step(null)
      signingIn = false
    }
    return status()
  }

  // A username and a password, as the service itself checks them, so a wrong one is said here.
  const nameOf = (value) => {
    const name = typeof value === 'string' ? value.trim() : ''
    if (name === '') throw invalid('Enter a username')
    if (name.length > USERNAME_MAX || /[\s\p{C}]/u.test(name)) throw invalid('A username is at most 20 characters, without spaces')
    return name
  }
  const passwordOf = (value, checkLength) => {
    const secret = typeof value === 'string' ? value : ''
    if (secret === '') throw invalid('Enter the password')
    if (checkLength && (secret.length < PASSWORD_MIN || secret.length > PASSWORD_MAX)) throw invalid('A password is 8 to 20 characters')
    return secret
  }
  async function readService() {
    serviceRead ??= readQuotaDisplay().catch(() => { serviceRead = undefined })
    return serviceRead
  }

  // The password sign-in: the service checks the password and answers a short access and a
  // renewal cookie, which are kept in DSH's credentials. The password is never kept.
  async function passwordSignIn({ username, password } = {}) {
    if (!byPassword) throw refused('Sign in with your email')
    const name = nameOf(username)
    const secret = passwordOf(password, false)
    await loadSession()
    signingIn = true
    step('signin')
    try {
      const answer = await request('/api/user/login', { method: 'POST', body: { username: name, password: secret } })
      if (answer.status === 429) throw refused('Too many sign-in attempts. Wait a few minutes, then try again')
      if (answer.status !== 200) throw refused('The username or password is wrong')
      const data = answer.body?.data
      if (data?.require_2fa === true) throw refused('This account needs a second sign-in step, which Anbot cannot do yet')
      const user = data?.user ?? data
      const id = typeof user?.id === 'number' || typeof user?.id === 'string' ? String(user.id) : ''
      const access = tokenFrom(answer.body)
      const renewal = refreshCookie(answer.cookies)
      if (id === '' || access === undefined) throw refused('The account service did not start the sign-in')
      const shown = typeof user?.username === 'string' && user.username !== '' ? user.username : name
      // Another account than the one signed in: that one is signed out first.
      if ((session.access !== undefined || session.refresh !== undefined) && session.email !== shown) await signOut()
      session.access = access
      session.refresh = renewal
      session.userId = id
      session.email = shown
      generation += 1
      await writeStored(ACCOUNT_REFS.access, access)
      if (renewal !== undefined) await writeStored(ACCOUNT_REFS.refresh, renewal)
      else await forgetStored([ACCOUNT_REFS.refresh])
      await writeStored(ACCOUNT_REFS.user, id)
      await writeStored(ACCOUNT_REFS.email, shown)
      await prepare().catch((error) => {
        if (session.access === undefined && session.refresh === undefined) throw error
        return holdModels(error?.message ?? String(error))
      })
    } finally {
      step(null)
      signingIn = false
    }
    return status()
  }

  // The code a new account's email gets, where the service asks for one.
  async function registerCode({ email } = {}) {
    if (!byPassword) throw refused('Sign in with your email')
    const mail = typeof email === 'string' ? email.trim() : ''
    if (!EMAIL.test(mail)) throw invalid('Enter an email address')
    const answer = await request(`/api/verification?email=${encodeURIComponent(mail)}`)
    if (answer.status === 429) throw refused('Too many codes were sent. Wait a minute, then ask for another')
    if (answer.status !== 200) throw refused('The code could not be sent')
    return { sent: true }
  }

  // Making an account in the app, then signing in with it.
  async function register({ username, password, email, code } = {}) {
    if (!byPassword) throw refused('Sign in with your email')
    const name = nameOf(username)
    const secret = passwordOf(password, true)
    await readService()
    const mail = typeof email === 'string' ? email.trim() : ''
    const verification = typeof code === 'string' ? code.trim() : ''
    if (emailRequired && !EMAIL.test(mail)) throw invalid('Enter an email address')
    if (emailRequired && verification === '') throw invalid('Enter the verification code')
    const answer = await request('/api/user/register', {
      method: 'POST',
      body: { username: name, password: secret, ...(emailRequired ? { email: mail, verification_code: verification } : {}) },
    })
    if (answer.status === 429) throw refused('Too many sign-in attempts. Wait a few minutes, then try again')
    if (answer.status !== 200) {
      const said = String(answer.body?.message ?? '')
      if (/exist|taken|已存在|已被/iu.test(said)) throw refused('That username is taken')
      if (/verification|验证码/iu.test(said)) throw refused('The code is wrong')
      throw refused('The account could not be created')
    }
    return passwordSignIn({ username: name, password: secret })
  }

  // Again what signing in set up, for an account that is signed in but not ready. A run that
  // fails leaves the sign-in standing, and the status says why it is not ready.
  async function prepareAgain() {
    await loadSession()
    if (session.access === undefined && session.refresh === undefined) throw refused('Sign in first')
    signingIn = true
    try {
      await prepare()
    } catch (error) {
      // A sign-in the service ended on the way is over: there is nothing left to hold a
      // reason for.
      if (session.access === undefined && session.refresh === undefined) throw error
      await holdModels(error?.message ?? String(error))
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
    await release({ forgetCredential: true })
    return status()
  }

  async function readRoute() {
    try {
      const provider = (await rt.providersView())?.providers?.find(item => item.id === ACCOUNT_PROVIDER)
      keyed = provider?.key?.configured === true
      declared = (provider?.declaredModels ?? []).map(model => model.id)
    } catch {
      // A read that fails says nothing about the route: what was known from the last read
      // stays, so an open "set up" card does not move to "not set up" for one failed read.
    }
  }

  async function status({ fresh = false } = {}) {
    // While a sign-in runs, the interface only asks which step is on; nothing is asked of
    // the service or of DSH.
    if (signingIn) return view()
    await loadSession()
    const signedIn = session.access !== undefined || session.refresh !== undefined
    if (byPassword && !signedIn) await readService()
    // After the service failed, a read that is not asked for fresh waits, so a start without
    // a network is not one slow attempt after another.
    const resting = !fresh && Date.now() - failedAt < ACCOUNT_CACHE_MS
    if (signedIn && !resting && (fresh || account === undefined || Date.now() - accountAt > ACCOUNT_CACHE_MS)) {
      const seen = generation
      const settled = await self(seen).then(
        async (read) => { await readQuotaDisplay().catch(() => {}); return { read } },
        error => ({ error }),
      )
      // Another sign-in or a sign-out came while the service answered: what came back belongs
      // to the earlier one, and the sign-in now keeps what its own setup read.
      if (seen === generation) {
        const { read, error } = settled
        if (error === undefined) {
          account = read
          accountAt = Date.now()
          unread = false
        } else if (error.expired === true && writable()) {
          // Only the service ending the sign-in ends it here, and the route's key goes with
          // it so no Bot keeps using an account that is signed out. A service that cannot be
          // reached or answers badly keeps everything: a refresh token cannot be made again
          // without a new code, and a read that failed deletes nothing.
          await rt.clearProviderKey?.(ACCOUNT_PROVIDER).catch(() => {})
          await release()
        } else {
          unread = true
          failedAt = Date.now()
          // The service ended the sign-in and this window cannot write to end it. The window
          // that can may have signed in again since this one read what is stored, so that is
          // read again before the service is asked next: asked with the session this window
          // remembers, it would end that sign-in. What the service said of the earlier account
          // is not shown meanwhile.
          if (error.expired === true) { loading = undefined; account = undefined }
        }
      }
    }
    await readRoute()
    return view()
  }

  function view() {
    // Signed in is what is kept of the session, not what the last read of the service said.
    const signedIn = session.access !== undefined || session.refresh !== undefined
    const listed = declared.includes(config.defaultModel)
    const ready = signedIn && keyed && listed && session.modelReason === undefined
    const reason = !signedIn ? 'Sign in to your account'
      : !keyed ? 'The models are not connected yet'
        : session.modelReason ?? (listed ? undefined : 'The default model is not on this account')
    const email = typeof account?.email === 'string' && account.email !== '' ? account.email : session.email
    return {
      configured: true,
      name: config.name,
      signedIn,
      email: signedIn ? email ?? null : null,
      // What could not be read just now is null, never a number of an earlier read.
      quota: signedIn && !unread && account !== undefined ? quotaOf(account) : null,
      model: { id: config.defaultModel, ref: `${ACCOUNT_PROVIDER}/${config.defaultModel}` },
      modelCount: declared.length,
      keyConfigured: keyed,
      ready,
      step: stepName,
      ...(byPassword ? { signIn: 'password', emailRequired } : {}),
      ...(reason === undefined ? {} : { reason }),
    }
  }

  Object.assign(rt, {
    accountStatus: status,
    accountSendCode: sendCode,
    accountLogin: input => inTurn(() => passwordSignIn(input)),
    accountRegister: input => inTurn(() => register(input)),
    accountRegisterCode: registerCode,
    accountSignIn: input => inTurn(() => signIn(input)),
    accountPrepare: () => inTurn(prepareAgain),
    accountSignOut: () => inTurn(signOut),
    ensureBuiltinRoute,
    // The route the package brings, and only that one: the configuration lists models,
    // so the install makes it and brings it back at every start, and the route is at the
    // configuration's address with the protocol the install writes. A route the user adds
    // under the same id, or one a sign-in makes when no models are listed, is not the
    // package's: removing it does not promise it will be back.
    packagedRoute: (provider, profile) => {
      const route = routeProfile(config.baseUrl)
      return provider === ACCOUNT_PROVIDER
        && config.models !== undefined
        && profile?.baseURL === route.baseURL
        && profile?.api === route.api
    },
    // The team's own default wins. Without one, the packaged default leads while the route
    // can run: the catalog lists its model, and the model needs no key.
    builtinBotDefault: (entries) => (entries?.some(entry => entry.ref === builtinRef && entry.needsKey !== true) ? builtinRef : undefined),
  })
  // It writes DSH's provider settings, not the team, so a window that cannot write the
  // team runs it too. Install is synchronous, so the setup runs on its own.
  void ensureBuiltinRoute().catch(error => rt.warn?.('anbot: the account route was not set up: %s', error?.message ?? error))
}
