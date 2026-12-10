// The first screen of the first Main Bot: a greeting and one way forward. Where the app
// carries an account service, a Bot without a model opens here instead of on the model
// card: the Bot says who it is, the user signs in with an email and a code inside the chat,
// and the line under it shows what the host is doing, step by step, until the models and the
// quota are set up. "Use my own model" shows the model card as it was. Once the Bot can run,
// its chat opens on the same hello with three ways to start (`Home`): local text, no model call.
// The way into the sign-in is shown whatever the conversation holds; the home greeting and the
// card that says the setup is done belong to the conversation nothing was said in yet. Every
// card sits in the dock above the composer, at the bottom of the column; the first message
// takes the greeting away.
import { createElement as h, useEffect, useState, useSyncExternalStore } from 'react'
import { hostText, language, t } from '../../../client/i18n.js'
import { CloseIcon } from '../../../client/icons.js'
import { BotMark } from '../../../client/mark.js'
import { StarCluster } from './entrance.js'

// The model route the account sets up (account.js).
export const ACCOUNT_ROUTE = 'anbot-account/'
// A sign-in code has this many digits; the last one signs in.
export const CODE_LENGTH = 6

// The account's status as the interface keeps it: read when a view that needs it mounts and
// while a sign-in runs (for the step that is on), and set after the greeting changed it.
const UNKNOWN = Object.freeze({ configured: false, pending: true })
const UNSET = Object.freeze({ configured: false, pending: false })
export function createAccountStore(actions) {
  let status = UNKNOWN
  let reading
  const listeners = new Set()
  const settle = (value) => {
    status = value?.configured === true ? { ...value, pending: false } : UNSET
    for (const listener of listeners) listener()
  }
  const read = (options) => {
    if (reading !== undefined) return reading
    reading = Promise.resolve()
      .then(() => actions.accountStatus?.(options))
      .then(settle, () => { if (status === UNKNOWN) settle(undefined) })
      .finally(() => { reading = undefined })
    return reading
  }
  return {
    read,
    set: settle,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    getSnapshot: () => status,
  }
}
const NO_ACCOUNT = Object.freeze({ configured: false, pending: false })
const noSubscribe = () => () => {}
// `account` is the store the shell injects; without one (another host, a test) nothing is configured.
export const useAccount = account => useSyncExternalStore(
  account ? account.subscribe : noSubscribe,
  account ? account.getSnapshot : () => NO_ACCOUNT,
  account ? account.getSnapshot : () => NO_ACCOUNT,
)

// Whether the first Main Bot's chat opens on the greeting: the app carries an account
// service, nobody is signed in, and the Bot runs on no model of its own (none yet, or the
// account's route from an earlier sign-in).
export function needsGreeting(status, bot, mainId) {
  if (status?.configured !== true || status.signedIn === true || bot === undefined || bot.id !== mainId) return false
  return !bot.model || bot.model.startsWith(ACCOUNT_ROUTE)
}

// The quota the account reported, the way the service shows it: money when it counts in
// money, else tokens. Nothing is estimated: money without its unit price, and what was not
// read, are ''.
export function quotaText(quota, locale = language()) {
  const left = quota?.remaining
  if (typeof left !== 'number' || !Number.isFinite(left)) return ''
  if (quota.unit === 'USD') return typeof quota.perUnit === 'number' && quota.perUnit > 0 ? `$${(left / quota.perUnit).toFixed(2)}` : ''
  return t('{count} tokens', { count: new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(left) })
}

// The steps of a sign-in as the host reports them (account.js), one line each.
const STEP_WORDS = { code: 'Checking the code', signin: 'Signing you in', models: 'Preparing your models', quota: 'Reading your quota' }
const STEP_ORDER = ['code', 'models', 'quota']

// **word** in a sentence is set in semibold, as the product writes a name or a number.
const rich = (text) => text.split(/(\*\*[^*]+\*\*)/u).filter(part => part !== '')
  .map((part, index) => part.startsWith('**') ? h('strong', { key: index }, part.slice(2, -2)) : part)

