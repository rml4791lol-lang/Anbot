#!/usr/bin/env node
// Check that Anbot's feature switches really stop their feature, by driving a real
// browser against a running bench: five switches are turned off and on again, and
// what the host and the client do in each state is recorded.
//
//   node dev/switch-check.mjs [--bench switch-check] [--web-port 3170] [--out ../artifacts/switch-check]
//
// One screenshot per switch state and evidence.json land in the out directory. The
// login URL comes from the bench's web.log and is never printed.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { playwright, waitTeam } from './desktop-linux/lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(dirname(HERE))
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const TICK_MS = 30 * 60_000

const options = { bench: 'switch-check', webPort: 3170, out: join(ROOT, 'artifacts', 'switch-check'), mockPort: 8870, only: null }
for (let index = 2; index < process.argv.length; index += 2) {
  const key = String(process.argv[index] ?? '').replace(/^--/, '')
  const value = process.argv[index + 1]
  if (key === 'bench') options.bench = String(value)
  else if (key === 'web-port') options.webPort = Number(value)
  else if (key === 'mock-port') options.mockPort = Number(value)
  else if (key === 'out') options.out = resolve(String(value))
  else if (key === 'only') options.only = String(value)
}
const HOME_DIR = join(ROOT, `.dsh-test-${options.bench}`)
const MOCK_LOG = join(HOME_DIR, 'mock.jsonl')
mkdirSync(options.out, { recursive: true })

const FEATURES = {
  files: { id: 'anbot:files', names: ['文件与工作区', 'Files'] },
  notify: { id: 'anbot:notify', names: ['通知', 'Notifications'] },
  'memory-tidy': { id: 'anbot:memory-tidy', names: ['记忆整理', 'Memory tidy'] },
  'self-repair': { id: 'anbot:self-repair', names: ['自我修复', 'Self repair'] },
  'skill-setup': { id: 'anbot:skill-setup', names: ['技能按需配置', 'Skill setup between Bots'] },
  schedules: { id: 'anbot:schedules', names: ['定时任务', 'Scheduled tasks'] },
}

const evidence = {
  startedAt: new Date().toISOString(),
  bench: { name: options.bench, webPort: options.webPort, mockPort: options.mockPort, home: HOME_DIR },
  command: `node dev/switch-check.mjs --bench ${options.bench} --web-port ${options.webPort} --out ${options.out}`,
  switches: {},
  notes: [],
  errors: [],
}
const note = message => { evidence.notes.push(message); console.log(`note  ${message}`) }
const fail = (where, error) => {
  const message = `${where}: ${error?.message ?? error}`
  evidence.errors.push(message)
  console.log(`FAIL  ${message}`)
}
const sleep = ms => new Promise(done => setTimeout(done, ms))
const escapeRe = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const anyOf = values => new RegExp(`^(?:${values.map(escapeRe).join('|')})$`)

// What the host answered a tool call with, read from the Session log it keeps.
const toolResults = sessionId => {
  if (typeof sessionId !== 'string' || sessionId === '') return []
  const root = join(HOME_DIR, 'sessions')
  let file
  try {
    for (const workspace of readdirSync(root)) {
      const dir = join(root, workspace, sessionId.startsWith('session-') ? sessionId : `session-${sessionId}`)
      if (existsSync(dir)) {
        for (const name of readdirSync(dir)) if (name.endsWith('.jsonl.zstd')) file = join(dir, name)
      }
    }
  } catch { return [] }
  if (file === undefined) return []
  try {
    const text = zstdDecompressSync(readFileSync(file)).toString('utf8')
    return text.split('\n').filter(Boolean).map(line => {
      try { return JSON.parse(line) } catch { return undefined }
    }).filter(row => row?.type === 'tool/result').map(row => ({
      seq: row.seq,
      turn: row.data?.turn,
      text: String(row.data?.message?.content?.[0]?.text ?? ''),
    }))
  } catch { return [] }
}

