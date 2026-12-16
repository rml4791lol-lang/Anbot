import html, json, os, re, importlib.util
from pathlib import Path
from collections import defaultdict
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

spec = importlib.util.spec_from_file_location('pb', str(Path(__file__).resolve().parent / 'playbooks-data.py'))
pb = importlib.util.module_from_spec(spec); spec.loader.exec_module(pb)
TASKS = pb.TASKS
CONTEXTS = pb.CONTEXTS
CTX_BY_SLUG = {c['slug']: c for c in CONTEXTS}

spec2 = importlib.util.spec_from_file_location('g', str(Path(__file__).resolve().parents[1] / 'guides' / 'guides-data.py'))
g = importlib.util.module_from_spec(spec2); spec2.loader.exec_module(g)
GUIDE_SLUGS = {p['slug'] for p in g.PAGES}

def esc(t):
    return html.escape(t, quote=False)

def inline(t):
    return re.sub(r'`([^`]+)`', r'<code>\1</code>', esc(t))

def ul(items):
    return '<ul>' + ''.join(f'<li>{inline(x)}</li>' for x in items) + '</ul>'

def ol(items):
    return '<ol>' + ''.join(f'<li>{inline(x)}</li>' for x in items) + '</ol>'

def faq_html(faqs):
    return '<div class="faq">' + ''.join(f'<h3>{inline(q)}</h3><p>{inline(a)}</p>' for q, a in faqs) + '</div>'

def org_schema():
    return {
        '@type': 'Organization', '@id': BASE + '/#organization', 'name': 'Anbot',
        'url': 'https://github.com/rml4791lol-lang/Anbot',
        'logo': {'@type': 'ImageObject', 'url': BASE + '/assets/mascot-face.webp'},
        'sameAs': ['https://github.com/rml4791lol-lang/Anbot', SITE],
        'contactPoint': {'@type': 'ContactPoint', 'contactType': 'technical support', 'url': 'https://github.com/rml4791lol-lang/Anbot/issues'},
        'areaServed': 'Worldwide',
    }

def app_schema():
    return {
        '@type': ['SoftwareApplication', 'WebApplication'], '@id': BASE + '/#anbot', 'name': 'Anbot',
        'applicationCategory': 'BusinessApplication', 'operatingSystem': 'Windows, macOS, Linux, Android',
        'softwareVersion': VERSION, 'isAccessibleForFree': True,
        'offers': {'@type': 'Offer', 'price': '0', 'priceCurrency': 'USD'},
        'license': 'https://www.apache.org/licenses/LICENSE-2.0',
        'downloadUrl': f'https://github.com/rml4791lol-lang/Anbot/releases/tag/v{VERSION}',
    }

def website_schema():
    return {'@type': 'WebSite', '@id': BASE + '/#website', 'url': SITE, 'name': 'Anbot 场景库', 'inLanguage': 'zh-CN', 'publisher': {'@id': BASE + '/#organization'}}

def breadcrumb(url, items):
    return {'@type': 'BreadcrumbList', '@id': url + '#breadcrumbs', 'itemListElement': [
        {'@type': 'ListItem', 'position': i, 'name': n, 'item': u} for i, (n, u) in enumerate(items, 1)
    ]}

def head(title, desc, url, schema, css, root, feed, ogtype='article'):
    return f'''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc[:160])}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="author" content="Anbot">
<link rel="canonical" href="{url}">
<link rel="sitemap" type="application/xml" href="{BASE}/sitemap.xml">
<link rel="alternate" hreflang="zh-CN" href="{url}">
<link rel="alternate" hreflang="x-default" href="{url}">
<link rel="alternate" type="application/rss+xml" title="Anbot 指南" href="{feed}">
<meta property="article:published_time" content="{DATE}">
<meta property="article:modified_time" content="{DATE}">
<meta property="og:type" content="{ogtype}">
<meta property="og:site_name" content="Anbot 场景库">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(desc[:160])}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{BASE}/assets/mascot-face.webp">
<meta property="og:image:alt" content="Anbot 纸艺头像">
<meta name="twitter:card" content="summary">
<link rel="icon" href="{BASE}/assets/mascot-face.webp">
<link rel="stylesheet" href="{css}">
<script type="application/ld+json">{json.dumps(schema, ensure_ascii=False, separators=(',', ':'))}</script>
</head>'''