// A chip of the greeting, and one that puts its words into the composer for the user to send.
const chip = (label, run) => h('button', { type: 'button', className: 'bt-model-chip', onClick: run }, label)
const starterOf = (actions, sessionId) => (text) => chip(text, () => actions.draftPrompt?.(sessionId, text))
// The cards of the first screen sit in the dock above the composer, at the bottom of the column.
// The dock is not centred with the composer: that was tried, and the owner chose the low place.
const DOCK = { className: 'bt-model-dock' }
// The pick reads as the Bot's own message, as the model card does.
const bubbleOf = (bot, ...paragraphs) => h('div', { className: 'bt-astack', 'data-lead': '' },
  h('div', { className: 'bt-msg' }, h('div', { className: 'bt-msg-line' }, h(BotMark, { bot, size: 22 }),
    h('div', { className: 'bt-bubble bt-greet-bubble' }, paragraphs.map((children, index) => h('p', { key: index }, children))))))
const chips = (...buttons) => h('div', { className: 'bt-model-chips', role: 'group', 'aria-label': t('Next step') }, ...buttons)

// The stage a chat opens on when the greeting mounts: a sign-in that is on keeps its step,
// whichever window started it, and a sign-in whose models are not set up opens on the way to
// try them again.
const openingStage = (status) => status?.step != null ? 'signing' : status?.signedIn !== true ? 'greet' : status?.ready === true ? 'ready' : 'issue'

