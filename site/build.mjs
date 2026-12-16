// Builds every site page into site/dist/ from source under site/.
// The version comes from app/package.json; nothing else defines it.
// Run: node site/build.mjs
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const site = dirname(fileURLToPath(import.meta.url))
const repo = resolve(site, '..')
const dist = join(site, 'dist')
const app = JSON.parse(readFileSync(join(repo, 'app', 'package.json'), 'utf8'))
const plugin = JSON.parse(readFileSync(join(repo, 'ds-bot', 'package.json'), 'utf8'))
const index = JSON.parse(readFileSync(join(site, 'market', 'index.json'), 'utf8'))
const version = app.version
const siteUrl = (process.env.SITE_URL ?? 'https://rml4791lol-lang.github.io/Anbot').replace(/\/+$/, '') + '/'
const indexUrl = siteUrl + 'index.json'
const updated = String(index.updated).slice(0, 10)
const landing = JSON.parse(readFileSync(join(site, 'landing', 'meta.json'), 'utf8'))
const landingDate = process.env.LANDING_DATE ?? landing.updated
const updatedIso = index.updated
const counts = Object.fromEntries(['preset', 'skill', 'mcp', 'plugin'].map(kind => [kind, index.items.filter(i => i.kind === kind).length]))
const count = index.items.length
const countText = ['preset', 'skill', 'mcp', 'plugin'].map(kind => `${counts[kind]} 个${kind === 'mcp' ? 'MCP' : { preset: '预设', skill: '技能', plugin: '插件' }[kind]}`).join('、')
const token = {
  __APP_VERSION__: version,
  __SITE_URL__: siteUrl,
  __INDEX_URL__: indexUrl,
  __INSTALL_CMD__: 'Create a Bot in Anbot and paste its configuration; skills under Settings → Tools → Capabilities; MCP under Settings → Connect; plugins under Settings → Plugins',
  __COUNT__: String(count),
  __COUNTS__: countText,
  __PRESET_COUNT__: String(counts.preset),
  __SKILL_COUNT__: String(counts.skill),
  __MCP_COUNT__: String(counts.mcp),
  __PLUGIN_COUNT__: String(counts.plugin),
  __ANBOT_VERSION__: plugin.version,
  __UPDATED__: updated,
  __LANDING_DATE__: landingDate,
  __UPDATED_ISO__: updatedIso,
  __ITEM_DATE_ISO__: updatedIso.slice(0, 10) + 'T00:00:00+08:00',
}

// Every failure below names the item or file it came from, so the build log
// points at the fix instead of at build.mjs.
function fail(message) {
  console.error(`site build failed: ${message}`)
  process.exit(1)
}

function checkIndex() {
  for (const key of ['schema', 'name', 'about', 'updated', 'indexUrl', 'install', 'kinds', 'trust', 'items']) {
    if (index[key] === undefined) fail(`index.json is missing "${key}"`)
  }
  if (!Array.isArray(index.items) || index.items.length === 0) fail('index.json has no items')
  const ids = new Set()
  for (const item of index.items) {
    const id = item.id ?? '(no id)'
    for (const key of ['id', 'kind', 'name', 'summary', 'trust']) {
      if (item[key] === undefined) fail(`item ${id} is missing "${key}"`)
    }
    if (ids.has(item.id)) fail(`duplicate item id ${id}`)
    ids.add(item.id)
    if (!index.kinds.some(kind => kind.id === item.kind)) fail(`item ${id} has unknown kind ${item.kind}`)
    if (!index.trust.some(trust => trust.id === item.trust)) fail(`item ${id} has unknown trust ${item.trust}`)
    // Only Anbot requirements are compared with the app version; DSH ranges are
    // the plugin's own constraint and cannot be checked here.
    const needs = String(item.requires ?? '').startsWith('Anbot') ? String(item.requires).match(/(\d+\.\d+\.\d+)/) : null
    if (needs && compareVersions(needs[1], version) > 0) {
      fail(`item ${id} requires Anbot ${needs[1]}, but this build is ${version}`)
    }
    if (item.source && !existsSync(join(repo, item.source))) fail(`item ${id} source ${item.source} does not exist`)
  }
}

function compareVersions(a, b) {
  const parts = value => String(value).split('.').map(Number)
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i += 1) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  }
  return 0
}

function fill(text) {
  return text.replace(/__[A-Z_]+__/g, match => token[match] ?? match)
}

function write(rel, text) {
  const path = join(dist, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, fill(text))
}

function copy(rel, from = join(site, rel)) {
  const path = join(dist, rel)
  mkdirSync(dirname(path), { recursive: true })
  cpSync(from, path, { recursive: true })
}

function copyTree(from, to) {
  mkdirSync(to, { recursive: true })
  cpSync(from, to, { recursive: true })
}