const mockCalls = () => {
  try {
    return readFileSync(MOCK_LOG, 'utf8').split('\n').filter(Boolean).map(line => {
      try { return JSON.parse(line) } catch { return undefined }
    }).filter(entry => entry !== undefined && entry.messages !== undefined)
  } catch { return [] }
}
const tidyCalls = () => mockCalls().filter(call => String(call.last ?? '').startsWith('The entries:'))
// The result of a tool call rides in the next request to the model, so the mock's log
// holds what the host answered the Bot.
const selfRepairCalls = () => mockCalls().filter(call => String(call.last ?? '').startsWith('[Self-repair]'))

let browser
let page
const requests = []
let requestSeq = 0

const api = async (endpoint, payload = {}) => {
  const result = await page.evaluate(([e, p]) => fetch('api/bot', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: e, payload: p }),
  }).then(response => response.json()), [endpoint, payload])
  if (!result.ok) throw new Error(`${endpoint}: ${result.error?.message ?? 'failed'}`)
  return result.value
}

const shot = async name => {
  const path = join(options.out, `${name}.png`)
  await page.screenshot({ path })
  console.log(`shot  ${path}`)
  return path
}

const countRequests = (mark, endpoint) => requests.slice(mark).filter(entry => entry.endpoint === endpoint).length

const featureState = async id => {
  const view = await api('plugins-list')
  const plugin = (view?.plugins ?? []).find(entry => entry.id === id)
  return plugin === undefined
    ? { missing: true }
    : { desired: plugin.desired, enabled: plugin.enabled, active: plugin.active, status: plugin.status, name: plugin.name, zhName: plugin.locales?.zh?.name }
}

const featureNames = async id => {
  const view = await api('plugins-list')
  const plugin = (view?.plugins ?? []).find(entry => entry.id === id)
  if (plugin === undefined) return FEATURES[Object.keys(FEATURES).find(key => FEATURES[key].id === id)]?.names ?? []
  return [plugin.name, plugin.locales?.zh?.name].filter(name => typeof name === 'string' && name !== '')
}

const openSettings = async () => {
  if (await page.locator('.bt-settings').count() === 0) {
    await dismissTour()
    await page.locator('.bt-account').nth(1).click()
    await page.locator('.bt-settings').first().waitFor({ timeout: 20_000 })
    await page.waitForTimeout(700)
    await dismissTour()
  }
}

const openSettingsPage = async labels => {
  await openSettings()
  for (const label of labels) {
    const item = page.locator('.bt-settings-nav .bt-settings-item').filter({ hasText: new RegExp(`^${escapeRe(label)}$`) }).first()
    if (await item.count() > 0) {
      await item.click()
      await page.waitForTimeout(900)
      return true
    }
  }
  const loose = page.locator('.bt-settings-nav .bt-settings-item').filter({ hasText: labels[0] }).first()
  if (await loose.count() > 0) {
    await loose.click()
    await page.waitForTimeout(900)
    return true
  }
  return false
}

// The Settings page of the Team group holds the Scheduled tasks part.
const openTeamPage = async () => {
  await openSettings()
  await dismissTour()
  const item = page.locator('.bt-settings-nav .bt-settings-item').filter({ hasText: /^(团队|Team)/ }).first()
  if (await item.count() === 0) return false
  await item.click()
  await page.waitForTimeout(1400)
  await dismissTour()
  return true
}

