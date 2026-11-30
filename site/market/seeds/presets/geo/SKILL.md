# GEO Optimizer

Use this skill when the user asks about GEO, AEO, AI search visibility, AI crawler access, `llms.txt`, `ai.txt`, structured data, answer-engine citations, or a content cluster intended to be quoted by AI.

This skill is evidence-first. It does not promise a ranking, a citation, or a traffic number. It produces a measured change and a way to verify it.

## Inputs

Ask for, or discover:

- the site root and the repository path
- the URL or URL set to audit
- `robots.txt`, `sitemap.xml`, `llms.txt`, `.well-known/ai.txt`, `ai/*.json`
- server access logs with user agent and status
- Search Console or analytics export, read-only
- the target questions and the pages that should answer them
- brand facts and the external profiles the user actually controls

If a required input is missing, state what is missing and continue with the checks that do not need it.

## Outputs

1. `reports/geo-audit.json` — machine-readable score and gaps
2. `reports/geo-audit.md` — one page a human can act on
3. `reports/geo-backlog.md` — ranked fixes, each with evidence and effort
4. `reports/geo-brief-<slug>.md` — page briefs
5. `reports/geo-before-after.md` — validation and measurement

## Workflow

### 0. Confirm the target

Write one sentence: "This audit covers `<URL set>` and the decision is `<fix / publish / not publish>`."

Do not audit a whole domain when the user named one page. Do not audit a page when the user asked about crawl access.

### 1. Inventory

Record, for every target URL:

- final status after redirects
- canonical
- meta robots
- title and H1
- `dateModified`
- JSON-LD types
- internal inlinks
- whether the URL is in the sitemap

Use:

```sh
curl -sS -L -o /tmp/page.html -w '%{http_code} %{url_effective}\n' "$URL"
curl -sS -I "$URL"
curl -sS "$BASE/robots.txt" -o reports/robots.txt
curl -sS "$BASE/sitemap.xml" -o reports/sitemap.xml
curl -sS "$BASE/llms.txt" -o reports/llms.txt
curl -sS "$BASE/.well-known/ai.txt" -o reports/ai.txt
```

### 2. Audit

Run the installed GEO CLI if it is present. Use its own `--help` to confirm the command shape; do not guess flags.

```sh
command -v geo || true
geo --help || true
geo audit "$URL" --json > reports/geo-audit.json
```

If the CLI is unavailable, apply `rubric.json` manually and record each check as `0`, `1` or `2`. State that the score is manual.

The audit must cover:

- crawl and index: status, canonical, robots, sitemap, noindex
- discovery: `llms.txt`, `ai.txt`, `ai/*.json`, content negotiation
- structured data: parseable JSON-LD, correct type, real `sameAs`, real dates
- entity and trust: About, authors, sources, external profiles
- answerability: answer-first opening, question headings, definitions, comparisons, original evidence
- architecture: hub/spoke, internal links, no orphans, intent split
- freshness: `dateModified`, changelog, stale pages
- measurement: AI crawler hits by user agent, citations, referrals, before/after

### 3. Content negotiation check

The Markdown variant must be the same URL, not a redirect to `/md/`.

```sh
curl -sS -D /tmp/md.headers -o /tmp/page.md \
  -H 'Accept: text/markdown' "$URL"
grep -i '^content-type:' /tmp/md.headers
grep -i '^vary:' /tmp/md.headers
```

Pass only when:

- status is `200`
- `Content-Type` starts with `text/markdown`
- `Vary: Accept` is present
- the Markdown carries the same title, answer, sources and links as the HTML

If the HTML and Markdown differ in meaning, stop. That is cloaking, not GEO.

### 4. Structured data check

Extract JSON-LD and parse it:

```sh
python3 - <<'PY'
import json, re, pathlib
html = pathlib.Path('/tmp/page.html').read_text(encoding='utf-8')
blocks = re.findall(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', html, re.S | re.I)
for i, block in enumerate(blocks, 1):
    obj = json.loads(block)
    print(i, obj.get('@type'), obj.get('@id'))
PY
```

Then check:

- `Organization` has `name`, `url`, `logo`, `sameAs`
- `WebSite` has `url` and `name`
- article-like pages have `headline`, `datePublished`, `dateModified`, `author`
- FAQ pages only mark up questions that are visible on the page
- `sameAs` entries return `200` and belong to the user; otherwise remove them

Do not invent a Wikidata QID, a Wikipedia URL, a LinkedIn company page or a Crunchbase profile. A missing entity is a real gap; a fake entity is a defect.

### 5. Brief

A page brief contains:

- the exact question, in the user's words
- the one-sentence answer
- the evidence that makes this page different
- named entities and their relationship
- 3–8 supporting sections, each answering a sub-question
- internal links: one parent, two siblings, one next step
- schema type and required fields
- canonical, `dateModified`, author
- what this page will not cover

One page answers one question. If two pages would have the same answer and the same evidence, merge them.

### 6. Implement

Make the smallest change that closes the gap. Prefer, in order:

1. fix status, canonical, robots or sitemap
2. fix a broken discovery file
3. add or correct JSON-LD
4. add sources, dates, author and About links
5. rewrite the opening and headings
6. create a new page only when no existing page can answer the question

Never add hidden text, cloaking, doorway pages or auto-generated pages with no unique evidence.

### 7. Validate and measure

Re-run the audit and record:

- HTTP status and final URL
- canonical
- JSON-LD parse result
- `Content-Type` and `Vary` for Markdown
- internal links added
- before/after score

Then measure over a window the user agrees to:

- AI crawler hits by user agent, from access logs
- indexed pages and coverage
- citations or brand mentions observed
- referral sessions and conversions from AI sources

Report absolute numbers and dates. Do not attribute a traffic change to GEO without a comparison window and a control.

## Stop rules

Stop and ask when:

- the site would serve different meaning to crawlers and users
- the requested entity or `sameAs` cannot be verified
- the request is to generate hundreds of near-duplicate pages
- the change needs DNS, TLS, server or production access
- the claim is legal, medical or financial
- the user asks to fake a citation, ranking, traffic number or profile

## Handoff

- `architect`: information architecture, URL map, internal link graph
- `writer`: page brief to draft, answer-first structure
- `reviewer`: factual claims, sources, schema correctness
- `overall`: deploy, DNS, TLS, server logs

Return a short summary with the score, the top three blockers, and the next action. Attach the report files, not a paraphrase.
