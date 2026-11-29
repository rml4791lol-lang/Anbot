import html, json, os, re, importlib.util
from pathlib import Path
from datetime import date

ROOT = Path(__file__).resolve().parents[1] / 'dist'
BASE = os.environ.get('SITE_URL', 'https://rml4791lol-lang.github.io/Anbot').rstrip('/')
SITE = BASE + '/'
def _version():
    # Standalone runs read the same file the build reads; APP_VERSION wins.
    if os.environ.get('APP_VERSION'):
        return os.environ['APP_VERSION']
    app = Path(__file__).resolve().parents[2] / 'app' / 'package.json'
    return json.loads(app.read_text())['version']

VERSION = _version()
DATE = os.environ.get('BUILD_DATE', '2026-11-27')
spec = importlib.util.spec_from_file_location('g', str(Path(__file__).resolve().parent / 'guides-data.py'))
g = importlib.util.module_from_spec(spec); spec.loader.exec_module(g)
def fill_version(value):
    # Copy text comes from the data file; {VERSION} lets it follow app/package.json.
    if isinstance(value, str):
        return value.replace('{VERSION}', VERSION)
    if isinstance(value, list):
        return [fill_version(v) for v in value]
    if isinstance(value, tuple):
        return tuple(fill_version(v) for v in value)
    if isinstance(value, dict):
        return {k: fill_version(v) for k, v in value.items()}
    return value

PAGES = fill_version(g.PAGES)
SLUGS = {p['slug'] for p in PAGES}

def inline(t):
    t = html.escape(t, quote=False)
    return re.sub(r'`([^`]+)`', r'<code>\1</code>', t)

def ul(items):
    return '<ul>' + ''.join(f'<li>{inline(x)}</li>' for x in items) + '</ul>'

def ol(items):
    return '<ol>' + ''.join(f'<li>{inline(x)}</li>' for x in items) + '</ol>'

def faq_html(faqs):
    return '<div class="faq">' + ''.join(f'<h3>{inline(q)}</h3><p>{inline(a)}</p>' for q,a in faqs) + '</div>'

def head(title, desc, canonical, schema, feed='../feed.xml'):
    return f'''<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)} · Anbot 指南</title>
<meta name="description" content="{html.escape(desc)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="author" content="Anbot">
<link rel="canonical" href="{canonical}">
<link rel="sitemap" type="application/xml" href="{BASE}/sitemap.xml">
<link rel="alternate" hreflang="zh-CN" href="{canonical}">
<link rel="alternate" hreflang="x-default" href="{canonical}">
<link rel="alternate" type="application/rss+xml" title="Anbot 指南" href="{feed}">
<meta property="article:published_time" content="{DATE}">
<meta property="article:modified_time" content="{DATE}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Anbot 指南">
<meta property="og:title" content="{html.escape(title)}">
<meta property="og:description" content="{html.escape(desc)}">
<meta property="og:url" content="{canonical}">
<meta property="og:image" content="{BASE}/assets/mascot-face.webp">
<meta property="og:image:alt" content="Anbot 纸艺头像">
<meta name="twitter:card" content="summary">
<link rel="icon" href="{BASE}/assets/mascot-face.webp">
<link rel="stylesheet" href="../../assets/guides.css">
<script type="application/ld+json">{json.dumps(schema, ensure_ascii=False, separators=(',', ':'))}</script>
</head>'''

def site_head(root='../../'):
    return f'''<body>
<header class="site-head">
  <a class="brand" href="{root}"><img src="{root}assets/mascot-face.webp" alt="Anbot 头像"><span>Anbot 指南</span></a>
  <nav class="site-nav" aria-label="站点导航">
    <a href="{root}">配置市场</a>
    <a href="../">全部指南</a>
    <a href="https://github.com/rml4791lol-lang/Anbot">GitHub</a>
    <a href="https://github.com/rml4791lol-lang/Anbot/releases/tag/v{VERSION}">Release</a>
  </nav>
</header>'''

def footer(root='../../'):
    return f'''<footer>
  <span>Anbot · 开源多 Agent Bot 团队 · <a href="{root}">配置市场</a></span>
  <span><a href="https://github.com/rml4791lol-lang/Anbot/blob/main/LICENSE">Apache 2.0</a> · 内容更新 <time datetime="{DATE}">{DATE}</time></span>
</footer>
</body>
</html>'''

