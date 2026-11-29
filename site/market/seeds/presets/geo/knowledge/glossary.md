---
title: "GEO glossary"
source_url: "market/seeds/presets/geo/knowledge/glossary.md"
dateModified: "2026-11-27"
owner: "geo"
authority: "reference"
---

# GEO glossary

## GEO

Generative Engine Optimization. The practice of making a site discoverable, retrievable, quotable and verifiable by AI answer engines, while keeping the human experience intact.

## AEO

Answer Engine Optimization. Often used interchangeably with GEO. Prefer "GEO" when the target is an AI answer engine; use "AEO" when the user uses it.

## AI answer engine

A system that retrieves web pages, synthesises an answer and may cite sources. Examples include chat assistants with web retrieval and search products with AI summaries.

## Citation

A visible link or named source in an AI answer. A citation is observed evidence, not a promise. Do not treat a crawl hit as a citation.

## Grounding

The process of tying an answer to retrieved sources. A grounded answer names the source and the date; an ungrounded answer is a guess.

## Content negotiation

Serving a different representation of the same resource at the same URL based on `Accept`. For AI-readable Markdown, the response should be `200`, `Content-Type: text/markdown`, and `Vary: Accept`.

## llms.txt

A proposed discovery file at `/llms.txt` that lists a site's key pages and descriptions for language models. It is not a standard and not a ranking guarantee. Measure it.

## ai.txt

A proposed file at `/.well-known/ai.txt` that states AI-related permissions, contact and usage. It is not a standard. Keep it accurate and dated.

## JSON-LD

Linked data encoded in a `<script type="application/ld+json">` block. It describes entities and relationships to search and answer engines.

## sameAs

A JSON-LD property that links an entity to other profiles of the same entity. It may only point to a real, controlled profile. A fake `sameAs` is worse than a missing one.

## Entity

A named thing: a person, organisation, product, place or concept. Answer engines use entities to decide what a page is about and whether it is trustworthy.

## Crawl budget

The amount of crawling a site receives. It is not a single number and not a promise. Watch status codes, response time, duplicate URLs and crawler-specific hits.

## Answer-first

A page structure that answers the main question in the first two or three sentences, then supports the answer with evidence and detail.

## Doorway page

A low-value page created mainly to capture a query and route visitors elsewhere. It is a spam pattern. Do not generate clusters of them.

## Cloaking

Showing different content to crawlers and users. It is a spam pattern. GEO does not require cloaking; content negotiation must preserve meaning.
