// The storage page's host half: it answers the page with the registry's summary and hands
// the user's actions back to the provider that owns the data. It reads no folder itself.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { ROUTE } from '../../../host/constants.js'
import { readStoragePrefs, writeStoragePrefs } from '../../../host/storage/prefs.js'

const json = value => new Response(JSON.stringify(value), {
  status: 200,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
})
const failed = error => json({ ok: false, error: { code: error?.code ?? 'bot/error', message: String(error?.message ?? error) } })

// Opens a folder in the file manager. Nothing waits on it: the page only needs the click to
// lead somewhere.
function openFolder(path) {
  const [command, args] = process.platform === 'win32' ? ['explorer', [path]]
    : process.platform === 'darwin' ? ['open', [path]]
      : ['xdg-open', [path]]
  try {
    execFile(command, args, { windowsHide: true, timeout: 15_000 }, () => {})
    return true
  } catch {
    return false
  }
}

export function install(rt) {
  const { ctx } = rt
  const registry = () => {
    if (rt.storage === undefined) throw Object.assign(new Error('The storage registry is not installed'), { code: 'bot/internal' })
    return rt.storage
  }
  const summary = async (force = false) => ({ ...(await registry().measure({ force })), prefs: readStoragePrefs(rt.home) })

  // One route for the page: a GET reads the summary, a POST takes an action. DSH's bridge
  // allows a path once, so both methods share it; `no-store` keeps a recount from being
  // answered by a stale copy.
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTE + '/storage',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        if (request.method === 'GET') return json({ ok: true, value: await summary() })
        let body = {}
        try {
          body = await request.json()
        } catch {
          body = {}
        }
        const action = String(body?.action ?? '')
        if (action === 'summary') return json({ ok: true, value: await summary() })
        if (action === 'recount') return json({ ok: true, value: await summary(true) })
        if (action === 'clean') {
          const cleaned = await registry().clean(String(body?.id ?? ''), { confirm: body?.confirm === true })
          return json({ ok: true, value: { cleaned, summary: await summary(true) } })
        }
        if (action === 'reveal') {
          const id = String(body?.id ?? '')
          const described = registry().describe(id)
          if (described === undefined) throw Object.assign(new Error('There is no storage provider called ' + id), { code: 'bot/not-found' })
          // A provider whose folder is only known while it runs hands over a function.
          const folder = typeof described.revealPath === 'function' ? described.revealPath() : described.revealPath
          if (typeof folder !== 'string' || !existsSync(folder)) {
            throw Object.assign(new Error(described.name + ' has no folder to open yet'), { code: 'bot/refused' })
          }
          if (!openFolder(folder)) throw Object.assign(new Error('The file manager did not open'), { code: 'bot/refused' })
          return json({ ok: true, value: { opened: folder } })
        }
        if (action === 'smart') {
          const prefs = writeStoragePrefs(rt.home, { smartClean: body?.on === true })
          return json({ ok: true, value: { prefs } })
        }
        return json({ ok: false, error: { code: 'bot/invalid', message: 'Unknown storage action: ' + action } })
      } catch (error) {
        return failed(error)
      }
    },
  }), 'ds-bot: storage route')

  // The smart-clean switch, honoured once per start: only the providers that declare a sweep
  // are touched, and each decides for itself what is expired.
  ctx.effect(() => {
    if (readStoragePrefs(rt.home).smartClean !== true) return undefined
    const pass = setTimeout(() => {
      registry().sweep().then((done) => {
        if (done.length > 0) rt.warn?.('anbot: smart clean removed %s', done.map(item => item.name + ' ' + item.text).join(', '))
      }, (error) => {
        rt.warn?.('anbot: smart clean failed: %s', error?.message ?? error)
      })
    }, 60_000)
    return () => clearTimeout(pass)
  }, 'ds-bot: storage smart clean')
}
