# Layered replies

A Bot's reply speaks first: one or two plain sentences say what happened and what it means.
Data in the reply goes in one layered card below them: a `dsh-ui` fence in the same message
that the `@changfenhuang/dsh-genui` renderer draws. The first layer holds what to read at a
glance (key numbers, a chart, options); the second opens on a click and holds the details and
reasons. A reply without data stays text. Design: the layered-reply prototype kept with the
day's evidence (outside the repo), and issue #162; the three card shapes are in
`ds-bot/src/features/skills/host/skills/ds-bot-manual/references/replies.md`.

## Run it

The dev bench mounts the renderer as the desktop app does: `dev/bench.sh` reads the pinned
version from `app/package.json`, adds it to the web profile and its bundles, and installs it.
`BENCH_RENDERER=off` leaves it out, which is the degradation case.

```sh
export DSH_HARNESS=/path/to/deepseek-harness CONTEXT_WINDOW=100000 CHECK_RATIO=0.45
sh dev/bench.sh g2 3308 9308 reset
node dev/smoke.mjs g2 3308
sh dev/bench.sh g2 3308 9308 stop
```

In the bench chat, `分层卡 活`, `分层卡 数` and `分层卡 定` make the mock model answer with the
finished-job, numbers and decision cards; `分层卡 活 慢` streams one a few characters at a
time. The mock data is in `dev/layered-cards.mjs`; a card's button sends a `[genui-action]`
message, which the mock answers with the choice it sent.

## How it is built

- **Rule.** `src/host/prompt.js` (Delivery) tells every Bot: sentences first, data in one
  `dsh-ui` fence, two layers, no data no card, and where the manual is. The manual's
  `references/replies.md` carries the three shapes as fixed fences. `src/host/im/format.js`
  sends the fence as the text it reads as.
- **Text twin.** `src/shared/dsh-ui-text.js` turns a fence into blocks: Markdown lines, or
  verbatim lines that become a code block. It reads a partial fence up to the last closed
  bracket while the card arrives; a settled fence that does not parse reads as far as it
  does and keeps the rest as written. `dshUiReadable` does the same for a whole document;
  `actionReading` turns a card's `[genui-action]` message into what the reader picked.
- **Chat.** `src/client/layered-reply.js` registers the `conversation.chat.markdown.fence`
  slot for `dsh-ui`. It keeps the code block the renderer takes over out of sight, reads the
  card as text beside it, and steps the text aside once the renderer has marked the block
  `data-genui-rendered` and mounted a non-empty card after it. A bubble with a card takes the
  bubble's whole share of the column. `PanelMarkdown` reads a fence as text on surfaces
  outside the chat's flow (side answers, task records); `cells.js` and `user-message.js`
  read card actions in earlier parts and group transcripts.
- **Storage.** None: the card is a fence in the reply's text, and the record stays text.

## What the renderer allows

`@changfenhuang/dsh-genui` 0.17.0 draws a closed set of node types (`src/client/spec.ts`) and
has no register-a-component API. A plugin cannot add its own component; the three cards use
only built-in types (`stat`, `grid`, `table`, `diff`, `accordion`, `chart`, `keyvalue`,
`choices`, `list`). A card that needs a type the renderer lacks must stay text until the
renderer supports it.

## Degradation

- Without the renderer (IM, an older desktop build, `BENCH_RENDERER=off`), the fence never
  shows its marker or raw JSON: the chat layer reads it as text, and IM and panel surfaces
  read it as text before Markdown draws it.
- A fence that never closed while streaming reads only the part that closed; after the reply
  settles the rest stays as written.
- A card's button message reads as the option the reader picked, not as the protocol text.

## Verify

```sh
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs --import ./test/drain.mjs --test \
  test/dsh-ui-text.test.js test/im-format.test.js test/layered-reply.test.js test/mock-llm.test.js test/prompt.test.js test/user-message.test.js
```

The screenshot set is `docs/design/screenshots/layered-replies/`: the three cards in light and
dark, plus the narrowest window. Read the card's position and size from the page, click a
table row and an accordion, and check the console is quiet.

## Pitfalls

- The chat stylesheet uses `:has` and relies on the renderer's two marks: the
  `data-genui-rendered` attribute on the code block and the `.genui-dom-fence` container right
  after it. Both were read from 0.17.0; a renderer upgrade needs the bench check again.
- The card's own styles come from the renderer, not from `--bt-*`; the chat layer only sets
  the display rules and the bubble width.
- The renderer's built-in chrome ("Recommended", "Pick one option.") follows its own locale,
  not the plugin's eight language files.
