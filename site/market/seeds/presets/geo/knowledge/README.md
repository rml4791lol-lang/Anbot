# GEO knowledge library

This library is the only source the GEO Bot may use for brand, entity, pricing and competitor facts. It is read-only for the Bot; findings go to `reports/`.

## Collections

| Collection | Path | Authority | Refresh |
|---|---|---|---|
| Brand facts | `brand.md` | canonical | on change |
| Glossary | `glossary.md` | reference | quarterly |
| Questions | `queries.jsonl` | working | weekly |
| Sources | `sources.json` | reference | monthly |
| Competitors | `competitors.md` | working | monthly |
| Templates | `templates/` | reference | on change |
| Standards | `standards/` | canonical | on change |
| Operations | `../operations.md` | canonical | on change |

## Add a document

1. Put it under the matching collection.
2. Add frontmatter:

```yaml
---
title: "..."
source_url: "https://..."
dateModified: "YYYY-MM-DD"
owner: "..."
authority: "canonical | reference | working"
---
```

3. Add the path to `index.json` if it is a new collection.
4. Run the checks:

```sh
python3 - <<'PY'
import json, yaml, pathlib
for p in pathlib.Path('market/seeds/presets/geo/knowledge').rglob('*.md'):
    text = p.read_text(encoding='utf-8')
    assert text.startswith('---'), p
    fm = yaml.safe_load(text.split('---', 2)[1])
    for key in ['title', 'source_url', 'dateModified', 'owner', 'authority']:
        assert fm.get(key), (p, key)
print('frontmatter OK')
PY
```

5. Re-run the eval set before changing the Bot.

## Retrieval rules

- Only `canonical` and `reference` documents can support a factual claim.
- `working` documents are leads, not evidence.
- A document with no `source_url` or `dateModified` is not retrievable.
- Secrets, tokens, cookies and personal data are rejected at ingestion.
- Stale after 90 days: mark `stale: true`, do not silently use.

## What not to put here

- session transcripts
- memory files
- API keys
- customer personal data
- unverified competitor claims
- drafts that have not passed review