function buildMarket() {
  const page = readFileSync(join(site, 'market', 'page.html'), 'utf8')
  // The anbot plugin ships with the app, so its entry follows app/package.json too.
  const items = index.items.map(item => item.id === 'anbot-plugin' ? { ...item, version: plugin.version } : item)
  const published = { ...index, items, indexUrl, install: token.__INSTALL_CMD__ }
  const json = JSON.stringify(published, null, 2) + '\n'
  const kindLabel = Object.fromEntries(index.kinds.map(kind => [kind.id, kind.label]))
  const trustLabel = Object.fromEntries(index.trust.map(trust => [trust.id, trust.label]))
  const itemList = items.map((item, i) => ({
    '@type': 'ListItem',
    position: i + 1,
    item: {
      '@type': item.kind === 'mcp' || item.kind === 'plugin' ? 'SoftwareApplication' : 'CreativeWork',
      name: item.name,
      description: item.summary,
      identifier: item.id,
      ...(item.version && !['—', '内置'].includes(item.version) ? { version: item.version } : {}),
      ...(item.homepage ? { url: item.homepage } : {}),
      ...(item.kind === 'mcp' || item.kind === 'plugin'
        ? { applicationCategory: 'DeveloperApplication', operatingSystem: 'Windows, macOS, Linux' }
        : {}),
    },
  }))
  const jsonld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization', '@id': siteUrl + '#organization', name: 'Anbot',
        url: 'https://github.com/rml4791lol-lang/Anbot',
        logo: { '@type': 'ImageObject', url: siteUrl + 'assets/mascot-face.webp', width: 1024, height: 1024 },
        description: 'Anbot is an open-source, multi-agent workspace: a team of persistent Bots that works in your real folder.',
        sameAs: ['https://github.com/rml4791lol-lang/Anbot'],
        contactPoint: { '@type': 'ContactPoint', contactType: 'community', url: 'https://github.com/rml4791lol-lang/Anbot/issues' },
        areaServed: 'Worldwide',
      },
      {
        '@type': 'WebSite', '@id': siteUrl + '#website', url: siteUrl, name: index.name, alternateName: 'Anbot Market',
        description: `Anbot 的开源配置市场：预设、技能、MCP、插件四类条目，共 ${count} 条，读同一份 index.json；一支持久在线的多 Agent Bot 团队，在本机安装。`,
        inLanguage: 'zh-CN',
        publisher: { '@id': siteUrl + '#organization' },
        potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: siteUrl + '?q={search_term_string}' }, 'query-input': 'required name=search_term_string' },
        mainEntity: { '@id': siteUrl + '#itemlist' },
      },
      {
        '@type': 'WebPage', '@id': siteUrl + '#webpage', url: siteUrl,
        name: 'Anbot 配置市场 · 开源 Bot 团队的预设 / 技能 / MCP / 插件',
        description: `Anbot 的开源配置市场：预设、技能、MCP、插件四类条目，共 ${count} 条，读同一份 index.json；一支持久在线的多 Agent Bot 团队，在本机安装。`,
        isPartOf: { '@id': siteUrl + '#website' }, about: { '@id': siteUrl + '#anbot' },
        primaryImageOfPage: { '@type': 'ImageObject', url: siteUrl + 'assets/mascot.webp' },
        dateModified: updatedIso, inLanguage: 'zh-CN',
        author: { '@id': siteUrl + '#organization' }, publisher: { '@id': siteUrl + '#organization' },
      },
      {
        '@type': 'SoftwareApplication', '@id': siteUrl + '#anbot', name: 'Anbot', alternateName: [index.name, 'Anbot Market'],
        description: 'Anbot is an open-source, multi-agent workspace: a team of persistent Bots that works in your real folder.',
        applicationCategory: 'DeveloperApplication', operatingSystem: 'Windows, macOS, Linux',
        url: 'https://github.com/rml4791lol-lang/Anbot', codeRepository: 'https://github.com/rml4791lol-lang/Anbot',
        downloadUrl: 'https://github.com/rml4791lol-lang/Anbot/releases/latest',
        license: 'https://www.apache.org/licenses/LICENSE-2.0', isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        featureList: [
          'Open source under Apache 2.0', 'A team of persistent Bots, not one chat window',
          'Multi-agent group chats and shared memory', 'X-Ray plan and evidence view',
          'Checkpoints, takeover and return', 'Local-first workspace and data',
          'Presets, skills, MCP and plugins in one index',
        ],
        screenshot: siteUrl + 'assets/mascot.webp', image: siteUrl + 'assets/mascot.webp',
        dateModified: updatedIso, inLanguage: 'zh-CN',
        author: { '@id': siteUrl + '#organization' }, publisher: { '@id': siteUrl + '#organization' },
        sameAs: ['https://github.com/rml4791lol-lang/Anbot'],
      },
      { '@type': 'ItemList', '@id': siteUrl + '#itemlist', numberOfItems: count, itemListElement: itemList },
      {
        '@type': 'FAQPage', '@id': siteUrl + '#faq',
        mainEntity: [
          ['Anbot 是什么？', 'Anbot 是一个开源的多 Agent 工作台：一支持久在线的 Bot 团队，在你的真实工作区里干活。主 Bot 拆任务，专业 Bot 接活，团队共享记忆、群聊和同一个工作区。'],
          ['这个市场里有什么？', `${count} 条配置，${countText}；都读同一份 index.json，在本机安装。`],
          ['数据会上传吗？', '不会。团队、聊天、记忆、凭据和执行记录留在本机；模型请求只发给你配置的模型服务商。'],
          ['Anbot 开源吗？', '是，Apache 2.0。应用和插件代码开源；预设、技能和 MCP/插件索引可读、可换。'],
          ['和 Grok Bot、大厂 Agent 有什么区别？', 'Grok Bot 是付费云端的 Bot 团队；Anbot 开源、跑在你的真实工作区里，你可以接管。大厂 Agent 的运行时、模型和扩展面归厂商；Anbot 把代码、模型选择和扩展面保持开放。'],
        ].map(([question, answer]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } })),
      },
      {
        '@type': 'HowTo', '@id': siteUrl + '#how', name: '三步把配置装进 Anbot',
        description: '从索引到你的 Anbot：挑条目、按类型安装、核对结果。',
        step: [
          { '@type': 'HowToStep', position: 1, name: '挑条目', text: '按类型、用途或作者筛选；预设是配置，MCP 和插件会跑代码。' },
          { '@type': 'HowToStep', position: 2, name: '按类型安装', text: '预设：新建 Bot 粘贴角色与指令；技能：设置 → 工具 → 能力；MCP：设置 → 连接；插件：设置 → 插件。' },
          { '@type': 'HowToStep', position: 3, name: '核对结果', text: '装好后在 Bot 设置里确认已挂上；MCP 首次运行需要在设置里放行。' },
        ],
      },
    ],
  }
  const jsonldScript = `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>`
  const html = fill(page)
    .replaceAll('__ANBOT_INDEX__', JSON.stringify(published).replace(/</g, '\\u003c'))
    .replaceAll('__JSONLD__', jsonldScript)
  const out = join(dist, 'index.html')
  mkdirSync(dist, { recursive: true })
  writeFileSync(out, html)
  writeFileSync(join(dist, 'index.json'), json)
  copy('assets', join(site, 'market', 'assets'))
  console.log(`market: ${count} items (${kindLabel.preset} ${counts.preset} / ${kindLabel.skill} ${counts.skill} / ${kindLabel.mcp} ${counts.mcp} / ${kindLabel.plugin} ${counts.plugin}; trust ${trustLabel.verified} / ${trustLabel.community})`)
}