def schema_for(p):
    url = f'{BASE}/guides/{p["slug"]}/'
    org = f'{BASE}/#organization'
    website = f'{BASE}/#website'
    app = f'{BASE}/#anbot'
    graph = [
        {"@type":"Organization","@id":org,"name":"Anbot","url":"https://github.com/rml4791lol-lang/Anbot","logo":{"@type":"ImageObject","url":f"{BASE}/assets/mascot-face.webp"},"sameAs":["https://github.com/rml4791lol-lang/Anbot",SITE],"contactPoint":{"@type":"ContactPoint","contactType":"technical support","url":"https://github.com/rml4791lol-lang/Anbot/issues"},"areaServed":"Worldwide"},
        {"@type":["SoftwareApplication","WebApplication"],"@id":app,"@id":app,"name":"Anbot","applicationCategory":"BusinessApplication","operatingSystem":"Windows, macOS, Linux, Android","softwareVersion":f"{VERSION}","isAccessibleForFree":True,"offers":{"@type":"Offer","price":"0","priceCurrency":"USD"},"license":"https://www.apache.org/licenses/LICENSE-2.0","downloadUrl":f"https://github.com/rml4791lol-lang/Anbot/releases/tag/v{VERSION}"},
        {"@type":"WebSite","@id":website,"url":SITE,"name":"Anbot 指南","inLanguage":"zh-CN","publisher":{"@id":org}},
        {"@type":"WebPage","@id":url+'#webpage',"url":url,"name":p['title'],"description":p['summary'],"isPartOf":{"@id":website},"about":{"@id":app},"inLanguage":"zh-CN","dateModified":DATE},
        {"@type":"Article","@id":url+'#article',"headline":p['title'],"description":p['summary'],"mainEntityOfPage":{"@id":url+'#webpage'},"author":{"@id":org},"publisher":{"@id":org},"datePublished":DATE,"dateModified":DATE,"inLanguage":"zh-CN","image":f"{BASE}/assets/mascot-face.webp"},
        {"@type":"FAQPage","@id":url+'#faq',"mainEntity":[{"@type":"Question","name":q,"acceptedAnswer":{"@type":"Answer","text":a}} for q,a in p['faqs']]},
        {"@type":"BreadcrumbList","@id":url+'#breadcrumbs',"itemListElement":[{"@type":"ListItem","position":1,"name":"Anbot","item":SITE},{"@type":"ListItem","position":2,"name":"指南","item":f"{BASE}/guides/"},{"@type":"ListItem","position":3,"name":p['h1'],"item":url}]},
    ]
    if p['category'] in ('使用场景','集成'):
        graph.append({"@type":"HowTo","@id":url+'#howto',"name":p['h1'],"description":p['summary'],"step":[{"@type":"HowToStep","position":i,"name":f"步骤 {i}","text":s.replace('`','')} for i,s in enumerate(p['steps'],1)]})
    return {"@context":"https://schema.org","@graph":graph}

def related(p):
    items = []
    for slug in p['related']:
        if slug not in SLUGS:
            raise SystemExit(f'missing related {slug} in {p["slug"]}')
        q = next(x for x in PAGES if x['slug']==slug)
        items.append(f'<a href="../{slug}/">{inline(q["h1"])}</a>')
    return '<div class="related">' + ''.join(items) + '</div>'

def write_page(p):
    url = f'{BASE}/guides/{p["slug"]}/'
    desc = (p['summary'] + ' Anbot 指南，含步骤、验收标准和限制。')[:160]
    page = f'''<!doctype html>
{head(p['title'], desc, url, schema_for(p))}
{site_head()}
<main>
  <div class="crumbs"><a href="../../">Anbot</a> / <a href="../">指南</a> / {html.escape(p['category'])}</div>
  <div class="eyebrow">{html.escape(p['category'])}</div>
  <h1>{inline(p['h1'])}</h1>
  <p class="lead">{inline(p['lead'])}</p>
  <p class="page-meta">本页是 30 篇指南中的 1 篇，基于 Anbot {VERSION}；下面给出 {len(p['steps'])} 个步骤、{len(p['accept'])} 条验收标准、{len(p['limits'])} 个限制。</p>
  <div class="answer"><strong>一句话答案：</strong>{inline(p['answer'])}</div>

  <section class="section">
    <h2>适合谁</h2>
    {ul(p['audience'])}
  </section>

  <section class="section">
    <h2>怎么做</h2>
    {ol(p['steps'])}
  </section>

  <section class="section">
    <h2>验收标准</h2>
    {ul(p['accept'])}
  </section>

  <section class="section">
    <h2>边界与限制</h2>
    {ul(p['limits'])}
  </section>

  <section class="section">
    <h2>常见问题</h2>
    {faq_html(p['faqs'])}
  </section>

  <section class="section">
    <h2>继续看</h2>
    {related(p)}
  </section>
</main>
<p class="about-link"><a href="../team-onboarding/">关于 Anbot 团队与交接</a></p>
{footer()}
'''
    out = ROOT / 'guides' / p['slug'] / 'index.html'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page)

