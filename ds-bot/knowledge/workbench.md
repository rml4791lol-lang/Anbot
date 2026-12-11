# Workbench and module pages

The workbench is one fixed entry in the left column. Its first screen is what is
running (`matters.js`): background tasks grouped by the folder they work in, with
the same in-progress count as the composer's task line. The module card wall is
one step in from a Modules control: one card per module, each with its own
miniature. A module that has a provider also has a page of its own. Modules never
add entries to the column (design note §11,
`docs/plans/2026-12-03-evolution-and-grades.md`; prototype
`docs/design/desktop-prototype/src/workbench.js`; issue #219).

## What exists

- `ds-bot/src/features/workbench/host/modules.js`: the module declarations (`MODULES`), the one saved
  record per module (`state.modules[id] = { on, bots }`), the provider lines, and the
  `modules` / `module-set` endpoints. `module-set` refuses an unknown id, `on: true` on a
  module whose `plugin` is null, and a Bot id that is not in the roster. A write saves
  through the store and answers the whole list again. `desk` and `files` have providers.
- `ds-bot/src/features/workbench/client/workbench.js`: `WorkbenchPanel` opens `MattersView` first and
  `WorkbenchView` from Modules. `ModulePage`, the miniatures and `ModulePanel` stay.
  `MODULE_PAGE_IDS` is `desk`, `files`, `notes`, `sites` and `memory`. The file
  library is `files-page.js`; the publishing desk is `desk-page.js`.
- `ds-bot/src/features/matters/client/matters-model.js`: groups the roster's background tasks. It
  does not write a journal and it does not read `todo_write`.
- `ds-bot/src/features/sidebar/client/side-entries.js`: the workbench row comes first; a `module:<id>`
  panel counts as workbench through `panelForEntry`.
- `ds-bot/src/client/index.js`: registers `key: 'workbench'` and one `key: 'module:<id>'`
  per entry in `MODULE_PAGE_IDS`, each as a DSH `main` panel.

Five modules have a provider. `sites` (`builtin:sites`) opens the existing
`SitesView`. `notes` (`builtin:notes`) opens the knowledge base's `KnowledgeView`
in `knowledge.js` (see [unified-data-source](unified-data-source.md)). `files`
(`builtin:files`) opens the file library: the team folder and the working folders
the roster already names, as a tree, with an empty “not in place” list. `desk`
(`builtin:desk`) opens the publishing desk's three tabs (schedule, accounts,
data). Both pages use the prototype's shape and show only data the host has, so
a fresh team sees no folders beyond the team folder, no queued posts and no
connected account. `memory` stays the memory library.

Video, board, circle and home still have no tool: the card says so, has no
action, and no page is registered. A module page's “What the Bots did” and
“Settings · one record” blocks have no real source in this version, so both say
“Nothing yet.”; “Set one” opens the first Bot's chat and only appears when the
record names a Bot.

Module names, one-line descriptions and the “It will have” lists are the client's
`MODULE_TEXT`, keyed by the host's module id: English source in `workbench.js`, Chinese
in `ZH` and the five other locale files. The host serves only the declaration
(`id`, `plugin`), the record (`on`, `bots`) and a fact for the `line`; the client turns
that fact into words.

## Run and verify

```sh
cd ds-bot
npm run build                       # src/client → client.js
node scripts/build-client.mjs --check
node --import ./test/harness-resolve.mjs --import ./test/drain.mjs \
  --test test/modules.test.js test/workbench.test.js
npm run lint
```

The host tests use `createRuntime` and `fakeContext` on a temporary home. The client
tests bundle `workbench.js` with esbuild and render the views over a small React stand-in,
as `test/sidebar-pyramid.test.js` does; the panel fetch/toggle/unmount test renders
`WorkbenchPanel` and `ModulePanel` with real React 19 on jsdom.

For the real app: after `npm run build`, refresh the copy the app loads:

```sh
cd app
node --input-type=module -e "import { syncAnbotPackage } from './scripts/before-pack.mjs'; console.log(await syncAnbotPackage({ appDir: process.cwd() }))"
```

Then run on throwaway folders with the mock model, e.g.
`ANBOT_HOME=/tmp/wb/home ANBOT_SHELL_DATA=/tmp/wb/shell`, `MOCK_PORT=3911 node
ds-bot/dev/mock-llm.mjs`, `DEEPSEEK_BASE_URL=http://127.0.0.1:3911/v1`,
`DEEPSEEK_API_KEY=mock-key`, and drive the window over `--remote-debugging-port` the way
`app/scripts/shot.mjs` does. The walk: workbench entry → sites card “Turn on” → “Open” →
the sites view with both empty record blocks → crumb back → reload → sites still on.
Screenshots are in `docs/design/screenshots/workbench/`.

Host code changed, so also run the smoke bench in `ds-bot/` and stop it afterwards
(`AGENTS.md`, Commands).

## Pitfalls

- The dev app loads `app/node_modules/ds-bot`, not `ds-bot/`: sync it after every build.
- `client.js` is generated; rebuild it, never edit it.
- `ctx.layout.selectPanel(id)` throws when that main key is not registered. A module
  page may only be registered for a provider; selecting a null-provider module's key
  would fail.
- A plugin main panel stays until `selectPanel(null)`; opening a Bot or group from the
  workbench goes through the shell's `leavePanel`, so it returns to the chat.
- The prototype page had a global border-box; the client sheets do not, so the fixed-size
  padded boxes (shot, foot, mini rows) set `box-sizing: border-box` themselves.
- Corner radii are the UI standard's steps, not every value in the prototype CSS; the
  style-debt test fails on a new off-step value.
- A provider's line is a fact (`{ kind: 'sites', online }` or `{ kind: 'knowledge',
  count }`), not a sentence; the client formats it. With no fact it is `null` and the
  card omits the sentence; a fresh home has no sites, so the sites card shows no line
  until one exists. The knowledge base registers its notes at the first read, so its card
  has a count on a fresh home.
