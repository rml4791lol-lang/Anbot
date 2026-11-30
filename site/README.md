# Anbot site

Source for the pages served at <https://rml4791lol-lang.github.io/Anbot/>. One build
writes everything into `site/dist/`; `dist/` is never committed. The site workflow
publishes it to the `gh-pages` branch.

## Layout

| Path | What it is |
| --- | --- |
| `site/landing/` | The landing page: hand-written HTML, CSS and JS, plus the avatar engine and the art it loads |
| `site/market/` | The configuration market: `index.json` (data), `page.html` (template), `assets/`, `seeds/` |
| `site/guides/` | The guides generator and its data (`guides-data.py`), which write `dist/guides/` |
| `site/playbooks/` | The playbook generator and its data (`playbooks-data-*.py`), which write `dist/playbooks/` and the sitemap |
| `site/about/` | The about page |
| `site/landing/meta.json` | The landing page's last edit date, used for its sitemap entry |
| `site/meta/` | Root files: `llms.txt`, `llms-full.txt`, `facts.json`, `feed.xml`, `robots.txt`, `ai/`, `.well-known/`, `assets/guides.css` |
| `site/guides/feed.xml` | The guides RSS feed; the build fills in its URLs |
| `site/design/landing-ui/` | Archived design run for a landing restyle; not published |
| `site/build.mjs` | Runs everything, injects the version and the site URL, then checks the result |

Templates use `__TOKEN__` placeholders (`__APP_VERSION__`, `__SITE_URL__`, `__INDEX_URL__`,
`__COUNT__`, …). `build.mjs` fills them in every text file it writes, so no page carries a
hand-edited version, URL or count.

## Version

The version comes from `app/package.json` and nowhere else. The build writes it into the
landing page's `LATEST / vX` badge and release link, the about page and every guide and
playbook page (`releases/tag/vX`), and the ds-bot plugin entry's version in the market
index. A release that changes `app/package.json` refreshes the site without a source edit.

## Build and preview

Requires Node 20+ and Python 3.10+.

```sh
node site/build.mjs            # writes site/dist/
python3 -m http.server -d site/dist 8080   # open http://localhost:8080
```

`SITE_URL` changes the canonical URLs and the index address; the default is the GitHub
Pages address. `BUILD_DATE` pins the `lastmod` date of the generated pages (defaults to the
market index's `updated`), and `PYTHON` selects the interpreter.

The build runs from the repository root and reads `app/package.json`,
`ds-bot/package.json` and `site/market/index.json`, so a copy of `site/` on its own cannot
build.

## Checks

`build.mjs` fails, naming the item id, when

- `index.json` is missing a required field, or an item lacks `id`, `kind`, `name`, `summary`
  or `trust`, or repeats an id, or uses a `kind`/`trust` that `index.json` does not define;
- an item's `source` file does not exist;
- an item's `Anbot ≥ x.y.z` requirement is higher than the version being built.

To see the failure: remove one `site/market/seeds/presets/<id>.json` and run the build.

## Publish

`.github/workflows/site.yml` runs the build on a push to `main` that touches `site/**`, when the
Release workflow finishes, and on demand (also on a release published by hand). It syncs
`site/dist/` into a checkout of `gh-pages` and pushes a normal commit, so any publish can be
reverted. Nothing else needs to run by hand.

## Market seeds

`site/market/seeds/presets/` holds one file per preset the index lists. The fifteen shipped
presets are minimal: they carry the role, summary, instructions and character from the index.
`geo/` is the full example, with knowledge, evals and operations; it is not in the index.