function buildMeta() {
  for (const file of ['facts.json', 'llms.txt', 'llms-full.txt', 'feed.xml', 'robots.txt', '.well-known/ai.txt', 'ai/summary.json', 'ai/faq.json', 'ai/service.json', '.nojekyll']) {
    write(file, readFileSync(join(site, 'meta', file), 'utf8'))
  }
  copy('assets/guides.css', join(site, 'meta', 'assets', 'guides.css'))
}

function buildStatic() {
  for (const dir of ['about', 'landing', 'vs', 'rebuild', 'mira-reuse']) copyTree(join(site, dir), join(dist, dir))
  // landing/meta.json only dates the landing page for the sitemap; it is not published.
  rmSync(join(dist, 'landing', 'meta.json'), { force: true })
}

function buildGenerators() {
  const env = { ...process.env, SITE_URL: siteUrl, APP_VERSION: version, BUILD_DATE: updated, LANDING_DATE: landingDate }
  for (const script of ['guides/guides-build.py', 'playbooks/playbooks-build.py']) {
    execFileSync(process.env.PYTHON ?? 'python3', [join(site, script)], { env, stdio: 'inherit' })
  }
  copy('guides/feed.xml', join(site, 'guides', 'feed.xml'))
}

function rewriteDist() {
  for (const file of walk(dist)) {
    if (!file.endsWith('.html') && !file.endsWith('.xml') && !file.endsWith('.txt') && !file.endsWith('.json')) continue
    const text = readFileSync(file, 'utf8')
    if (!text.includes('__')) continue
    const next = fill(text)
    if (next !== text) writeFileSync(file, next)
  }
}

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) yield* walk(path)
    else yield path
  }
}

// The publish step rsyncs --delete into gh-pages, so a build that lost its
// pages would remove the live ones. Refuse to hand over an incomplete site.
function checkDist() {
  for (const file of ['index.html', '.nojekyll', 'sitemap.xml']) {
    if (!existsSync(join(dist, file))) fail(`dist is missing ${file}`)
  }
  const countPages = dir => {
    if (!existsSync(join(dist, dir))) return 0
    return [...walk(join(dist, dir))].filter(file => file.endsWith('index.html')).length
  }
  const guides = countPages('guides')
  const playbooks = countPages('playbooks')
  if (guides < 30) fail(`dist has ${guides} guide pages; expected at least 30`)
  if (playbooks < 3000) fail(`dist has ${playbooks} playbook pages; expected at least 3000`)
}

checkIndex()
rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })
buildMarket()
buildMeta()
buildStatic()
buildGenerators()
rewriteDist()
checkDist()
console.log(`built ${version} → ${relative(repo, dist)}/ (${siteUrl})`)