// The first-run product tour covers the window; it has to go before any click.
const dismissTour = async () => {
  const layer = page.locator('.bt-tour-layer')
  if (await layer.count() === 0) return false
  const buttons = await layer.locator('button').evaluateAll(nodes => nodes.map(node => ({
    text: (node.textContent ?? '').trim().slice(0, 24), aria: node.getAttribute('aria-label'),
  })))
  note(`tour overlay buttons: ${JSON.stringify(buttons)}`)
  const skip = layer.locator('button').filter({ hasText: /^(跳过|关闭|完成|知道了|不再显示|Skip|Close|Done|Got it)$/ }).first()
  if (await skip.count() > 0) {
    await skip.click({ timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(900)
  } else {
    await page.keyboard.press('Escape')
    await page.waitForTimeout(700)
  }
  const left = await page.locator('.bt-tour-layer').count()
  note(`tour overlay after dismissal: ${left}`)
  return left === 0
}

const closeSettings = async () => {
  await page.keyboard.press('Escape')
  await page.locator('.bt-settings').first().waitFor({ state: 'detached', timeout: 8000 }).catch(() => {})
  await page.waitForTimeout(400)
}

// Turn a feature switch by clicking it on the Settings > Plugins page.
const setFeature = async (key, on) => {
  const feature = FEATURES[key]
  const before = await featureState(feature.id)
  const names = await featureNames(feature.id)
  const opened = await openSettingsPage(['Plugins', '插件'])
  let clicked = false
  let switchState = null
  if (opened) {
    const tile = page.locator('.bt-plg-tile').filter({ has: page.locator('.bt-plg-name', { hasText: anyOf(names.length > 0 ? names : feature.names) }) }).first()
    await tile.waitFor({ timeout: 20_000 }).catch(() => {})
    if (await tile.count() > 0) {
      const toggle = tile.locator('.bt-switch').first()
      switchState = await toggle.getAttribute('aria-checked')
      if ((switchState === 'true') !== on) {
        await toggle.click()
        clicked = true
        await page.waitForTimeout(1500)
        switchState = await toggle.getAttribute('aria-checked').catch(() => null)
      }
      if ((switchState === 'true') !== on) {
        await toggle.click().catch(() => {})
        clicked = true
        await page.waitForTimeout(1500)
        switchState = await toggle.getAttribute('aria-checked').catch(() => null)
      }
    }
  }
  const after = await featureState(feature.id)
  await closeSettings()
  return { key, id: feature.id, wanted: on, clicked, switchBefore: switchState, before, after }
}

const featureOffMarkers = async () => page.locator('.bt-feature-off').allTextContents()

const clickSideEntry = async labels => {
  for (const label of labels) {
    const byLabel = page.locator(`.bt-side-entry[aria-label="${label}"]`).first()
    if (await byLabel.count() > 0) {
      await byLabel.click()
      await page.waitForTimeout(900)
      return label
    }
    const byText = page.locator('.bt-side-entry').filter({ hasText: new RegExp(`^${escapeRe(label)}$`) }).first()
    if (await byText.count() > 0) {
      await byText.click()
      await page.waitForTimeout(900)
      return label
    }
  }
  return undefined
}

const openChat = async botId => {
  const tile = page.locator(`.bt-tile[data-bot-id="${botId}"], .bt-row[data-bot-id="${botId}"]`).first()
  await tile.waitFor({ timeout: 20_000 })
  await tile.click()
  await page.waitForTimeout(1500)
  // The composer of the chat that opened; a Bot that only takes Bot messages has none.
  await page.locator('[contenteditable="true"], textarea').last().waitFor({ timeout: 15_000 })
}

const send = async text => {
  const box = page.locator('[contenteditable="true"], textarea').last()
  await box.click()
  await page.keyboard.insertText(text)
  await page.waitForTimeout(150)
  await page.keyboard.press('Enter')
}

const bubbles = () => page.locator('.bt-bubble').count()
const waitForReply = async (before, timeout = 60_000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await bubbles() > before) return true
    await sleep(500)
  }
  return false
}
// A card that waits on the user leaves its tool result in the chat, and the mock
// counts that result as a step of the next script. Clear every card before a script.
const clearPendingCards = async () => {
  const state = await api('state', {})
  const cards = Object.entries(state.questions ?? {})
  for (const [sessionId, card] of cards) {
    const label = card.options?.[0]?.label
    await api('answer-question', {
      sessionId,
      questionId: card.id,
      answer: label === undefined ? { selected: [], custom: '好' } : { selected: [label], custom: '' },
    }).catch(error => fail('answer card', error))
  }
  if (cards.length > 0) await page.waitForTimeout(3000)
  return cards.length
}