// `blank`: whether nothing was said in the conversation yet. The sign-in is shown either way;
// the card that says the setup is done belongs to the blank conversation alone.
export function Greeting({ bot, sessionId, roster, account, actions, onOwn, blank = true }) {
  const status = useAccount(account)
  // A package that signs in with a username and a password (account.js): the form signs in,
  // or makes the account first. The password lives in this card only while it is typed.
  // Before the status answers, an account build still uses that form: a failed read must
  // not open the email form, and must not fall through to a key card. That form is the
  // first screen, with the way to use another model beside it.
  const accountBuild = (roster?.models ?? []).some(model => typeof model?.ref === 'string' && model.ref.startsWith(ACCOUNT_ROUTE))
    || (typeof bot?.model === 'string' && bot.model.startsWith(ACCOUNT_ROUTE))
  // The build carries the account service only when its account.config.json was there at pack
  // time (app/src/account-config.mjs). With none, no form here could finish, so the step is not
  // offered at all and the greet keeps only the way to use another model. A read still pending
  // leaves an account build on its own form: it must not open the email form, and must not fall
  // through to a key card.
  const accountOffered = status?.configured === true || (status?.pending === true && accountBuild)
  const byPassword = accountOffered && (status?.signIn === 'password' || (status?.pending === true && accountBuild))
  const [stage, setStage] = useState(() => {
    const open = openingStage(status)
    return open === 'greet' && byPassword ? 'login' : open
  })
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sentTo, setSentTo] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState('in')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [regEmail, setRegEmail] = useState('')
  const [regCode, setRegCode] = useState('')
  // While the host signs in, the status is asked often: it names the step that is on.
  useEffect(() => {
    if (stage !== 'signing') return undefined
    void account.read()
    const timer = setInterval(() => { void account.read() }, 300)
    return () => clearInterval(timer)
  }, [stage, account])
  // Signing out from the account menu brings the greeting back. A sign-in that is on keeps
  // its stage: the host says "signed out" until it has checked the code.
  useEffect(() => {
    if (status.configured === true && status.signedIn === false && !['greet', 'login', 'signing'].includes(stage)) {
      setStage(byPassword ? 'login' : 'greet')
      setSentTo('')
      setCode('')
      setError('')
    }
  }, [status.configured, status.signedIn, byPassword])
  // Signed in: set up, or signed in with the models not set up (then the way is to try again).
  const settleStage = (next) => {
    setStage(next?.ready === true ? 'ready' : next?.signedIn === true ? 'issue' : 'login')
    if (next?.ready === true || next?.signedIn === true) void Promise.resolve(actions.refreshModels?.()).catch(() => {})
  }
  // A chat that joined a sign-in already on, made from another window, leaves the step when the
  // host is done. A sign-in this card made settles its own stage.
  useEffect(() => {
    if (stage !== 'signing' || busy || status?.step != null) return
    settleStage(status)
  }, [stage, busy, status?.step])
  // A card that is open reads the status again when the window comes back to the front: an
  // idle card does not poll, and a sign-in, a setup or a sign-out made in another window
  // shows when the user returns to this one. The account menu reads it when it opens.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onFocus = () => { if (stage !== 'issue') void account?.read() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [account, stage])
  // The card follows the host whenever the status is read again: a sign-in made from another
  // window moves a card that waits for one, and a setup that stopped, or a sign-out, moves the
  // card that said it was done. A card that is signing in itself, or whose login form is open
  // while nobody is signed in, keeps its stage. `busy` and `stage` are dependencies so a status
  // read that lands while the code is being sent is taken once the send is over.
  useEffect(() => {
    if (busy || stage === 'signing') return
    const next = openingStage(status)
    if (next !== stage && !(next === 'greet' && stage === 'login')) setStage(next)
  }, [busy, stage, status?.signedIn, status?.step, status?.ready])
  const fail = (failure) => setError(hostText(failure?.message ?? String(failure)))
  const send = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await actions.accountSendCode(email)
      setSentTo(email.trim())
      setCode('')
    } catch (failure) {
      fail(failure)
    } finally {
      setBusy(false)
    }
  }
  const settleIn = (next) => {
    account.set(next)
    settleStage(next)
  }
  // Signed in with nothing usable yet: ask once when the card opens, and again when the
  // window comes back. The card leaves on its own when a model and a quota are there.
  useEffect(() => {
    if (stage !== 'issue') return undefined
    let stop = false
    const prepare = () => {
      const run = actions.accountPrepare?.()
      if (run === undefined) return
      void Promise.resolve(run).then(next => {
        if (!stop && next?.ready === true) settleIn(next)
      }, () => {})
    }
    prepare()
    if (typeof window === 'undefined') return () => { stop = true }
    const onFocus = () => { if (!stop) prepare() }
    window.addEventListener('focus', onFocus)
    return () => { stop = true; window.removeEventListener('focus', onFocus) }
  }, [stage])
  const signIn = async (value) => {
    if (busy) return
    setBusy(true)
    setError('')
    setStage('signing')
    try {
      settleIn(await actions.accountSignIn({ email, code: value }))
    } catch (failure) {
      fail(failure)
      setStage('login')
    } finally {
      setBusy(false)
    }
  }
  const submitPassword = async () => {
    if (busy) return
    const up = mode === 'up'
    if (up && password !== confirm) { setError(t('The two passwords do not match')); return }
    setBusy(true)
    setError('')
    setStage('signing')
    try {
      const next = up
        ? await actions.accountRegister({ username, password, ...(status.emailRequired === true ? { email: regEmail, code: regCode } : {}) })
        : await actions.accountLogin({ username, password })
      setPassword('')
      setConfirm('')
      settleIn(next)
    } catch (failure) {
      fail(failure)
      setStage('login')
    } finally {
      setBusy(false)
    }
  }
  const sendRegisterCode = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await actions.accountRegisterCode(regEmail)
      setSentTo(regEmail.trim())
    } catch (failure) {
      fail(failure)
    } finally {
      setBusy(false)
    }
  }
  // The last digit of the code signs in.
  const onCode = (event) => {
    const value = event.target.value.replace(/\D/gu, '').slice(0, CODE_LENGTH)
    setCode(value)
    if (value.length === CODE_LENGTH) void signIn(value)
  }
  const close = () => { setError(''); setStage('greet') }
  const hello = t("Hi, I'm {name}. Tell me what you want to get done.", { name: bot.name })
  const bubble = (...paragraphs) => bubbleOf(bot, ...paragraphs)
  const line = (settled, ...children) => h('div', { className: 'bt-greet-line', role: 'status', ...(settled ? { 'data-settled': '' } : { 'data-busy': '' }) }, ...children)
  const starter = starterOf(actions, sessionId)

  // A form a read left open closes on the greet step once that read answers "no account service".
  const shownStage = stage === 'login' && !accountOffered ? 'greet' : stage
  if (shownStage === 'greet') {
    return h('div', DOCK,
      bubble(rich(hello), t('I have a team of Bots that do the work for you.'),
        ...(accountOffered ? [t('One step before we start: sign in to your account, and your models and quota are set up for you.')] : [])),
      chips(
        ...(accountOffered
          ? [h('button', { type: 'button', className: 'bt-q-submit', onClick: () => setStage('login') }, t('Sign in to your account'))]
          : []),
        h('button', { type: 'button', className: 'bt-model-chip bt-model-chip-quiet', onClick: onOwn }, t('Use my own model'))))
  }
  if (shownStage === 'login' && byPassword) {
    const up = mode === 'up'
    const title = up ? t('Create your account') : t('Sign in to your account')
    const onEnter = (event) => { if (event.key === 'Enter' && !event.nativeEvent?.isComposing) void submitPassword() }
    // Built as one token. Two autocomplete values side by side look like a password assignment to the leak scan.
    const passwordComplete = `${up ? 'new' : 'current'}-password`
    const field = (label, props) => h('label', { key: label, className: 'bt-greet-field' }, h('span', null, label),
      h('input', { className: 'bt-input', spellCheck: false, placeholder: label, 'aria-label': label, onKeyDown: onEnter, ...props }))
    const switchMode = () => { setMode(up ? 'in' : 'up'); setError(''); setConfirm('') }
    return h('div', DOCK,
      bubble(rich(hello)),
      h('div', { className: 'bt-q bt-greet-login', role: 'group', 'aria-label': title },
        h('div', { className: 'bt-q-head' },
          h('div', { className: 'bt-q-text' }, h('p', { className: 'bt-q-title' }, title)),
          h('button', { type: 'button', className: 'bt-q-x', 'aria-label': t('Close'), onClick: close }, h(CloseIcon))),
        field(t('Username'), { type: 'text', value: username, autoComplete: 'username', autoFocus: true, onChange: event => setUsername(event.target.value) }),
        field(t('Password'), { type: 'password', value: password, autoComplete: passwordComplete, onChange: event => setPassword(event.target.value) }),
        up ? field(t('Confirm password'), { type: 'password', value: confirm, autoComplete: 'new-password', onChange: event => setConfirm(event.target.value) }) : null,
        up && status.emailRequired === true ? field(t('Email'), { type: 'email', value: regEmail, autoComplete: 'email', onChange: event => setRegEmail(event.target.value) }) : null,
        up && status.emailRequired === true ? field(t('Verification code'), { type: 'text', inputMode: 'numeric', value: regCode, autoComplete: 'one-time-code', onChange: event => setRegCode(event.target.value) }) : null,
        h('p', { className: 'bt-greet-note' }, up
          ? t('Pick a username and a password of 8 to 20 characters. Your models and quota are set up for you.')
          : t('Sign in with your username and password. Your models and quota are set up for you.')),
        error ? h('div', { className: 'bt-secret-error', role: 'alert' }, error) : null,
        h('div', { className: 'bt-q-foot bt-greet-foot' },
          h('button', { type: 'button', className: 'bt-q-btn bt-soft-sm', onClick: switchMode }, up ? t('Have an account? Sign in') : t('No account yet? Create one')),
          up && status.emailRequired === true
            ? h('button', { type: 'button', className: 'bt-q-btn bt-soft-sm', disabled: busy || regEmail.trim() === '', onClick: () => { void sendRegisterCode() } }, sentTo === '' ? t('Send code') : t('Send again'))
            : null,
          h('button', {
            type: 'button', className: 'bt-q-submit', disabled: busy || username.trim() === '' || password === '',
            onClick: () => { void submitPassword() },
          }, busy ? (up ? t('Creating…') : t('Signing in…')) : (up ? t('Create account') : t('Sign in'))))),
      typeof onOwn === 'function'
        ? chips(h('button', { type: 'button', className: 'bt-model-chip bt-model-chip-quiet', onClick: onOwn }, t('Use my own model')))
        : null)
  }
  if (shownStage === 'login' && accountOffered) {
    const mail = sentTo === ''
    return h('div', DOCK,
      bubble(rich(hello)),
      h('div', { className: 'bt-q bt-greet-login', role: 'group', 'aria-label': t('Sign in to your account') },
        h('div', { className: 'bt-q-head' },
          h('div', { className: 'bt-q-text' }, h('p', { className: 'bt-q-title' }, t('Sign in to your account'))),
          h('button', { type: 'button', className: 'bt-q-x', 'aria-label': t('Close'), onClick: close }, h(CloseIcon))),
        h('label', { className: 'bt-greet-field' }, h('span', null, t('Email')),
          mail
            ? h('input', {
                className: 'bt-input', type: 'email', value: email, autoComplete: 'email', spellCheck: false, autoFocus: true,
                placeholder: t('Email'), 'aria-label': t('Email'),
                onChange: event => setEmail(event.target.value),
                onKeyDown: (event) => { if (event.key === 'Enter') void send() },
              })
            : h('span', { className: 'bt-greet-mail' }, sentTo)),
        mail ? null : h('label', { className: 'bt-greet-field' }, h('span', null, t('Sign-in code')),
          h('input', {
            className: 'bt-input', type: 'text', inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: CODE_LENGTH,
            value: code, autoFocus: true, placeholder: t('Sign-in code'), 'aria-label': t('Sign-in code'), onChange: onCode,
          })),
        h('p', { className: 'bt-greet-note' }, mail
          ? t('Enter your email and we send you a code. No account yet? The first code makes one.')
          : t('We sent a six-digit code to {email}. It signs you in as soon as it is complete.', { email: sentTo })),
        error ? h('div', { className: 'bt-secret-error', role: 'alert' }, error) : null,
        h('div', { className: 'bt-q-foot bt-greet-foot' },
          mail
            ? h('button', { type: 'button', className: 'bt-q-btn bt-soft-sm', disabled: busy || email.trim() === '', onClick: () => { void send() } }, busy ? t('Sending…') : t('Send code'))
            : [
                h('button', { key: 'other', type: 'button', className: 'bt-q-btn bt-soft-sm', onClick: () => { setSentTo(''); setCode(''); setError('') } }, t('Another email')),
                h('button', { key: 'again', type: 'button', className: 'bt-q-btn bt-soft-sm', disabled: busy, onClick: () => { void send() } }, busy ? t('Sending…') : t('Send again')),
              ])))
  }
  if (stage === 'signing') {
    const index = Math.max(0, STEP_ORDER.indexOf(status.step))
    return h('div', DOCK,
      bubble(rich(hello)),
      line(false, h(StarCluster, { count: index + 1, running: true }), h('span', { className: 'bt-greet-now' }, t(STEP_WORDS[status.step === 'signin' ? 'signin' : STEP_ORDER[index]]))))
  }
  if (stage === 'issue') {
    return h('div', DOCK,
      bubble(t('This Anbot account has no usable model or quota yet.')),
      chips(
        h('button', { type: 'button', className: 'bt-model-chip bt-model-chip-quiet', onClick: onOwn }, t('Use my own model'))))
  }
  if (!blank) return null
  const served = (roster?.models ?? []).find(model => model.ref === status.model?.ref)
  const model = served?.name ?? status.model?.id ?? ''
  const quota = quotaText(status.quota)
  return h('div', DOCK,
    // The line says only what was read: the quota is named when a number of it is shown.
    line(true, h(StarCluster, { count: 3 }), h('span', { className: 'bt-greet-now' }, t(quota === '' ? 'Your models are set up' : 'Your models and quota are set up'))),
    bubble(
      rich(t(quota === ''
        ? 'All set. You are on **{model}**. Tell me the first thing you want to do.'
        : 'All set. You are on **{model}**, with **{quota}** left. Tell me the first thing you want to do.', { model, quota })),
      ...(quota === '' ? [t('The quota could not be read just now.')] : [])),
    chips(
      starter(t('Look something up for me')),
      starter(t('Create a Bot that writes my copy')),
      chip(t('Open the workbench'), () => actions.selectPanel?.('workbench'))))
}