for p in PAGES:
    write_page(p)

# hub
cats = ['使用场景','集成','对比','问答']
cat_desc = {'使用场景':'真实任务，拆步骤、给验收、写清限制。','集成':'把 GitHub、Notion、Linear、Figma、邮箱和 MCP 接进团队。','对比':'和 Grok Bot、大厂 Agent、单 Agent、Claude Code 直接对比。','问答':'关于开源、免费、数据、平台、模型、安全和上手的短答案。'}
hub_cards = []
for c in cats:
    cards = ''.join(f'<a class="card" href="./{p["slug"]}/"><strong>{inline(p["h1"])}</strong><span>{inline(p["summary"])}</span></a>' for p in PAGES if p['category']==c)
    hub_cards.append(f'<section class="category" id="{c}"><div class="category-head"><h2>{c}</h2><span>{len([p for p in PAGES if p["category"]==c])} 篇</span></div><p class="lead">{cat_desc[c]}</p><div class="cards">{cards}</div></section>')
hub_url = f'{BASE}/guides/'
hub_schema = {"@context":"https://schema.org","@graph":[
    {"@type":"Organization","@id":f"{BASE}/#organization","name":"Anbot","url":"https://github.com/rml4791lol-lang/Anbot","logo":{"@type":"ImageObject","url":f"{BASE}/assets/mascot-face.webp"},"sameAs":["https://github.com/rml4791lol-lang/Anbot",SITE],"contactPoint":{"@type":"ContactPoint","contactType":"technical support","url":"https://github.com/rml4791lol-lang/Anbot/issues"},"areaServed":"Worldwide"},
    {"@type":["SoftwareApplication","WebApplication"],"@id":f"{BASE}/#anbot","name":"Anbot","applicationCategory":"BusinessApplication","operatingSystem":"Windows, macOS, Linux, Android","softwareVersion":f"{VERSION}","isAccessibleForFree":True,"offers":{"@type":"Offer","price":"0","priceCurrency":"USD"},"license":"https://www.apache.org/licenses/LICENSE-2.0","downloadUrl":f"https://github.com/rml4791lol-lang/Anbot/releases/tag/v{VERSION}"},
    {"@type":"WebSite","@id":f"{BASE}/#website","url":SITE,"name":"Anbot 指南","inLanguage":"zh-CN","publisher":{"@id":f"{BASE}/#organization"}},
    {"@type":"CollectionPage","@id":hub_url+'#webpage',"url":hub_url,"name":"Anbot 指南：30 个真实任务、集成与对比","description":"围绕 Anbot 的 30 个真实问题：任务场景、工具集成、产品对比和短问答。每页给步骤、验收标准和限制。","isPartOf":{"@id":f"{BASE}/#website"},"inLanguage":"zh-CN","dateModified":DATE,"hasPart":[{"@type":"WebPage","url":f"{BASE}/guides/{p['slug']}/","name":p['h1']} for p in PAGES]},
    {"@type":"ItemList","@id":hub_url+'#list',"itemListElement":[{"@type":"ListItem","position":i,"url":f"{BASE}/guides/{p['slug']}/","name":p['h1']} for i,p in enumerate(PAGES,1)]},
    {"@type":"Article","@id":hub_url+'#article',"headline":"Anbot 指南：30 个真实任务、集成与对比","description":"围绕 Anbot 的 30 个真实问题：任务场景、工具集成、产品对比和短问答。每页给步骤、验收标准和限制。","mainEntityOfPage":{"@id":hub_url+'#webpage'},"author":{"@id":f"{BASE}/#organization"},"publisher":{"@id":f"{BASE}/#organization"},"datePublished":DATE,"dateModified":DATE,"inLanguage":"zh-CN","image":f"{BASE}/assets/mascot-face.webp"},
    {"@type":"FAQPage","@id":hub_url+'#faq',"mainEntity":[
        {"@type":"Question","name":"这些指南是官方文档吗？","acceptedAnswer":{"@type":"Answer","text":"它是 Anbot 的公开使用指南，按真实任务组织；产品能力和限制以仓库、Release 和界面为准。"}},
        {"@type":"Question","name":"Anbot 和 Grok Bot 一样吗？","acceptedAnswer":{"@type":"Answer","text":"都做常驻 Bot 团队，但 Anbot 走开源、本地工作区和可接管；Grok Bot 更偏托管 beta。"}},
        {"@type":"Question","name":"30 篇之后还会增加吗？","acceptedAnswer":{"@type":"Answer","text":"会。先看这批页面 7 天内的抓取、索引和引用数据，再按真实问题扩量；不会先堆几百个空模板。"}}
    ]},
    {"@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Anbot","item":SITE},{"@type":"ListItem","position":2,"name":"指南","item":hub_url}]}
]}
hub = f'''<!doctype html>
{head('Anbot 指南：30 个真实任务、集成与对比', '围绕 Anbot 的 30 个真实问题：任务场景、工具集成、产品对比和短问答。每页给步骤、验收标准和限制。', hub_url, hub_schema, feed='./feed.xml').replace('../../assets/guides.css','../assets/guides.css')}
{site_head('../')}
<main>
  <div class="crumbs"><a href="../">Anbot</a> / 指南</div>
  <section class="hub-hero">
    <div class="eyebrow">Anbot 指南</div>
    <h1>Anbot 指南：30 个真实任务、<br>集成与对比</h1>
    <p class="lead">不是一个“功能介绍”。围绕 Anbot 的使用场景、工具集成、直接对比和常见问题，每页只回答一个具体问题：怎么做、怎么验收、哪里不行。</p>
    <div class="hub-count"><span class="pill">30 篇</span><span class="pill">中文</span><span class="pill">步骤 + 验收 + 限制</span><span class="pill">更新 <time datetime="{DATE}">{DATE}</time></span></div>
  </section>
  <section class="hub-notes" id="playbooks">
    <h2>需要更具体的版本？</h2>
    <p>同一个任务，不同团队规模、平台、数据位置和交付要求，步骤会不一样。我们把它拆成了 <strong>3,000 个场景页</strong>：100 个任务 × 30 个约束版本。</p>
    <p><a href="../playbooks/">进入 Anbot 场景库 →</a></p>
  </section>
  {''.join(hub_cards)}
  <section class="hub-notes">
    <h2>怎么读这 30 篇</h2>
    <ul>
      <li>先按任务找：会议、代码审查、长任务、内容、Office、浏览器、Issue、守夜、交接。</li>
      <li>再按接入找：GitHub、Notion、Linear、Figma、邮箱、MCP；每篇都写清权限和确认点。</li>
      <li>最后看对比和问答：和 Grok Bot、大厂 Agent、单 Agent、Claude Code 的边界，以及开源、免费、数据、平台、模型、安全。</li>
    </ul>
    <p>这 30 篇不是把同一个模板换 30 个标题。每篇都有具体的适合谁、怎么做、验收标准和边界；做不到的地方会直接写出来。</p>
  </section>
  <section class="section hub-faq">
    <h2>常见问题</h2>
    <div class="faq">
      <h3>这些指南是官方文档吗？</h3>
      <p>它是 Anbot 的公开使用指南，按真实任务组织；产品能力和限制以仓库、Release 和界面为准。</p>
      <h3>Anbot 和 Grok Bot 一样吗？</h3>
      <p>都做常驻 Bot 团队，但 Anbot 走开源、本地工作区和可接管；Grok Bot 更偏托管 beta。具体对比看 <a href="./vs-grok-bot/">vs Grok Bot</a>。</p>
      <h3>30 篇之后还会增加吗？</h3>
      <p>会。先看这批页面 7 天内的抓取、索引和引用数据，再按真实问题扩量；不会先堆几百个空模板。</p>
    </div>
  </section>
</main>
{footer('../')}
'''
(ROOT / 'guides' / 'index.html').write_text(hub)
print('pages', len(PAGES), 'hub written')
