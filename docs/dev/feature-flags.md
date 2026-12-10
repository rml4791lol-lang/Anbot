# Feature flags (the `anbot:*` plugins)

Anbot's own features are plugin entries in the one Bot plugin runtime, registered from
`ds-bot/src/host/feature-plugins.js` (t232). Each one has an id of the form `anbot:<name>`, a
name in both languages and a one-line description, so it shows as its own row on the plugin
page. A feature is on unless the team or a Bot turned it off: code that belongs to the feature
asks `rt.featureEnabled(id)` on the host and `useFeature(id)` / `roster.plugins.features[id]`
on the client, and an id that was never registered reads as off (a module without a registry
entry cannot open itself).

The list is the registry, not a separate document: adding a feature adds a row there, and this
page's table follows it.

## The switches

Twenty-one today. `Default` is what a team that never touched the switch gets; `Per Bot` marks
the features whose row also has a switch on each Bot; `Tool prefixes` are the tools the runtime
hides from a Bot when that Bot has the feature off.

| Id | What it turns on | Default | Per Bot | Tool prefixes |
|---|---|---|---|---|
| `anbot:notify` | Tells you when a Bot replied or is waiting while the window is not in front | on | no | — |
| `anbot:details` | The details, X-Ray and browser panel of a Bot | on | no | — |
| `anbot:reply-view` | The one-line thinking bar under a reply | on | no | — |
| `anbot:star-map` | The star map of a conversation | on | no | — |
| `anbot:usage` | The usage page | on | no | — |
| `anbot:schedules` | Bots create and edit scheduled tasks | on | yes | `schedule_` |
| `anbot:workbench` | The workbench and its modules | on | no | — |
| `anbot:memory` | Bots remember, recall and forget; the memory library | on | yes | `bot_remember`, `bot_recall`, `bot_forget` |
| `anbot:memory-auto` | Session memory: `dsh-auto-memory` keeps what a Bot learns about the work in one folder, while who you are and what the team agreed stay in the Bot memory | **off** | no | — |
| `anbot:memory-tidy` | Tidies memory in the background | on | no | — |
| `anbot:context-compaction` | Condenses a long conversation in place, keeping your own messages word for word. Off, a long conversation moves to a fresh part instead, with the same handoff; pruning oversized tool results goes on either way | on | no | — |
| `anbot:skills` | The skills card in Bot settings | on | no | — |
| `anbot:skill-setup` | A Main Bot or manager sets the skills of another Bot | on | no | — |
| `anbot:self-repair` | Finds stuck or failing work and repairs it | on | no | — |
| `anbot:files` | The files page of the workspace | on | no | — |
| `anbot:connectors` | The connectors page | on | no | — |
| `anbot:team` | Bots create, remove and group Bots (listing and changing a Bot is unaffected) | on | yes | `create_bot`, `delete_bot`, `set_main_bot`, `create_group`, `update_group`, `delete_group`, `group_todo`, `post_to_group` |
| `anbot:dispatch` | Bots hand work to each other and answer it | on | yes | `delegate_work`, `ask_back`, `answer_work`, `cancel_work`, `note_bot`, `stop_bot` |
| `anbot:matters` | Lists hand-offs as matters with their state | on | no | — |
| `anbot:my-matters` | The 我的事项 panel in the right sidebar | on | no | — |
| `anbot:new-matter` | The + button and form for a new matter | on | no | — |

## Turning one off

**Where the user does it.** 设置 › 插件 lists every feature as its own row with a switch; a
feature with a per-Bot switch has that switch on the Bot's own settings page. A switched-off
feature's surface says 「…」插件已关闭，可以在 设置 › 插件 里打开, with a button straight to the
page, so a switch is never a dead end.

**What the two switches mean.** The team switch is `state.plugins.enabled[id]` and wins for
every Bot; the per-Bot switch is `state.plugins.offFor[id]` (a list of Bot ids) and only
silences that Bot. A tool in the feature's `toolPrefixes` is hidden from the Bot's tool list
while its switch is off, so the model is not offered a tool that would refuse it.

**From the API.** Both go through the plugin channel (`POST /api/bot`, see
`docs/design/data-contract.md`):

```js
// the team switch
await call('plugins-toggle', { id: 'anbot:memory-auto', enabled: false })
// one Bot only
await call('plugins-bot-toggle', { id: 'anbot:notify', botId: 'chief', enabled: false })
```

`plugins-list` returns the page's view, and every roster read carries
`plugins.features` (`{ 'anbot:xxx': true | false }`) for the client.

## The one that starts off

`anbot:memory-auto` is the only feature registered with `defaultEnabled: false`. On, the seven
upstream `memory_*` tools are masked from every Bot and routed to `dsh-auto-memory`; off, that
provider stays invisible and every memory entry goes to the Bot memory, exactly as before the
feature existed. The mask and the routing are one switch: a half-on state would either write
into a memory nobody reads or leave the upstream tools reachable beside ours.

## Verify

```sh
cd ds-bot
npm run build && node scripts/build-client.mjs --check
node --import ./test/harness-resolve.mjs --import ./test/drain.mjs --test --test-timeout=120000 \
  test/plugins-page.test.js test/bot-plugins.test.js test/memory-auto.test.js
npm run lint
```

`test/plugins-page.test.js` reads the registry: every feature has an id, a name in both languages
and a description, a per-Bot feature names at least one tool prefix, and a switch that is off
hides exactly those tools. `test/memory-auto.test.js` holds the off default and the mask that
goes with the routing. At the bench (`dev/bench.sh`), 设置 › 插件 is where a switch is flipped and
the surface it belongs to is reopened to see the 「已关闭」 line.
