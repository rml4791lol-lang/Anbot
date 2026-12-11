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

Twenty-two today. `Default` is what a team that never touched the switch gets; `Per Bot` marks
the features whose row also has a switch on each Bot; `Tool prefixes` are the tools the runtime
hides from a Bot when that Bot has the feature off.

| Id | What it turns on | Default | Per Bot | Tool prefixes |
|---|---|---|---|---|
| `anbot:notify` | Tells you when a Bot replied or is waiting while the window is not in front | on | no | — |
| `anbot:details` | The details, X-Ray and browser panel of a Bot | on | no | — |
| `anbot:reply-view` | The one-line thinking bar under a reply | on | no | — |
| `anbot:star-map` | The star map of a conversation | on | no | — |
| `anbot:usage` | The usage page | on | no | — |
| `anbot:insights` | Runtime insights: a line per turn and a digest per day of failures, stuck turns, the slowest turn and the fullest context | on | yes | — |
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
feature with a per-Bot switch has that switch on the plugin's own detail page, under
**Bot access**, where every Bot of the team gets its own row. A switched-off feature's
surface says 「…」插件已关闭，可以在 设置 › 插件 里打开, with a button straight to the page, so a
switch is never a dead end.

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

## The tool switches on a Bot

The per-Bot feature switch is coarse: it takes a whole feature's tools away. The per-Bot
**tool switch** is the fine one. The owner opens a Bot's own settings page and the
**Tools** card lists the tools the runtime registers, one switch each, grouped by the
feature that owns them. That list is the whole registered set, not what one turn is
offered: a turn offers the tools that Bot's Session holds at that moment.

| | |
|---|---|
| Scope | Anbot's own team tools (the ones the runtime registers) and DSH's own tools, one tool at a time |
| Default | Every tool is on |
| Saved | `bot.toolsOff`, the tool names this Bot must not use — a blacklist, like the other per-Bot switches. The list is written only while it holds a name, so a team that never touched the switch keeps its saved file as it was |
| Who may change it | The user only. The endpoints hang on the `POST /api/bot` channel and no Bot has a tool for them, and the token API rejects the field. The Remote method and the paired phone forward to the same channel behind DSH's own authentication, so they add no route around the switch: a Main Bot cannot change another Bot's tool switches |
| When it takes effect | At the next call, even in a turn that is already running, and the model is not offered the tool from the next request on. A tool call that is already running is not interrupted |
| A name that no longer exists | With a live Session the runtime can tell: the name closes no tool, the read does not fail and no other tool is opened. It is logged once, and it leaves the saved list the next time that Bot's switches are saved. Without a live Session the runtime cannot tell a removed tool from one of a Session that is not running, so the name stays as an off switch and the read marks it `unconfirmed`, which the card shows |

Turning a tool off takes it away in three places at once: the model is not offered it in
the request, the system prompt no longer teaches it, and a call to it is refused with the
reason that this Bot's tool switch closed it. A team tool lives in the Agent's own scope
and is unmounted from it; an inherited DSH tool is masked with `restrict()`. Turning the
switch back on gives the tool back.

The switch reaches a Session that runs work for that Bot as well. A workflow child is a
DSH subagent Session, composed from the starting Bot's preset, so without this it would
carry the very tools the Bot closed (#267). This DSH composes a request's tool
declarations after the prompt waterfall, and the child's own scope is not masked, so the
tool is still declared in a child's request and the model can still see it. What holds is
the other two: the `tool:<name>` guidance section is dropped, and the host refuses a call
to it — the same refusal a Bot's own Session gets, and the same for a child of that
child. A subagent the Bot did not start keeps its own tools.

```js
// one tool of one Bot
await call('bot-tool-toggle', { botId: 'chief', name: 'bash', enabled: false })
// every tool of that Bot back on
await call('bot-tools-reset', { botId: 'chief' })
// what that Bot may use
await call('bot-tools', { botId: 'chief' })
```

Two things the card does not cover, because they have their own switches: **connector**
tools (Bot details → Connectors) and **capability** tools (the Capabilities card on the
same page). A Bot that runs on a local agent route uses the CLI's own tools under the CLI's
own permission system, so the card says that instead of showing switches that would do
nothing.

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
  test/plugins-page.test.js test/bot-plugins.test.js test/memory-auto.test.js \
  test/bot-tool-switches.test.js test/bot-tool-switches-client.test.js
npm run lint
```

`test/plugins-page.test.js` reads the registry: every feature has an id, a name in both languages
and a description, a per-Bot feature names at least one tool prefix, and a switch that is off
hides exactly those tools. `test/memory-auto.test.js` holds the off default and the mask that
goes with the routing. `test/bot-tool-switches.test.js` holds the tool switch: a tool that is
off is hidden from the model and refused, turning it back on gives it back, another Bot keeps
it, and a name that no longer exists is reported by the read and dropped when that Bot's
switches are saved. `test/bot-tool-switches-client.test.js` holds the card. At the bench
(`dev/bench.sh`), 设置 › 插件 is where a switch is flipped and the surface it belongs to is
reopened to see the 「已关闭」 line; the Bot's own settings page is where one of its tools is
switched off and on again.
