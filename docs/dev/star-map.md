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

1. `src/shared/star-trace.js` — `traceOf(events)` folds the log into turns, steps and tool calls,
   keeping the model's reasoning and text, the call arguments and a head of each result.
2. `src/shared/star-model.js` — `mapOf(trace, t)` finds one star per place from the tool calls alone
   (`placeOf`), counts visits, success and failure, and lays every step on the trunk. `outcomeOf`
   reads a call's own result; a non-zero exit and an HTTP error are failures even when the tool says
   otherwise. There is no model call anywhere.

The trace, the model and the digest live in `src/shared/` because two readers use the same code:
this page in the client and the advisor in the host (`src/features/advisor/host/advisor.js`). The digest's Chinese
words are in `src/shared/star-zh.js`; the client keeps its full dictionary in `src/client/i18n.js`,
and a test keeps every shared word equal to the dictionary's.
3. `star-view.js` — the canvas. The trunk runs left to right, the bands sit above and below it, the
   accent line is now, and the context strip runs along the foot. It reads the plugin's `--bt-*`
   tokens at each draw; a wide map may grow to 1.6× the window and scrolls sideways.
4. `star-map.js` — the one React component: canvas, the one-line bar (`why`, `what`, `outcome`), the
   `Steps` list, `All` / `Key steps only`, the star/step/turn cards, replay, speeds and `To now`.
   It opens on the latest step and keeps what a person chose while new events arrive.
5. `star-page.js` — the page frame for one session: title, back to the conversation, copy and save of
   the digest, then the component. The back button and opening any conversation clear the main
   panel (`ctx.layout.selectPanel(null)`).

The component's props:

| prop | meaning |
|---|---|
| `events` | the session's events, merged from the host's pages |
| `subscribe(handler)` | optional; pushes durable events as the session runs |
| `title` | the session's name, for the map's accessible label |
| `live` | whether this session is being followed live |
| `onTrace` | optional; the trace as it stands, for the page's digest |
| `themeKey` | optional; changing it refreshes the canvas colours (the page passes the team's theme, accent and theme registry) |

The host side adds one read-only route, `api/bot` `session-events`: `sessionQuery.readSession`
reads the log (the client's live window only covers the tail), at most `STAR_EVENTS_PAGE` = 2000
raw events per call, with `hasMore` and a `cursor` for the rest. The page walks the pages, buffers
live events until the read ends, then follows the source's `change.entries` coalesced per frame. It
allows only this team's Bot sessions, group sessions and adopted DSH Agent Sessions. A DSH without
`sessionQuery` falls back to the live session's `snapshotEvents`.
## The digest

`digestOf(trace)` returns plain text, one block per turn: the request, one line per step
(`为了` / `做了` / `结果`), and the agent's closing report. Its labels are Chinese because an
advisor reads exactly this text; the interface copy is still English source with all seven locales,
and copy/save sit in the page header as `<title>-star-map.txt`. The digest is made from the session
record alone, with no model call, and the star-map page and the advisor (`docs/dev/advisor.md`)
call the same function.

## Reading the map as an agent

The map is also context (D-117): a Bot reads a conversation with the tool `read_star_map`, which walks
the same `session-events` read and folds the log with the same `traceOf`, so what an agent reads and
what the page draws never disagree.

| part | what it is |
|---|---|
| `starBriefOf(trace, { turns })` (`src/shared/star-summary.js`) | the text a person copies from the page, one block per turn. One read takes at most ten pages of the log; the oldest turns are the ones left out for length, and the brief says how many. |
| `starSummaryOf(trace, { complete, events })` (`src/shared/star-summary.js`) | the same map as data, `version: 1`: `session` (id, title, model, createdAt, open), `stats` (turns, steps, places, majors, filesWritten, failed, calls), `read` (complete: whether the whole log was read, events: how many log records it read), `places` (id, name, kind, key, title, dir?, pages?, changed, state, visits, ok, failed, pending, firstStep, lastStep; kind is one of web, search, find, file, command, agent, user, plan, tool) and `turns` (n, start, end, state, request, advisor?, report, and steps of n, step, why, what, outcome, tone, places). The field names and the version are the contract. A turn an advisor's note opened keeps the note's text out of `request`, as the brief does; `advisor` marks it. A log longer than the read bound is cut, and `read` says so; the last turn may then be unfinished. |
| `readStarSummary(rt, sessionId, { botId, format, turns })` (`src/features/star-map/host/summary.js`) | one read: the pages of the log walked to the end under one snapshot, then the brief or the JSON. The tool `read_star_map` is its only caller. `botId` is the Bot that asks; a session it may not read is refused before a single event is read. |

The tool takes `session_id` (left out, this conversation), `format` (`brief` by default, or `json`) and
`turns` (brief only). It reads only what the asking Bot may read: its own conversation (including its
earlier parts), the sessions of a group it is in (the group's own session and its earlier parts, the
sessions its members speak from, and the background tasks they run for the group; any group when it is
a Main Bot), or a DSH Agent Session the team adopted. Another Bot's own chat is closed to it, the same
way `read_own_chat` closes it, and the refusal comes before a single event is read. The brief carries
the agent's own reasoning and, for a tool it does not know, the first line of that tool's result.
Nothing on this path calls a model.
`test/star-summary.test.js` holds the shape and the brief; `test/star-read-map.test.js` drives the tool
through the host.

## What keeps it readable for a person

Every star is named under it, with the count of its visits; a name too long for the room it keeps is
cut with `…` rather than spilling over its neighbour. Rows of names are packed with `roomOf`, which
reserves a name's width plus air on both sides, so no two names share a place.
`test/star-view.test.js` draws the canvas against a measuring context and asserts both, at three window
sizes, on the sample session and on a crowded one. The two sides of the trunk carry a turn's request
and its report, which leaves no room for a per-step caption on the line itself; what a step did is on
the bar under the map and in its card.
## Pitfalls met

- The client's live source wraps each line as `{ type: 'event', event }`; `durableEventOf` unwraps it
  and drops transient assistant chunks.
- `openSession`, `openAgentSession` and the page's back button clear the main-area panel.
- A class rule with `display:flex` beats `hidden`; the list, side card and popover each say `[hidden]{display:none}`.
- The canvas needs tokens for its kinds. They are declared in `themeVars()` (not hard-coded). The
  plugin applies a theme by replacing a style element's text, so the page passes the team's theme /
  accent / registry key and the map refreshes its palette; the canvas also watches the body subtree
  for `data-theme`, `data-ds-dark-theme` and `class`.
- jsdom has no canvas, no `ResizeObserver` and no global `requestAnimationFrame`; the view guards all
  three so the list, cards and bar can be tested without drawing.
- The prototype's frame (对话 / 轨迹 / 星图 and title) is not ported; the page header and shell frame it.
- English copy falls back to the key itself, so a contextual key would show its own name in English;
  the map reuses the existing `Now`, `Normal`, `Fast` keys and adds only the missing `Slow`.
