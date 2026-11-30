---
title: "GEO measurement standard"
source_url: "market/seeds/presets/geo/knowledge/standards/measurement.md"
dateModified: "2026-11-27"
owner: "geo"
authority: "canonical"
---

# GEO measurement standard

## Separate four numbers

1. **Crawl**: requests by AI user agent, status codes, response time.
2. **Index**: pages discovered and indexed.
3. **Citation**: visible mentions or links in an AI answer.
4. **Referral**: sessions or conversions attributed to an AI source.

Never use one as a proxy for another. A crawl hit is not a citation.

## Minimum report

| Metric | Unit | Source | Window |
|---|---|---|---|
| AI crawler hits | requests | access log | weekly |
| 5xx rate | percent | access log | weekly |
| indexed pages | pages | search console | weekly |
| citations observed | count | manual log | weekly |
| AI referrals | sessions | analytics | weekly |
| conversions | count | analytics | weekly |

## Attribution

- Report before/after with dates.
- Keep a comparison window of equal length.
- State what changed besides GEO (release, campaign, seasonality).
- Do not claim causation from correlation.
- If a metric is missing, write `not measured`, not zero.

## Acceptance

A GEO change is accepted when:

- the audit score improves or a named blocker is closed
- the validation evidence is attached
- the metric window is stated
- no unverified entity or citation was added
