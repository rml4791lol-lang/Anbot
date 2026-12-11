// The left column's tier folds, in the real interface: the title row folds its group,
// the fold stays after a reload and after the bench restarts, and the column is no longer
// full of Bots. The bench team is one lead with fifteen professional Bots.
//
//   node dev/sidebar-tiers-shots.mjs <bench-name> <web-port> <out-dir>
//
// The bench must be running (dev/bench.sh <name> <web-port> <mock-port> start). The team
// is made through the api/bot channel, the bench is restarted with that team in its
// state.json, and the shots are taken with the system Chrome, whose profile keeps the
// fold across a browser restart.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const [name, webPort, outDir] = process.argv.slice(2)
if (!name || !webPort || !outDir) {
  console.error('usage: node dev/sidebar-tiers-shots.mjs <bench-name> <web-port> <out-dir>')
  process.exit(2)
}
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const ROOT = dirname(PLUGIN)
const HOME_DIR = join(ROOT, '.dsh-test-' + name)
const SHOTS = resolve(outDir)
const PROFILE = join(SHOTS, 'chrome-profile')
const CHROME = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
mkdirSync(SHOTS, { recursive: true })

const log = () => readFileSync(join(HOME_DIR, 'web.log'), 'utf8')
const loginUrl = () => {
  const found = log().match(new RegExp(`http://127\\.0\\.0\\.1:${webPort}/\\?token=[^\\s]+`))?.[0]
  if (!found) throw new Error('no login URL in .dsh-test-' + name + '/web.log')
  return found
}
const bench = (...args) => execFileSync('sh', [join(PLUGIN, 'dev/bench.sh'), name, webPort, process.env.MOCK_PORT ?? '9396', ...args], { cwd: PLUGIN, stdio: 'inherit' })

const sleep = ms => new Promise(done => setTimeout(done, ms))

async function open(browsers, page, url) {
  await page.goto(url)
  // The guide bubble sits over the column on a first start.
  const skip = page.locator('.bt-tour-skip')
  if (await skip.count()) await skip.click().catch(() => {})
  await page.locator('.bt-side').first().waitFor({ timeout: 60_000 })
  await sleep(1200)
}

const api = async (page, endpoint, payload) => {
  const result = await page.evaluate(([e, p]) => fetch('api/bot', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: e, payload: p }),
  }).then(r => r.json()), [endpoint, payload])
  if (!result.ok) throw new Error(`${endpoint}: ${result.error?.message}`)
  return result.value
}

// One lead with fifteen professional Bots under it: the column's worst case.
async function seed(page) {
  const state = await api(page, 'state', {})
  const existing = state.bots.find(bot => bot.name === 'Lead')
  const lead = existing ?? await api(page, 'create-bot', { name: 'Lead', role: 'Lead' })
  await api(page, 'set-main', { id: lead.id, main: true })
  const names = ['Writer', 'Editor', 'Analyst', 'Designer', 'Architect', 'Reviewer', 'Tester', 'Planner', 'Librarian', 'Translator', 'Illustrator', 'Strategist', 'Researcher', 'Auditor', 'Copywriter']
  for (const name of names) {
    if (state.bots.some(bot => bot.name === name)) continue
    await api(page, 'create-bot', { name, role: 'Specialist', managers: [lead.id] })
  }
  const after = await api(page, 'state', {})
  console.log(`team: ${after.bots.length} Bots, ${after.bots.filter(bot => bot.managers?.includes(lead.id)).length} under ${lead.name}`)
}

// The group of professional Bots, found by the rows it holds: the label is in the
// interface language, the count is not.
const groupWith = async (page, count) => {
  const titles = page.locator('.bt-tier-label')
  const rows = await titles.count()
  for (let index = 0; index < rows; index += 1) {
    const title = titles.nth(index)
    const text = (await title.innerText()).replace(/\s+/g, ' ').trim()
    console.log(`  group ${index}: ${text}`)
    if (text.endsWith(count)) return title
  }
  throw new Error(`no group holds ${count} rows`)
}
const shot = async (page, file) => {
  const path = join(SHOTS, file)
  await page.screenshot({ path })
  console.log(path)
}

// The column's edge, dragged open: on a narrow window the column floats over the chat.
async function openDrawer(page) {
  const grip = page.locator('.bt-leftcol-grip')
  const box = await grip.boundingBox()
  if (!box) throw new Error('no column grip')
  const y = Math.min(Math.max(box.y + 160, 80), 500)
  await page.mouse.move(box.x + box.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(box.x + 220, y, { steps: 14 })
  await page.mouse.up()
  await sleep(800)
}

const state = await (async () => {
  let context
  try {
    context = await chromium.launchPersistentContext(PROFILE, {
      executablePath: CHROME, headless: true, locale: 'en-US', viewport: { width: 1400, height: 900 },
    })
    const page = context.pages()[0] ?? await context.newPage()
    await open(context, page, loginUrl())
    await seed(page)
    await context.close()
    bench('stop')
    // The team stands in the bench's own state.json before the shots. The professional
    // Bots are Anbot-direct there, so the column draws them as their own group; the
    // host's cap only governs making a new one, not a team that was saved.
    const statePath = join(HOME_DIR, 'bot', 'state.json')
    const saved = JSON.parse(readFileSync(statePath, 'utf8'))
    for (const bot of Object.values(saved.bots ?? {})) delete bot.managers
    writeFileSync(statePath, JSON.stringify(saved))
    bench('start')
    return { ok: true }
  } catch (error) {
    await context?.close().catch(() => {})
    throw error
  }
})()
if (!state.ok) process.exit(1)

// The shots: the column as it stands, the fold, the reload, the narrow drawer, the
// restart and the fold opened again.
let context = await chromium.launchPersistentContext(PROFILE, {
  executablePath: CHROME, headless: true, locale: 'en-US', viewport: { width: 1400, height: 900 },
})
let page = context.pages()[0] ?? await context.newPage()
await open(context, page, loginUrl())
await page.locator('.bt-row[data-bot-id]').first().waitFor({ timeout: 60_000 })
await sleep(800)
await shot(page, '01-wide-expanded.png')

await (await groupWith(page, '15')).click()
await sleep(600)
await shot(page, '02-wide-pro-collapsed.png')

await page.reload()
await page.locator('.bt-side').first().waitFor({ timeout: 60_000 })
const skip = page.locator('.bt-tour-skip')
if (await skip.count()) await skip.click().catch(() => {})
await sleep(1500)
await shot(page, '03-wide-after-reload-collapsed.png')

await page.setViewportSize({ width: 520, height: 900 })
await sleep(1000)
await openDrawer(page)
await shot(page, '04-narrow-drawer-collapsed.png')

// The bench restarts and a new page opens: the fold is still there.
await context.close()
bench('stop')
bench('start')
context = await chromium.launchPersistentContext(PROFILE, {
  executablePath: CHROME, headless: true, locale: 'en-US', viewport: { width: 1400, height: 900 },
})
page = context.pages()[0] ?? await context.newPage()
await open(context, page, loginUrl())
await page.locator('.bt-row[data-bot-id]').first().waitFor({ timeout: 60_000 })
await sleep(800)
await shot(page, '05-wide-after-restart-collapsed.png')

await (await groupWith(page, '15')).click()
await sleep(600)
await shot(page, '06-wide-expanded-again.png')
await context.close()
console.log('done')