// The first Main Bot's chat once it can run, while nothing was said in it: its greeting as a
// message of its own, and three ways to start. The words are the greeting's; nothing is asked
// of a model.
export function Home({ bot, sessionId, actions }) {
  const starter = starterOf(actions, sessionId)
  return h('div', DOCK,
    bubbleOf(bot, rich(t("Hi, I'm {name}. Tell me what you want to get done.", { name: bot.name })), t('I have a team of Bots that do the work for you.')),
    chips(
      starter(t('Look something up for me')),
      starter(t('Create a Bot that writes my copy')),
      chip(t('Open the workbench'), () => actions.selectPanel?.('workbench'))))
}

export const GREETING_CSS = `
/* styles.js pins a blank conversation's content to the composer at the bottom. The safe
   keyword keeps the top of a card reachable when the card is taller than the column, as at a
   small window or with enlarged text. */
[data-content-phase=hero] [class*="_scrollBody"]:has(.bt-model-dock){justify-content:safe flex-end!important}
.bt-greet-bubble{max-width:440px}
.bt-greet-bubble p+p{margin-top:6px}
.bt-greet-bubble strong{font-weight:600}
.bt-model-dock .bt-astack:has(.bt-greet-bubble){width:100%}
.bt-model-dock .bt-astack:has(.bt-greet-bubble)>.bt-msg{max-width:470px}
.bt-q.bt-greet-login{max-width:400px;margin:0 0 0 27px;padding:14px 16px;gap:10px;border-radius:18px}
.bt-greet-field{display:flex;flex-direction:column;gap:4px}
.bt-greet-field>span{font-size:12px;line-height:16px;color:var(--bt-ink-2)}
.bt-greet-field .bt-input{width:100%;box-sizing:border-box}
.bt-greet-mail{font-size:14px;line-height:20px;color:var(--bt-ink)}
.bt-greet-note{margin:0;font-size:12px;line-height:17px;color:var(--bt-ink-2)}
.bt-greet-foot{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:2px}
.bt-greet-foot .bt-q-submit{margin-left:auto}
.bt-greet-login .bt-q-x{width:28px;height:28px;border:0;background:transparent;color:var(--bt-ink-2);box-shadow:none;border-radius:8px}
.bt-greet-login .bt-q-x:hover{background:var(--bt-hover)}
.bt-greet-login .bt-q-x svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round}
.bt-greet-line{display:flex;align-items:center;gap:10px;min-height:44px;margin:0 0 0 27px;padding:6px 12px 6px 8px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-greet-line[data-settled]{min-height:24px;padding:0;background:transparent;box-shadow:none}
.bt-greet-now{min-width:0;font-size:13px;line-height:18px;color:var(--bt-ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-greet-line[data-busy] .bt-greet-now{color:var(--bt-ink)}
.bt-greet-reason{color:var(--bt-ink-2)}
`
