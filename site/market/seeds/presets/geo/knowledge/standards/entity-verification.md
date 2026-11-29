---
title: "Entity verification policy"
source_url: "market/seeds/presets/geo/knowledge/standards/entity-verification.md"
dateModified: "2026-11-27"
owner: "geo"
authority: "canonical"
---

# Entity verification policy

An entity claim is only usable when the profile exists, is controlled by the user, and returns a valid page.

## Required evidence

| Field | Evidence |
|---|---|
| Entity name | official page or legal name |
| URL | `200` response |
| Ownership | user controls the account or the page |
| Type | organisation / person / product / website |
| Same entity | the page describes the same thing, not a namesake |

## `sameAs` rules

- Only add a URL after it returns `200` and the user confirms control.
- Do not infer a Wikidata QID.
- Do not use a Wikipedia page that is about another entity.
- Do not use a LinkedIn person page for an organisation.
- Do not use a Crunchbase profile that the user does not own.

## Gaps

A missing profile is a real gap. Record it as:

```
status: missing
action: create or claim
owner: user
```

Do not fill the gap with a guessed URL.

## Removal

If a `sameAs` URL returns `404`, redirects to an unrelated page, or the user loses control, remove it and record the date.