const bodyText = () => page.evaluate(() => document.body.innerText)
const notifyCount = () => page.evaluate(() => window.__notifyCount ?? 0)
const notifyLog = () => page.evaluate(() => window.__notifyLog ?? [])

const waitFor = async (fn, timeout = 30_000, step = 500) => {
  const deadline = Date.now() + timeout
  for (;;) {
    if (await fn()) return true
    if (Date.now() > deadline) return false
    await sleep(step)
  }
}

// The host's memory tidy runs on a 30 minute timer from the web process start.
const webStartedAt = () => {
  try {
    const pid = readFileSync(join(HOME_DIR, 'web.pid'), 'utf8').trim()
    const out = execFileSync('ps', ['-p', pid, '-o', 'lstart='], { encoding: 'utf8' }).trim()
    const started = Date.parse(out)
    return Number.isFinite(started) ? started : Date.now()
  } catch { return Date.now() }
}
const nextTick = (after = Date.now(), minAheadMs = 0) => {
  const started = webStartedAt()
  const elapsed = after - started
  let periods = Math.floor(elapsed / TICK_MS) + 1
  let tick = started + periods * TICK_MS
  if (tick - after < minAheadMs) {
    periods += 1
    tick = started + periods * TICK_MS
  }
  return tick
}

// Each phase runs on its own; --only picks the ones to run.
const runPhase = async (name, fn) => {
  if (options.only !== null && !options.only.split(',').map(part => part.trim()).includes(name)) {
    note(`phase ${name} skipped`)
    return
  }
  try { await fn() } catch (error) { fail(name, error) }
}