def header(root, playbooks):
    return f'''<body>
<header class="site-head">
  <a class="brand" href="{root}"><img src="{root}assets/mascot-face.webp" alt="Anbot 头像"><span>Anbot 场景库</span></a>
  <nav class="site-nav" aria-label="站点导航">
    <a href="{root}">配置市场</a>
    <a href="{playbooks}">场景库</a>
    <a href="{root}guides/">指南</a>
    <a href="https://github.com/rml4791lol-lang/Anbot">GitHub</a>
  </nav>
</header>'''

def footer(root):
    return f'''<footer>
  <span>Anbot · 开源多 Agent Bot 团队 · <a href="{root}">配置市场</a></span>
  <span><a href="https://github.com/rml4791lol-lang/Anbot/blob/main/LICENSE">Apache 2.0</a> · 内容更新 <time datetime="{DATE}">{DATE}</time></span>
</footer>
</body>
</html>'''

def page_url(task, ctx):
    return f'{BASE}/playbooks/{task["slug"]}/{ctx["slug"]}/'

def task_url(task):
    return f'{BASE}/playbooks/{task["slug"]}/'

def page_schema(task, ctx):
    url = page_url(task, ctx)
    h1 = f'Anbot · {task["title"]}｜{ctx["label"]}版'
    desc = f'{task["summary"]} 在{ctx["label"]}场景下，给出步骤、验收和限制。'
    graph = [
        org_schema(), app_schema(), website_schema(),
        {'@type': 'WebPage', '@id': url + '#webpage', 'url': url, 'name': h1, 'description': desc,
         'isPartOf': {'@id': BASE + '/#website'}, 'about': {'@id': BASE + '/#anbot'}, 'inLanguage': 'zh-CN', 'dateModified': DATE},
        {'@type': 'Article', '@id': url + '#article', 'headline': h1, 'description': desc,
         'mainEntityOfPage': {'@id': url + '#webpage'}, 'author': {'@id': BASE + '/#organization'},
         'publisher': {'@id': BASE + '/#organization'}, 'datePublished': DATE, 'dateModified': DATE,
         'inLanguage': 'zh-CN', 'image': BASE + '/assets/mascot-face.webp'},
        {'@type': 'FAQPage', '@id': url + '#faq', 'mainEntity': [
            {'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': a}}
            for q, a in task['faqs'] + [ctx['faq']]
        ]},
        {'@type': 'HowTo', '@id': url + '#howto', 'name': h1, 'description': desc,
         'step': [{'@type': 'HowToStep', 'position': i, 'name': f'步骤 {i}', 'text': s.replace('`', '')}
                  for i, s in enumerate(task['steps'] + ctx['steps'], 1)]},
        breadcrumb(url, [('Anbot', SITE), ('场景库', BASE + '/playbooks/'), (task['title'], task_url(task)), (ctx['label'], url)]),
    ]
    return {'@context': 'https://schema.org', '@graph': graph}

def guide_links(task):
    out = []
    for slug in task.get('guides', []):
        if slug in GUIDE_SLUGS:
            out.append(f'<a href="../../../guides/{slug}/">{inline(next(p["h1"] for p in g.PAGES if p["slug"] == slug))}</a>')
    return '<div class="related">' + ''.join(out) + '</div>' if out else ''

