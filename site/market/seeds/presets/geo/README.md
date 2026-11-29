# GEO Preset

A full, portable configuration for a Generative Engine Optimization Bot.

## Files

- `bot.yaml` — canonical human-editable config
- `preset.json` — machine-readable preset, includes the same `spec`
- `capability.json` — capability pack manifest
- `SKILL.md` — the GEO workflow the Bot follows
- `rubric.json` — the 100-point audit rubric
- `operations.md` — weekly/monthly/quarterly operating rhythm
- `knowledge/index.json` — document library manifest
- `knowledge/` — brand, glossary, queries, sources, competitors, templates and standards
- `evals/geo-evals.jsonl` — 10 acceptance cases
- `payload.json` — payload for the current `POST /api/bot` `create-bot` route

## What this Bot does

It makes a site easier for AI answer engines to discover, quote and verify:

- crawl and index checks
- `llms.txt`, `.well-known/ai.txt`, `ai/*.json`
- same-URL `Accept: text/markdown` content negotiation
- JSON-LD, `sameAs`, entity readiness
- question clusters, answer pages, comparison pages
- AI crawler log analysis and before/after reporting

It refuses fake entities, doorway page farms and cloaking.

## Document library

`knowledge/index.json` registers eight collections:

- `brand.md` — only verified product facts; unverified claims are marked
- `glossary.md` — GEO, AEO, citation, content negotiation, JSON-LD, `sameAs`
- `queries.jsonl` — target questions with intent, page and evidence status
- `sources.json` — official sources and the rules for using them
- `competitors.md` — comparison dimensions and evidence slots; no unverified claims
- `templates/` — page brief, audit report, weekly report
- `standards/` — no-cloaking, entity verification, content quality, measurement
- `../operations.md` — weekly/monthly/quarterly rhythm and handoffs

Retrieval is hybrid, topK 8, citation required, stale after 90 days. The library is read-only for the GEO Bot; writes go to `reports/`.

## Apply now

The current Anbot build has no `anbot` CLI. Use the GUI or the existing host route.

GUI:

1. New Bot
2. Name `GEO`, role `增长`
3. Copy `spec.prompt.instructions` from `bot.yaml`
4. Brief: `把站点做成 AI 可发现、可引用、可验证的答案源；用证据换流量，不用页海换抓取。`
5. Section `内容线`, avatar `Detective`

API (same-origin cookie auth required):

```sh
curl -sS http://127.0.0.1:49368/api/bot \
  -H 'Content-Type: application/json' \
  --data @market/seeds/presets/geo/payload.json
```

`payload.json` deliberately omits `model` and `effort` so the Bot uses the team default; the preset records `deepseek-v4.1-flash` and `medium` for environments that serve it.

## Target CLI contract

These commands are the contract this pack is written for; they are not implemented in the current build.

```sh
node -e "JSON.parse(require('fs').readFileSync('site/market/seeds/presets/geo/preset.json','utf8'))"
在 Anbot 里新建 Bot，粘贴 preset.json 的 name、role 和 spec.prompt.instructions
anbot bot create --preset geo --name GEO
anbot export geo -o geo-export.yaml
anbot diff -f market/seeds/presets/geo/bot.yaml
anbot apply -f market/seeds/presets/geo/bot.yaml
```

## Acceptance

- `bot.yaml` and `preset.json` parse.
- `payload.json` creates a Bot through `/api/bot` with the fields the current host supports.
- `rubric.json` scores a page and returns the top three blockers with evidence.
- `evals/geo-evals.jsonl` passes 10/10 in a dry run.
- No file contains a fake Wikipedia, Wikidata, LinkedIn or Crunchbase URL.

## Boundaries

- This preset does not carry memory, sessions or user data.
- Secrets are references (`secret://...`), never values.
- Production deploy, DNS and TLS changes require explicit approval.
- `llms.txt` and `ai.txt` are discovery experiments, not ranking guarantees.
