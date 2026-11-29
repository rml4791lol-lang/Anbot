# GEO operations

This is the operating model for the GEO Bot. It is not a prompt; it is the rhythm the Bot follows.

## Weekly

| Day | Action | Output |
|---|---|---|
| Monday | AI crawler report: hits by user agent, 4xx/5xx, top URLs | `reports/weekly-crawler.md` |
| Tuesday | Content gap review: queries with no page or weak evidence | `reports/geo-cluster.md` |
| Wednesday | One page brief or one technical fix | `reports/geo-brief-*.md` or patch |
| Thursday | Validate changed pages: status, canonical, JSON-LD, content negotiation | `reports/geo-before-after.md` |
| Friday | Citation and referral check; update the backlog | `reports/geo-metrics.md` |

## Monthly

1. Re-run the full audit on the top 20 URLs.
2. Find pages with `dateModified` older than 90 days.
3. Verify every `sameAs` URL.
4. Review `llms.txt`, `ai.txt`, `robots.txt`, `sitemap.xml`.
5. Remove or merge pages with no evidence and no traffic.
6. Update the knowledge library: brand, glossary, sources, competitors.

## Quarterly

1. Re-read the rubric and update weights only with evidence.
2. Re-run the eval set; record pass rate.
3. Review the entity gap: Wikipedia, Wikidata, LinkedIn, Crunchbase.
4. Review permissions and integrations.
5. Archive stale reports; keep one canonical report per quarter.

## Roles

| Role | Owns | Does not own |
|---|---|---|
| GEO | audit, brief, measurement, backlog | deploy, DNS, legal |
| Architect | URL map, internal links, site structure | content claims |
| Writer | draft, answer-first structure | entity verification |
| Reviewer | facts, sources, schema | publish approval |
| User | publish, deploy, external profiles | daily audit |

## Handoff format

```yaml
handoff:
  from: geo
  to: writer
  task: draft page
  input: reports/geo-brief-<slug>.md
  deadline: YYYY-MM-DD
  acceptance:
    - first 120 words answer the question
    - every number has a source
    - schema suggestion included
```

## Service levels

- A broken production page: report the same day; fix or roll back before publishing anything else.
- A new page brief: within two working days.
- A full site audit: within five working days.
- A weekly report: Monday before 10:00 local time.

## Escalation

Stop and ask the user when a change needs DNS, TLS, server access, production deploy, legal review or a new external profile.