def sibling_links(task, ctx):
    idx = CONTEXTS.index(ctx)
    picks = [CONTEXTS[(idx - 1) % len(CONTEXTS)], CONTEXTS[(idx + 1) % len(CONTEXTS)], CONTEXTS[(idx + 10) % len(CONTEXTS)]]
    seen = {ctx['slug']}
    links = []
    for c in picks:
        if c['slug'] in seen:
            continue
        seen.add(c['slug'])
        links.append(f'<a href="../{c["slug"]}/">{inline(c["label"])}版</a>')
    return '<div class="related">' + ''.join(links) + '</div>'

def write_page(task, ctx):
    url = page_url(task, ctx)
    title = f'Anbot · {task["title"]}｜{ctx["label"]}版'
    desc = f'{task["summary"]} 在{ctx["label"]}场景下，给出步骤、验收和限制。'
    h1 = title
    steps = task['steps'] + ctx['steps']
    accept = task['accept'] + [ctx['accept']]
    limits = task['limits'] + [ctx['limit']]
    faqs = task['faqs'] + [ctx['faq']]
    body = f'''{head(title, desc, url, page_schema(task, ctx), '../../../assets/guides.css', '../../../', '../../../feed.xml')}
{header('../../../', '../../')}
<main>
  <div class="crumbs"><a href="../../../">Anbot</a> / <a href="../../">场景库</a> / <a href="../">{esc(task['title'])}</a> / {esc(ctx['label'])}</div>
  <div class="eyebrow">{esc(task['category'])} · {esc(ctx['label'])}</div>
  <h1>{inline(h1)}</h1>
  <p class="lead">{inline(task['lead'])} {inline(ctx['sentence'])}</p>
  <p class="page-meta">本页是 3,000 个场景页中的 1 个，基于 Anbot {VERSION}；下面给出 {len(steps)} 个步骤、{len(accept)} 条验收标准、{len(limits)} 个限制。</p>
  <div class="answer"><strong>一句话答案：</strong>{inline(task['answer'])} 在{inline(ctx['label'])}下，先{inline(ctx['first'])}，再按验收表逐项确认。</div>

  <section class="section">
    <h2>适合谁</h2>
    {ul(task['audience'] + [ctx['audience']])}
  </section>

  <section class="section">
    <h2>怎么做</h2>
    {ol(steps)}
  </section>

  <section class="section">
    <h2>验收标准</h2>
    {ul(accept)}
  </section>

  <section class="section">
    <h2>边界与限制</h2>
    {ul(limits)}
  </section>

  <section class="section">
    <h2>常见问题</h2>
    {faq_html(faqs)}
  </section>

  <section class="section">
    <h2>继续看</h2>
    <p><a href="../">回到「{esc(task['title'])}」的 30 个场景版本</a></p>
    {sibling_links(task, ctx)}
    {guide_links(task)}
  </section>
</main>
<p class="about-link"><a href="../../../about/">关于 Anbot 团队与交接</a></p>
{footer('../../../')}
'''
    out = ROOT / 'playbooks' / task['slug'] / ctx['slug'] / 'index.html'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(body)