const main = async () => {
  const log = readFileSync(join(HOME_DIR, 'web.log'), 'utf8')
  const login = log.match(new RegExp(`http://127\\.0\\.0\\.1:${options.webPort}/\\?token=[^\\s]+`))?.[0]
  if (!login) throw new Error('no login URL in the bench web.log')
  const { chromium } = playwright(join(ROOT, 'ds-bot'))
  browser = await chromium.launch({ executablePath: CHROME, headless: true })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  await page.addInitScript(() => {
    window.__notifyCount = 0
    window.__notifyLog = []
    const app = {
      notify: notice => {
        window.__notifyCount += 1
        window.__notifyLog.push({ title: notice?.title, body: notice?.body })
        return Promise.resolve()
      },
      setBadge: () => {},
      onOpenSession: () => () => {},
      notifyStatus: () => Promise.resolve('granted'),
    }
    try { Object.defineProperty(window, 'anbotApp', { value: app, configurable: true, writable: true }) } catch {}
    try { Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false }) } catch {}
    try { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }) } catch {}
    try { localStorage.setItem('anbot:notify', JSON.stringify({ enabled: true, muted: {} })) } catch {}
  })
  page.on('request', request => {
    if (!request.url().includes('api/bot')) return
    let body
    try { body = JSON.parse(request.postData() ?? '{}') } catch { body = undefined }
    requests.push({
      seq: ++requestSeq,
      at: new Date().toISOString(),
      method: request.method(),
      endpoint: body?.endpoint ?? request.url().split('?')[0].split('/').pop(),
      payloadKeys: body?.payload && typeof body.payload === 'object' ? Object.keys(body.payload) : [],
    })
  })
  await page.goto(login)
  await waitTeam(page)
  await page.waitForTimeout(1500)

  let state = await api('state', {})
  const mainBot = state.bots.find(bot => bot.id === state.mainBotId)
  if (!mainBot) throw new Error('no Main Bot on the team')
  if (!mainBot.model) {
    await openChat(mainBot.id)
    const card = page.locator('.bt-model-dock')
    if (await card.waitFor({ timeout: 20_000 }).then(() => true, () => false)) {
      await card.locator('.bt-model-choice-chips .bt-model-chip').first().click()
      await page.waitForTimeout(2500)
    }
    state = await api('state', {})
  }
  const mainId = state.mainBotId
  const mainModel = state.bots.find(bot => bot.id === mainId)?.model
  if (!state.bots.some(bot => bot.name === 'Writer')) await api('create-bot', { name: 'Writer', role: 'Writer' })
  state = await api('state', {})
  const writer = state.bots.find(bot => bot.name === 'Writer')
  if (!writer.model && mainModel) {
    await api('update-bot', { id: writer.id, model: mainModel })
    state = await api('state', {})
  }
  evidence.team = {
    mainBot: { id: mainId, name: state.bots.find(bot => bot.id === mainId)?.name, model: mainModel, sessionId: state.bots.find(bot => bot.id === mainId)?.sessionId },
    writer: { id: writer.id, name: writer.name, model: state.bots.find(bot => bot.id === writer.id)?.model },
  }
  console.log(`team  main=${evidence.team.mainBot.name} writer=${evidence.team.writer.name}`)

  // 1. anbot:files ------------------------------------------------------------
  await runPhase('files', async () => {
    await api('module-set', { id: 'files', on: true })
    const on = await setFeature('files', true)
    const mark = requests.length
    await clickSideEntry(['Workbench', '工作台'])
    const card = page.locator('.bt-wb-card').filter({ has: page.locator('h2', { hasText: /^(File library|文件)$/ }) }).first()
    if (await card.count() > 0) {
      const open = card.locator('button', { hasText: /^(Open|打开)$/ }).first()
      if (await open.count() > 0) {
        await open.click()
        await page.waitForTimeout(1500)
      } else {
        const turnOn = card.locator('button', { hasText: /^(Turn on|启用)$/ }).first()
        if (await turnOn.count() > 0) {
          await turnOn.click()
          await page.waitForTimeout(1800)
          const again = card.locator('button', { hasText: /^(Open|打开)$/ }).first()
          if (await again.count() > 0) { await again.click(); await page.waitForTimeout(1500) }
        }
      }
    }
    const onFiles = {
      ...on,
      filesTree: await page.locator('.bt-files').count(),
      featureOff: await featureOffMarkers(),
      foldersRequests: countRequests(mark, 'folders'),
    }
    onFiles.screenshot = await shot('anbot-files-on')
    const off = await setFeature('files', false)
    await waitFor(async () => (await page.locator('.bt-feature-off').count()) > 0, 20_000)
    await page.waitForTimeout(800)
    const offFiles = {
      ...off,
      filesTree: await page.locator('.bt-files').count(),
      featureOff: await featureOffMarkers(),
    }
    offFiles.screenshot = await shot('anbot-files-off')
    await setFeature('files', true)
    evidence.switches.files = { entry: 'The file library page of the workbench (module page module:files)', on: onFiles, off: offFiles }
    console.log(`files on tree=${onFiles.filesTree} offMarkers=${JSON.stringify(offFiles.featureOff)}`)
  })

  // 2. anbot:schedules ---------------------------------------------------------
  await runPhase('schedules', async () => {
    const on = await setFeature('schedules', true)
    const mark = requests.length
    const opened = await openTeamPage()
    const onSchedules = {
      ...on,
      teamPageOpened: opened,
      featureOff: await page.locator('[data-part="schedules"] .bt-feature-off').allTextContents(),
      featureOffAnywhere: await featureOffMarkers(),
      schedulesRequests: countRequests(mark, 'schedules'),
    }
    await page.locator('[data-part="schedules"]').scrollIntoViewIfNeeded().catch(() => {})
    await page.waitForTimeout(600)
    onSchedules.screenshot = await shot('schedules-on')
    const off = await setFeature('schedules', false)
    await waitFor(async () => (await page.locator('[data-part="schedules"] .bt-feature-off').count()) > 0, 20_000)
    await openTeamPage()
    await page.locator('[data-part="schedules"]').scrollIntoViewIfNeeded().catch(() => {})
    await page.waitForTimeout(800)
    const offSchedules = {
      ...off,
      featureOff: await page.locator('[data-part="schedules"] .bt-feature-off').allTextContents(),
      featureOffAnywhere: await featureOffMarkers(),
    }
    offSchedules.screenshot = await shot('schedules-off')
    await setFeature('schedules', true)
    // The left column's own Automation entry.
    await closeSettings()
    const sideOn = await clickSideEntry(['Automation', '自动化'])
    await page.waitForTimeout(1500)
    const sideOnShot = await shot('schedules-side-on')
    const sideOnText = (await bodyText()).slice(0, 1200)
    const sideOnMarkers = await featureOffMarkers()
    await setFeature('schedules', false)
    await page.waitForTimeout(800)
    const sideOff = await clickSideEntry(['Automation', '自动化'])
    await page.waitForTimeout(1500)
    const sideOffShot = await shot('schedules-side-off')
    const sideOffText = (await bodyText()).slice(0, 1200)
    const sideOffMarkers = await featureOffMarkers()
    await setFeature('schedules', true)
    evidence.switches.schedules = {
      entry: 'The Scheduled tasks page of Settings > Team, and the left column Automation entry',
      on: onSchedules,
      off: offSchedules,
      sideEntry: {
        label: sideOn ?? sideOff,
        on: { screenshot: sideOnShot, featureOff: sideOnMarkers, text: sideOnText },
        off: { screenshot: sideOffShot, featureOff: sideOffMarkers, text: sideOffText },
      },
    }
    console.log(`schedules on markers=${JSON.stringify(onSchedules.featureOff)} off markers=${JSON.stringify(offSchedules.featureOff)}`)
  })

  // 3. anbot:notify ------------------------------------------------------------
  await runPhase('notify', async () => {
    const on = await setFeature('notify', true)
    await openChat(mainId)
    const focusState = await page.evaluate(() => ({ hasFocus: document.hasFocus(), visibility: document.visibilityState }))
    const before = await notifyCount()
    const bubblesBefore = await bubbles()
    await send('依次\nask_user {"question":"通知测试","options":["好","不好"]}')
    const answered = await waitForReply(bubblesBefore, 60_000)
    let fired = await waitFor(async () => (await notifyCount()) > before, 30_000)
    let trigger = 'ask_user script'
    if (!fired) {
      const bubblesBefore2 = await bubbles()
      await send('卡片 1')
      await waitForReply(bubblesBefore2, 60_000)
      fired = await waitFor(async () => (await notifyCount()) > before, 30_000)
      trigger = 'card command'
    }
    const onNotify = { ...on, answered, trigger, focusState, notifyCount: await notifyCount(), fired, notifyLog: await notifyLog(), chat: (await bodyText()).slice(-900) }
    onNotify.screenshot = await shot('anbot-notify-on')
    // A card that waits on the user is the pending interaction the watcher watches.
    const stateNow = await api('state', {})
    const questionIds = Object.entries(stateNow.questions ?? {}).map(([sessionId, card]) => ({ sessionId, id: card.id }))
    onNotify.pendingCards = questionIds
    // Answer the card so the chat can take the next one.
    const questionSession = Object.keys(stateNow.questions ?? {})[0]
    const question = questionSession === undefined ? undefined : stateNow.questions[questionSession]
    if (question !== undefined) {
      const label = question.options?.[0]?.label
      await api('answer-question', {
        sessionId: questionSession,
        questionId: question.id,
        answer: label === undefined ? { selected: [], custom: '好' } : { selected: [label], custom: '' },
      }).catch(error => fail('notify answer', error))
    }
    await waitFor(async () => Object.keys((await api('state', {})).questions ?? {}).length === 0, 20_000)
    await page.waitForTimeout(3000)
    const off = await setFeature('notify', false)
    const countBefore = await notifyCount()
    const bubblesBefore2 = await bubbles()
    const pendingBefore = Object.keys((await api('state', {})).questions ?? {})
    await send('依次\nask_user {"question":"通知测试 2","options":["好","不好"]}')
    await waitForReply(bubblesBefore2, 60_000)
    await waitFor(async () => Object.keys((await api('state', {})).questions ?? {}).some(key => !pendingBefore.includes(key)), 30_000)
    await page.waitForTimeout(15_000)
    const pendingAfter = Object.keys((await api('state', {})).questions ?? {})
    const offNotify = {
      ...off,
      trigger,
      triggerCreated: pendingAfter.some(key => !pendingBefore.includes(key)),
      pendingBefore,
      pendingAfter,
      notifyCount: await notifyCount(),
      fired: (await notifyCount()) > countBefore,
      notifyLog: await notifyLog(),
      chat: (await bodyText()).slice(-900),
    }
    offNotify.screenshot = await shot('anbot-notify-off')
    await setFeature('notify', true)
    await clearPendingCards()
    evidence.switches.notify = {
      entry: 'The notification watcher: a card that waits on the user in a Main Bot chat, with the window not in front',
      on: onNotify,
      off: offNotify,
    }
    console.log(`notify on=${onNotify.notifyCount} off=${offNotify.notifyCount}`)
  })

  // 4. anbot:skill-setup ------------------------------------------------------
  await runPhase('skill-setup', async () => {
    // The tool only accepts a skill the Bot's own catalog holds.
    const catalog = (await api('state', {})).skillCatalog ?? []
    const skillName = catalog.find(entry => typeof entry?.name === 'string' && entry.name !== '')?.name
    if (skillName === undefined) throw new Error('no skill in the catalog')
    const on = await setFeature('skill-setup', true)
    await openChat(mainId)
    const cleared = await clearPendingCards()
    const script = `依次\nupdate_bot {"bot":"Writer","skills":[{"name":"${skillName}","purpose":"probe"}]}`
    const bubblesBefore = await bubbles()
    const resultsBefore = toolResults(evidence.team.mainBot.sessionId).length
    await send(script)
    await waitForReply(bubblesBefore, 90_000)
    await page.waitForTimeout(4000)
    const stateOn = await api('state', {})
    const writerOn = stateOn.bots.find(bot => bot.id === writer.id)
    const onSetup = {
      ...on,
      skillName,
      clearedCards: cleared,
      shortlist: writerOn?.skillShortlist ?? [],
      toolResult: toolResults(evidence.team.mainBot.sessionId).slice(resultsBefore),
      text: (await bodyText()).slice(-900),
    }
    onSetup.screenshot = await shot('anbot-skill-setup-on')
    const off = await setFeature('skill-setup', false)
    await openChat(mainId)
    const bubblesBefore2 = await bubbles()
    const resultsBefore2 = toolResults(evidence.team.mainBot.sessionId).length
    await send(`依次\nupdate_bot {"bot":"Writer","skills":[{"name":"${skillName}","purpose":"probe"}]}`)
    await waitForReply(bubblesBefore2, 90_000)
    await page.waitForTimeout(4000)
    const stateOff = await api('state', {})
    const writerOff = stateOff.bots.find(bot => bot.id === writer.id)
    const offSetup = {
      ...off,
      skillName,
      shortlist: writerOff?.skillShortlist ?? [],
      toolResult: toolResults(evidence.team.mainBot.sessionId).slice(resultsBefore2),
      text: (await bodyText()).slice(-900),
    }
    offSetup.screenshot = await shot('anbot-skill-setup-off')
    await setFeature('skill-setup', true)
    evidence.switches['skill-setup'] = {
      entry: 'The update_bot tool: a Main Bot setting the skills of another Bot',
      on: onSetup,
      off: offSetup,
    }
    console.log(`skill-setup on=${JSON.stringify(onSetup.shortlist)} off=${JSON.stringify(offSetup.shortlist)}`)
  })

  // 5. anbot:self-repair ------------------------------------------------------
  await runPhase('self-repair', async () => {
    const on = await setFeature('self-repair', true)
    await openChat(mainId)
    const repairBefore = selfRepairCalls().length
    const bubblesBefore = await bubbles()
    for (const line of ['这个功能关不掉', '还是关不掉']) {
      await send(line)
      await waitForReply(bubblesBefore, 60_000)
      await sleep(1500)
    }
    await sleep(80_000)
    const onRepair = {
      ...on,
      selfRepairCalls: selfRepairCalls().length - repairBefore,
      diagnostics: (await api('diagnostics-log', {})).split('\n').filter(line => line.includes('COMPLAINT')).length,
    }
    onRepair.screenshot = await shot('anbot-self-repair-on')
    const off = await setFeature('self-repair', false)
    const countBefore = selfRepairCalls().length
    const bubblesBefore2 = await bubbles()
    for (const line of ['怎么还是关不掉', '这个也关不上']) {
      await send(line)
      await waitForReply(bubblesBefore2, 60_000)
      await sleep(1500)
    }
    await sleep(90_000)
    const offRepair = {
      ...off,
      selfRepairCalls: selfRepairCalls().length - countBefore,
      diagnostics: (await api('diagnostics-log', {})).split('\n').filter(line => line.includes('COMPLAINT')).length,
    }
    offRepair.screenshot = await shot('anbot-self-repair-off')
    await setFeature('self-repair', true)
    evidence.switches['self-repair'] = {
      entry: 'The self-repair tick: two complaints from the user in a Bot chat, clustered and handed to Anbot',
      on: onRepair,
      off: offRepair,
    }
    console.log(`self-repair on=${onRepair.selfRepairCalls} off=${offRepair.selfRepairCalls}`)
  })

  // 6. anbot:memory-tidy ------------------------------------------------------
  await runPhase('memory-tidy', async () => {
    const started = webStartedAt()
    const on = await setFeature('memory-tidy', true)
    await setFeature('memory-tidy', false)
    // Nine entries in the Writer's own memory make its scope due for a tidy.
    await openChat(mainId)
    const bubblesBefore = await bubbles()
    for (let index = 0; index < 9; index += 1) {
      await send(`记住 switch-check 事实 ${index} 号`)
      await waitForReply(bubblesBefore + index, 60_000)
      await sleep(600)
    }
    const tidyBefore = tidyCalls().length
    const firstTick = nextTick(Date.now(), 5 * 60_000)
    note(`the memory tidy ticks at ${new Date(firstTick).toISOString()}; waiting with the switch off`)
    await sleep(Math.max(0, firstTick - Date.now()) + 90_000)
    const offTidy = { ...on, wanted: false, tidyCalls: tidyCalls().length - tidyBefore, tick: new Date(firstTick).toISOString() }
    offTidy.screenshot = await shot('anbot-memory-tidy-off')
    await setFeature('memory-tidy', true)
    const secondTick = nextTick()
    note(`the memory tidy ticks again at ${new Date(secondTick).toISOString()}; waiting with the switch on`)
    await sleep(Math.max(0, secondTick - Date.now()) + 90_000)
    const onTidy = { ...on, wanted: true, tidyCalls: tidyCalls().length - tidyBefore, tick: new Date(secondTick).toISOString() }
    onTidy.screenshot = await shot('anbot-memory-tidy-on')
    await setFeature('memory-tidy', true)
    evidence.switches['memory-tidy'] = {
      entry: 'The memory tidy tick: nine entries in a Bot\'s own memory, one model call per tidy',
      on: onTidy,
      off: offTidy,
      webStartedAt: new Date(started).toISOString(),
    }
    console.log(`memory-tidy off=${offTidy.tidyCalls} on=${onTidy.tidyCalls}`)
  })

  await browser.close()
  writeFileSync(join(options.out, `evidence${options.only === null ? '' : '-' + options.only.replace(/[^a-z0-9]+/gi, '-')}.json`), JSON.stringify(evidence, null, 2))
  console.log(`evidence written to ${join(options.out, 'evidence.json')}`)
}


await main().catch(async error => {
  fail('main', error)
  try { await browser?.close() } catch {}
  writeFileSync(join(options.out, 'evidence.json'), JSON.stringify(evidence, null, 2))
  process.exitCode = 1
})
