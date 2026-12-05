# Dex page (client half)

The dex is a DSH main panel (`main` slot, key `dex`) that shows every Bot as a card wall
or a roster, with the chosen Bot in a detail column on the right. It reads only the four
host endpoints; it never computes a grade or writes evidence. The design is
`docs/plans/2026-12-03-evolution-and-grades.md` §6; the fields are the DexEntry,
BotDetail and Evidence shapes in `docs/design/data-contract.md`.

## Run it
```sh
cd ds-bot
npm run build                 # src/client -> client.js
node scripts/build-client.mjs --check
npm test                      # includes test/dex-model.test.js and test/dex-view.test.js
npm run lint
cd .. && DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```

## The four endpoints
The page calls them through `call()` in `src/client/api.js` with these payloads:

| endpoint | payload | answer |
|---|---|---|
| `dex-list` | `{ grade, shiny, evolvable, q }`; `grade` is `'all'` or `F`–`A`, `q` is the search text | `DexEntry[]` |
| `dex-detail` | `{ id }` | `BotDetail` |
| `dex-evidence` | `{ id, page }`; page starts at 1 | `Evidence[]`; an empty page means the end |
| `dex-remark` | `{ id, text }` | nothing |

The host is expected to apply `grade`, `evolvable` and `q` (names and remarks); the page
narrows `grade`, `shiny` and `evolvable` again locally, so a host that ignores one of them
still shows an honest list.

## How it is built
- **Model.** `src/client/dex-model.js` normalizes each answer: two `dims` always exist, an
  absent grade is `F`, an absent window is 180 days, unknown tags/needs/evidence keys are
  dropped. `filterRows`, `gradeCounts`, `sortRoster` and `evidenceRowsOf` are pure.
- **Page.** `src/client/dex-view.js` loads the list on mount and on every filter change;
  the counts stay from the unfiltered answer. The chosen Bot's detail is cached per id and
  refreshed when selected. A filter that hides the chosen Bot falls back to the first
  visible one until it returns.
- **Down-drill.** A dimension button opens `dex-evidence` page 1; `Show more evidence` asks
  the next page and appends. Each record opens to its facts (source, outcome, completion,
  fit items, counts, difficulty, blind, prediction, reference).
- **Remark.** The only writable field. It posts `dex-remark` on blur or Enter, shows the
  new text at once, and rolls back with a note when the call fails.
- **No source, no picture.** Fields the host cannot fill yet are not drawn: no title,
  origin, form, shiny, evolve marker, quote, lineage or entry text. The form section says
  `Not yet` instead of inventing a form. A zero-sample F says it has no samples and prints
  the first stretch from `next`.
- **Selection.** The chosen Bot is shown only by the detail column. The card keeps
  `aria-pressed` for assistive tech but has no selected outline, border or fill; the
  roster row has no selected style either. `DEX_CSS` is asserted to carry no
  `[aria-pressed]`/`[aria-current]` rule for these two selectors.
- **Entry.** `src/client/side-entries.js` lists `Dex` between `Automation` and `Plugins`;
  rail and wide forms share the row. `index.js` registers the panel and its sheet. Opening
  a conversation clears the panel first (`leavePanel`), so a Bot click returns to chat.

## Verify
- `test/dex-model.test.js`: contract shaping, defaults, filters, counts, sorting, evidence
  facts, empty answers.
- `test/dex-view.test.js`: a fixed host through a stubbed `fetch`; cards, filters, search
  payloads, detail, zero-sample F, evidence pages, remark write and rollback, roster sort,
  and the no-selection-frame assertions on `DEX_CSS`.
- `test/sidebar-pyramid.test.js`: the entry sits between Automation and Plugins, opens the
  `dex` panel and is current while it is open.

## Pitfalls met
- **`client.js is the build of src/client` fails after a source edit.** Build again; the check compares byte for byte.
- **A duplicate i18n key breaks the build.** `{count} Bots` already existed; the dex block must not repeat it.
- **React does not see a jsdom input change set through `input.value`.** The test uses the prototype's setter, then dispatches `input`.
- **New hardcoded colors fail the style gate.** Use `--bt-*` tokens; `rgba(0,0,0, …)` is the only accepted literal.
- **A main-area panel does not leave when a conversation opens.** `openSession` clears it with `selectPanel(null)`.

## Not done in this half
The host half (`feat/93-dex-host`) brings the evidence log, grades and the read model. The
desktop run, the product-path seed and the screenshots wait for it: merge it, build, refresh
`app/node_modules/ds-bot`, start the app on a throwaway home with the mock model, run one
group goal to at least three passed tasks, then capture `docs/design/screenshots/dex/`
`app-dex-dark.png`, `app-dex-light.png`, `app-dex-en.png`, `app-dex-evidence.png`,
`app-dex-roster.png` and `proto-dex.png`.