def task_hub_schema(task):
    url = task_url(task)
    h1 = f'Anbot · {task["title"]}：30 个场景版本'
    desc = f'{task["summary"]} 按一人公司、团队、平台、数据、工具和交付约束拆成 30 个版本。'
    return {'@context': 'https://schema.org', '@graph': [
        org_schema(), app_schema(), website_schema(),
        {'@type': 'CollectionPage', '@id': url + '#webpage', 'url': url, 'name': h1, 'description': desc,
         'isPartOf': {'@id': BASE + '/#website'}, 'inLanguage': 'zh-CN', 'dateModified': DATE,
         'hasPart': [{'@type': 'WebPage', 'url': page_url(task, c), 'name': f'{task["title"]}｜{c["label"]}版'} for c in CONTEXTS]},
        {'@type': 'ItemList', '@id': url + '#list', 'itemListElement': [
            {'@type': 'ListItem', 'position': i, 'url': page_url(task, c), 'name': f'{task["title"]}｜{c["label"]}版'}
            for i, c in enumerate(CONTEXTS, 1)]},
        {'@type': 'Article', '@id': url + '#article', 'headline': h1, 'description': desc,
         'mainEntityOfPage': {'@id': url + '#webpage'}, 'author': {'@id': BASE + '/#organization'},
         'publisher': {'@id': BASE + '/#organization'}, 'datePublished': DATE, 'dateModified': DATE,
         'inLanguage': 'zh-CN', 'image': BASE + '/assets/mascot-face.webp'},
        {'@type': 'FAQPage', '@id': url + '#faq', 'mainEntity': [
            {'@type': 'Question', 'name': '为什么要拆成 30 个版本？', 'acceptedAnswer': {'@type': 'Answer', 'text': '同一个任务在不同团队规模、平台、数据约束和交付要求下，步骤和验收不一样；拆开才能直接执行。'}},
            {'@type': 'Question', 'name': '这些页面是自动生成的吗？', 'acceptedAnswer': {'@type': 'Answer', 'text': '结构和索引由脚本生成，任务步骤、验收和限制来自统一的人工整理数据；每页仍要按实际环境验证。'}},
        ]},
        breadcrumb(url, [('Anbot', SITE), ('场景库', BASE + '/playbooks/'), (task['title'], url)]),
    ]}

def write_task_hub(task):
    url = task_url(task)
    title = f'Anbot · {task["title"]}：30 个场景版本'
    desc = f'{task["summary"]} 按一人公司、团队、平台、数据、工具和交付约束拆成 30 个版本。'
    cards = ''.join(
        f'<a class="card" href="./{c["slug"]}/"><strong>{esc(c["label"])}版</strong><span>{esc(c["sentence"])}</span></a>'
        for c in CONTEXTS
    )
    body = f'''{head(title, desc, url, task_hub_schema(task), '../../assets/guides.css', '../../', '../../feed.xml', 'website')}
{header('../../', '../')}
<main>
  <div class="crumbs"><a href="../../">Anbot</a> / <a href="../">场景库</a> / {esc(task['title'])}</div>
  <div class="eyebrow">{esc(task['category'])} · 30 个版本</div>
  <h1>{inline(title)}</h1>
  <p class="lead">{inline(task['lead'])}</p>
  <p class="page-meta">这个任务有 30 个场景版本，覆盖团队规模、平台、数据位置、预算、工具优先级和交付语言；每页都按同一套步骤/验收/限制结构写。</p>
  <div class="answer"><strong>一句话答案：</strong>{inline(task['answer'])} 先选一个最接近你当前约束的版本，跑通后再扩。</div>

  <section class="section">
    <h2>30 个版本</h2>
    <div class="cards">{cards}</div>
  </section>

  <section class="hub-notes">
    <h2>怎么选版本</h2>
    <ul>
      <li>先看团队规模和数据位置：一人公司、2–3 人、5–10 人、企业受控环境。</li>
      <li>再看平台和工具：macOS、Windows、Linux、Android、GitHub/Notion/Linear/Figma/邮箱/MCP。</li>
      <li>最后看交付：中文、英文、双语或合规审计；选一个版本先跑，不要同时开 30 个。</li>
    </ul>
  </section>

  <section class="section hub-faq">
    <h2>常见问题</h2>
    <div class="faq">
      <h3>为什么要拆成 30 个版本？</h3>
      <p>同一个任务在不同团队规模、平台、数据约束和交付要求下，步骤和验收不一样；拆开才能直接执行。</p>
      <h3>这些页面是自动生成的吗？</h3>
      <p>结构和索引由脚本生成，任务步骤、验收和限制来自统一的人工整理数据；每页仍要按实际环境验证。</p>
    </div>
  </section>

  <section class="section">
    <h2>继续看</h2>
    <p><a href="../">回到 3,000 个场景页总览</a></p>
    <div class="related">
      <a href="../../guides/">Anbot 的 30 篇指南</a>
      <a href="../../guides/what-is-anbot/">What is Anbot</a>
      <a href="../../guides/start/">如何开始</a>
    </div>
  </section>
</main>
<p class="about-link"><a href="../../about/">关于 Anbot 团队与交接</a></p>
{footer('../../')}
'''
    out = ROOT / 'playbooks' / task['slug'] / 'index.html'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(body)

