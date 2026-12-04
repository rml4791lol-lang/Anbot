# Session star map

The session star map (`会话星图`) is one page of the main area for one session, opened from the
button in that session's header. It is also meant to be mounted by itself, so #95 can put the same
component on a lead's page. There is no entry for it in the left column.

## Run and check

```sh
cd ds-bot
npm run build                       # src/client -> client.js
npm test                            # unit tests; fails if client.js is stale
npm run lint
# from the worktree root:
DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```

After a change in `src/host/` or `index.js`, run the smoke test as `AGENTS.md` describes. The page
itself was checked in the desktop app on throwaway folders (`ANBOT_HOME`, `ANBOT_SHELL_DATA`), the
mock model from `ds-bot/dev/mock-llm.mjs`, and remote-debugging screenshots.

## How it is built

The session's own events are the only input: `{ type, seq, time, data }` lines, the same shape the
DSH session log has.

1. `star-trace.js` — `traceOf(events)` folds the log into turns, steps and tool calls. It keeps the
   model's reasoning and text, the call arguments and a head of each result. This is the prototype's
   trace step unchanged.
2. `star-model.js` — `mapOf(trace, t)` finds one star per place from the tool calls alone
   (`placeOf`), counts visits, success and failure, and lays every step on the trunk. `outcomeOf`
   reads a call's own result; a non-zero exit and an HTTP error are failures even when the tool says
   otherwise. There is no model call anywhere.
3. `star-view.js` — the canvas. The trunk runs left to right, the bands sit above and below it, the
   blue line is now, and the context strip runs along the foot. It reads the plugin's `--bt-*`
   tokens at each draw. A wide map may grow to 1.6× the window and scrolls sideways; it never grows
   without end.
4. `star-map.js` — the one React component: canvas, the one-line bar (`why`, `what`, `outcome`), the
   `Steps` list, `All` / `Key steps only`, the star/step/turn cards, replay, speeds and `To now`.
   It opens on the latest step and keeps what a person chose while new events arrive.
5. `star-page.js` — the page frame for one session: title, back to the conversation, copy and save of
   the digest, then the component. The back button and opening any conversation clear the main
   panel (`ctx.layout.selectPanel(null)`).

The component's props:

| prop | meaning |
|---|---|
| `events` | the session's events; the host read gives the whole log |
| `subscribe(handler)` | optional; pushes durable events as the session runs |
| `title` | the session's name, for the map's accessible label |
| `live` | whether this session is being followed live |
| `onTrace` | optional; the trace as it stands, for the page's digest |

The host side adds one read-only route, `api/bot` `session-events`: `sessionQuery.readSession`
returns the whole log (the client's live window only covers the tail). A DSH without
`sessionQuery` falls back to the live session's `snapshotEvents`.

## The digest

`digestOf(trace)` returns plain text, one block per turn: the request, one line per step
(`为了` / `做了` / `结果`), and the agent's closing report. Its labels are Chinese because an
advisor reads exactly this text; the interface copy is still English source with all seven locales.
Copy and save are in the page header; the file is named `<title>-star-map.txt`.

## Pitfalls met

- The client's live source wraps each line as `{ type: 'event', event }`; `durableEventOf` is the
  single boundary that unwraps it and drops transient assistant chunks.
- A main-area panel is not left by opening a session. `openSession` and `openAgentSession` clear it,
  and so does the page's back button.
- A class rule with `display: flex` beats `hidden`; the list, side card and help popover each have an
  explicit `[hidden] { display: none }`.
- The canvas needs tokens for its kinds. They are declared in `themeVars()` (not hard-coded), and the
  canvas watches `data-ds-dark-theme` on the body subtree so a theme switch repaints it.
- jsdom has no canvas, no `ResizeObserver` and no global `requestAnimationFrame`; the view guards all
  three so the list, cards and bar can be tested without drawing.
- The prototype's frame (its 对话 / 轨迹 / 星图 bar and title) is not ported; the page header and the
  shell provide the frame.
- English copy falls back to the key itself, so a contextual key would show its own name in English;
  the map reuses the existing `Now`, `Normal`, `Fast` keys and adds only the missing `Slow`.
