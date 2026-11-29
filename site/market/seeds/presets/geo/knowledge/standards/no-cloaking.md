---
title: "No-cloaking policy"
source_url: "market/seeds/presets/geo/knowledge/standards/no-cloaking.md"
dateModified: "2026-11-27"
owner: "geo"
authority: "canonical"
---

# No-cloaking policy

Cloaking is showing different meaning to a crawler and a human. It is prohibited.

## Allowed

- Same URL, same meaning, different format: HTML for a browser, Markdown for a client that sends `Accept: text/markdown`.
- A shorter Markdown rendering that keeps the same title, answer, sources, dates and links.
- A `Vary: Accept` header that tells caches the representation depends on `Accept`.

## Not allowed

- Hiding text from users but showing it to crawlers.
- Serving a page to an AI user agent that contradicts the human page.
- Redirecting an AI crawler to `/md/` while the canonical says another URL.
- Inserting facts in the Markdown that are absent from the HTML.
- Blocking a crawler and then claiming the page is optimized for it.

## Check

1. Fetch HTML as a browser.
2. Fetch the same URL with `Accept: text/markdown`.
3. Compare title, answer, sources, dates and links.
4. If meaning differs, stop and fix before publishing.