def master_schema():
    url = BASE + '/playbooks/'
    title = 'Anbot 场景库：3,000 个任务 × 约束组合'
    desc = '100 个真实任务，每个 30 个团队、平台、数据和交付约束版本；每页给步骤、验收标准和边界。'
    # The live master page carries a few decorations the other pages do not:
    # a per-node @context, the page URL on the app node and a name on the
    # Article. Keep them here so a rebuild does not strip the published page.
    ctx = {'@context': 'https://schema.org'}
    org = {**org_schema(), **ctx}
    app = {**app_schema(), 'url': url}
    site = {**website_schema(), **ctx}
    return {'@context': 'https://schema.org', '@graph': [
        org, app, site,
        {'@type': 'CollectionPage', '@id': url + '#webpage', 'url': url, 'name': title, 'description': desc,
         'isPartOf': {'@id': BASE + '/#website'}, 'inLanguage': 'zh-CN', 'dateModified': DATE,
         'hasPart': [{'@type': 'WebPage', 'url': task_url(t), 'name': t['title']} for t in TASKS]},
        {'@type': 'ItemList', '@id': url + '#list', 'itemListElement': [
            {'@type': 'ListItem', 'position': i, 'url': task_url(t), 'name': t['title']} for i, t in enumerate(TASKS, 1)]},
        {'@type': 'Article', '@id': url + '#article', 'headline': title, 'description': desc,
         'mainEntityOfPage': {'@id': url + '#webpage'}, 'author': {'@id': BASE + '/#organization'},
         'publisher': {'@id': BASE + '/#organization'}, 'datePublished': DATE, 'dateModified': DATE,
         'inLanguage': 'zh-CN', 'image': BASE + '/assets/mascot-face.webp', **ctx, 'name': 'Anbot 场景库'},
        {'@type': 'FAQPage', '@id': url + '#faq',
         'mainEntity': [
            {'@type': 'Question', 'name': '为什么是 3,000 个页面？', 'acceptedAnswer': {'@type': 'Answer', 'text': '100 个真实任务 × 30 个约束版本；不是 3,000 个相同模板，每个任务有独立的步骤、验收和限制。'}},
            {'@type': 'Question', 'name': '这些页面会被搜索引擎当成重复内容吗？', 'acceptedAnswer': {'@type': 'Answer', 'text': '每页有独立标题、约束、步骤和 FAQ；但批量页面仍要观察索引质量，低质量组合会收敛，不追求无脑扩量。'}},
         ], **ctx},
        {**breadcrumb(url, [('Anbot', SITE), ('场景库', url)]), **ctx},
    ]}

