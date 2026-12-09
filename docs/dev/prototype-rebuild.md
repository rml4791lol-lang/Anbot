# Desktop prototype: rebuilt against main

The archived clickable prototype (`docs/design/desktop-prototype/desktop-prototype.html`) was
built on 2026-12-04 from a branch that carried the first dex page. The plugin has since taken
that design over — `sidebar.js` has the pyramid, the grade badge, the lead note and the account
seat from the host's own shared rules — so the prototype's sidebar patch stopped matching and the
build failed on its first step. Nothing was wrong with the prototype's own pages; the base it
patches had moved under it.

The fix keeps the prototype as the prototype and drops the duplication:

- `src/patches/sidebar.mjs` now only rewrites the column's imports for the prototype's bundle and
  checks the pieces the shell reads are still exported (`TeamSidebar`, `LeadBlock`, the host
  pyramid import, the tier label, the lead note line, the account seat). A future change to
  `sidebar.js` fails the build here with the name of the missing piece instead of shipping a
  stale column.
- `src/stubs/api.js` answers the dex page's four endpoints (`dex-list`, `dex-detail`,
  `dex-evidence`, `dex-remark`) from the demo team in `src/data.js`, in the shapes
  `ds-bot/src/client/dex-model.js` expects. Before this the dex page opened on "0 个 Bot" because
  the endpoints had no stand-in.
- `desktop-prototype.html` and the three overview sheets in `screenshots/` are regenerated.

## Run it

```sh
cd docs/design/desktop-prototype
node build.mjs                      # desktop-prototype.html, from the repo's ds-bot/
ANBOT_OUT=check.html node build.mjs # another copy; .build/check/ holds its intermediate files
```

The build needs the repo's `ds-bot/node_modules` (esbuild and react). The output is
deterministic: rebuilding an unchanged tree leaves `desktop-prototype.html` byte for byte the same.

## What to check

- Every address in the README's page table opens with no `pageerror` and no console error. A
  headless sweep over those pages at 1440×900 is the check the prototype's own README asks for;
  the pages render with demo data, not an empty state.
- The left column is the plugin's own: the tiers, the grade marks, the lead notes and the
  account menu come from `ds-bot/src/client/`, so a screenshot of the prototype and one of a bench
  should agree on it.
- The dex page lists the demo team (grades F–A) and its detail column opens a Bot; the
  screenshot sheets show what changed in the dex page since 2026-12-04.
- `node build.mjs` twice: the second run leaves the file unchanged.