def write_master():
    url = BASE + '/playbooks/'
    title = 'Anbot 场景库：3,000 个任务 × 约束组合'
    desc = '100 个真实任务，每个 30 个团队、平台、数据和交付约束版本；每页给步骤、验收标准和边界。'
    groups = defaultdict(list)
    for t in TASKS:
        groups[t['category']].append(t)
    sections = []
    for cat, items in groups.items():
        cards = ''.join(f'<a class="card" href="./{t["slug"]}/"><strong>{inline(t["title"])}</strong><span>{inline(t["summary"])}</span></a>' for t in items)
        sections.append(f'''<section class="category" id="{esc(cat)}"><div class="category-head"><h2>{esc(cat)}</h2><span>{len(items)} 个任务 · {len(items)*30} 页</span></div><div class="cards">{cards}</div></section>''')
    body = f'''{head(title, desc, url, master_schema(), '../assets/guides.css', '../', '../feed.xml', 'website')}
{header('../', './')}
<main>
  <div class="crumbs"><a href="../">Anbot</a> / 场景库</div>
  <section class="hub-hero">
    <div class="eyebrow">Anbot 场景库</div>
    <h1>Anbot 场景库：3,000 个<br>任务 × 约束组合</h1>
    <p class="lead">100 个真实任务，每个拆成 30 个版本：一人公司、团队规模、macOS/Windows/Linux/Android、本地/云模型、预算、GitHub/Notion/Linear/Figma/邮箱/MCP、中文/英文/双语、合规。每页只回答一个具体场景：怎么做、怎么验收、哪里不行。</p>
    <div class="hub-count"><span class="pill">3,000 个场景页</span><span class="pill">100 个任务</span><span class="pill">30 个约束</span><span class="pill">步骤 + 验收 + 限制</span></div>
  </section>

  {''.join(sections)}

  <section class="hub-notes">
    <h2>怎么读这 3,000 页</h2>
    <ul>
      <li>先选任务：10 个类别、100 个任务；不要从 3,000 个 URL 里随机翻。</li>
      <li>再选约束：团队规模、平台、数据位置、预算、工具优先级、交付语言。</li>
      <li>最后看验收：每页都有 5–6 个步骤、4–5 条验收、4–5 个限制；做不到的地方直接写。</li>
    </ul>
    <p>这不是 3,000 个空模板。每个任务有独立步骤和边界，每个约束会改变适合谁、怎么做、验收和限制；页面由结构化数据生成，事实和能力仍以仓库、Release 和界面为准。</p>
  </section>

  <section class="section hub-faq">
    <h2>常见问题</h2>
    <div class="faq">
      <h3>为什么是 3,000 个页面？</h3>
      <p>100 个真实任务 × 30 个约束版本。不是 3,000 个相同模板；每个任务有独立步骤、验收和限制。</p>
      <h3>这些页面会被当成重复内容吗？</h3>
      <p>每页有独立标题、约束、步骤和 FAQ；但批量页面仍要观察索引质量，低质量组合会收敛，不追求无脑扩量。</p>
      <h3>和 30 篇指南有什么区别？</h3>
      <p>指南是任务入口；场景库把同一任务按团队/平台/数据/工具/交付拆成可执行版本。先读指南，再选场景。</p>
    </div>
  </section>

  <section class="section">
    <h2>继续看</h2>
    <div class="related">
      <a href="../guides/">Anbot 30 篇指南</a>
      <a href="../guides/what-is-anbot/">What is Anbot</a>
      <a href="../guides/vs-big-tech-agents/">和大厂 Agent 对比</a>
    </div>
  </section>
</main>
<p class="about-link"><a href="../about/">关于 Anbot 团队与交接</a></p>
{footer('../')}
'''
    out = ROOT / 'playbooks' / 'index.html'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(body)

def write_sitemap():
    urls = [BASE + '/landing/', BASE + '/', BASE + '/vs/mira/', BASE + '/about/', BASE + '/guides/'] + [f'{BASE}/guides/{p["slug"]}/' for p in g.PAGES]
    urls += [BASE + '/playbooks/'] + [task_url(t) for t in TASKS]
    urls += [page_url(t, c) for t in TASKS for c in CONTEXTS]
    body = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    for u in urls:
        landing = u.endswith('/landing/')
        lastmod = os.environ.get('LANDING_DATE', DATE) if landing else DATE
        priority = '1.0' if landing else '0.8'
        body += f'  <url><loc>{u}</loc><lastmod>{lastmod}</lastmod><changefreq>weekly</changefreq><priority>{priority}</priority></url>\n'
    body += '</urlset>\n'
    (ROOT / 'sitemap.xml').write_text(body)
    return len(urls)

if __name__ == '__main__':
    for t in TASKS:
        write_task_hub(t)
        for c in CONTEXTS:
            write_page(t, c)
    write_master()
    n = write_sitemap()
    print('pages', len(TASKS) * len(CONTEXTS), 'task hubs', len(TASKS), 'sitemap urls', n)
