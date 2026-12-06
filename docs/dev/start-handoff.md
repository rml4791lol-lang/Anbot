# The hand-off from the start window to the team page

What happens is decided in `docs/plans/2026-10-26-start-window.md` §1 and
`docs/plans/2026-12-06-start-greeting-and-entrance.md` (the signals between the app shell and
the plugin are tabulated there). This note is how to see it work and what to look at.

## Why it needs the real app

Three things of the hand-off cannot be checked in a unit test: whether the figure the team page
parks stands exactly where the start page's figure stood (two windows, one coordinate change),
what the page looks like while it is held (a hold rule names elements; anything it does not name
stays visible through the cross-fade), and whether a slot component survives its first render
with the hooks the shell injects (`docs/agents/client-shell-traps.md`).

## Run it

The development app runs on throwaway folders; nothing of it touches an installed app's data.

```sh
# once: the app's own needs (app/node_modules, app/ui/dist, app/build/runtime) and, after every
# `npm run build` in ds-bot/, a refreshed copy of the plugin (the app loads app/node_modules/ds-bot)
cd app && node --input-type=module -e "import { syncDsBotPackage } from './scripts/before-pack.mjs'; console.log(await syncDsBotPackage({ appDir: process.cwd() }))"
```

Then start the mock model (`MOCK_PORT=<port> node ds-bot/dev/mock-llm.mjs`) and Electron with
`ANBOT_HOME=<out>/home ANBOT_SHELL_DATA=<out>/shell ANBOT_TELEMETRY=0 DEEPSEEK_BASE_URL=http://127.0.0.1:<port>/v1 DEEPSEEK_API_KEY=mock-key --remote-debugging-port=<cdp port> <app dir>`.
`ANBOT_START=first` makes the start window play a first start's hand-off; it is read only in a
run that has `ANBOT_HOME`. For the sign-in, start `ds-bot/dev/mock-account.mjs <port>` (its code
is 246810) and put `{ "name": "Anbot", "baseUrl": "http://127.0.0.1:<port>", "defaultModel": "account-model-1" }`
into `app/account.config.json` (gitignored; remove it afterwards).

Record both pages: attach to the start page (`file:`) and the team page (`http://127.0.0.1:`)
over the debugging port, start a screencast on each (`Page.startScreencast`, PNG, every frame),
and add a probe to every document (`Page.addScriptToEvaluateOnNewDocument`) that writes, per
animation frame, the figure's box and the opacity of the parts. The launch address of the team
page carries a token: never print a target URL or the bench's log unfiltered.

## What to look at

Times are from the moment the team page parks the figure.

| Case | Start page | Team page |
| --- | --- | --- |
| First start | the paper's light goes out in 140 ms; the figure and the line stay | the figure is parked at the start page's box; about 400 ms after the park (light, then the 220 ms cross-fade) the page is let go; she flies 540 ms onto the Main Bot's avatar, shrinks to half, and the parts come in over about 1.2 s |
| Later start | light, line and water fade in 140 ms | let go at about 160 ms; the parked figure fades in 160 ms; the parts come in over about 0.7 s |
| Quiet tier, or reduced motion | as a later start | fades only, delays halved |
| Column as the rail | as above | she lands at the rail avatar's own size (44 px) |
| Column hidden | as above | no avatar to land on: she fades; the chat's parts still come in |

- The parked box is `handoffBox` of the start page's `.whale-x` box: with the start window at
  `(sx, sy)` and the team window at `(tx, ty)` and zoom 1, it is the start page's box moved by
  `(sx - tx, sy - ty)`. Measured on 2026-12-06: the two agreed within 0.25 CSS px.
- No team frames arrive while only the windows' opacity changes (that is the compositor's), so a
  gap of about 300 ms between two team frames is expected, not a stall.
- A sign-in on the mock account ends with the ready card, then a failed turn: the Main Bot's own
  opening message runs on the account's model, and the mock has no model endpoint. That failure
  is the mock's, not the sign-in's.
- `ready()` is false in two different cases: no start window is open, or one is open and cannot
  take this hand-off (the page was loaded anew under a hand-off already under way). The shell
  lets the page go at once only in the first case (`isOpen()`); in the second the page stays
  held for the hand-off or for its own 5 s fallback.

Pictures in `docs/design/screenshots/start/`: `app-start-window-dark.png`,
`app-start-handoff-dark.png`, `app-start-greeting-dark.png`, `app-start-sign-in-dark.png`,
`app-start-ready-dark.png`, `app-start-own-model-dark.png` (no account service packaged), and
`app-start-greeting-zh.png`. Each is a recorded frame of a first start on the development app
with the mock account, at one pixel per CSS pixel. The app gives the left column a translucent
fill (`--bt-leftcol-fill`, the shell's sidebar material), and a recorded frame keeps that: the
picture lays the column over the page's own background, so it shows neither the window behind
nor another viewer's.

## Pitfalls

- An Electron `dist` copied from another checkout can carry absolute framework symlinks (helpers
  then fail with `icudtl.dat not found in bundle`) and, once repaired, may still hang. Run a
  binary that is known to start; name it for the app with `ELECTRON_BIN` in your own driver.
- A copied `app/build/runtime` fails a package the same way: its `python` and `python3` links
  pointed into the checkout it came from, and the signature check stopped the build
  (`invalid destination for symbolic link in bundle`). Seed the archive cache instead
  (`app/build/runtime-cache`, or `DS_BOT_RUNTIME_CACHE`) and let `beforePack` stage the payload.
  Before a package is trusted, every link `find Anbot.app -type l` lists must resolve inside it.
- Over the debugging port, `Browser.close` never answers, and a call sent after its window is
  gone never settles: check the socket's state and give every call a timeout.
- The theme in `start-frame.json` does not switch the page (DSH's source is the system's); to see
  the light scheme, emulate `prefers-color-scheme` over the debugging port.
- The page takes the system's language. To record it in English on a system in another language,
  start Electron with `-AppleLanguages (en)`. Under an emulated light scheme one recording showed
  the column with a grey fill instead of a light one, and it was not checked against a system in
  the light scheme: that is why there is no light picture.
- `app/src/start-window.mjs` reads the start page's figure once per start (`figurePicture`); a
  start page whose picture cannot be read hands nothing over and the windows simply cross-fade.
- **The trail's stars are SVG elements, which have no `hidden` property.** The import's star was
  hidden that way and stayed: a fourth, dim star at the left of the trail on every start of
  three stages, visible in the recorded frames. `placeTrail` sets the attribute, which
  `start.css` hides (`test/start-page.test.mjs`).
- **The copy's drop lands on the import's star.** Its target was looked up under a selector of
  the tabs that are gone, so it always went to the ring's arc.
- **Where she rests is the layout plus the 45 px the stage sits lower without a card.** A card
  holds the stage up and the pond small for about a second after it is answered, and the
  hand-off comes at once then: the figure was parked below her at her full size. The start page
  now brings the stage down when the hand-off begins, and the director says where she is once
  the stage is still (a bounded wait, under the main process's fallback of 800 ms). This was
  found by reading the code; no recording of a hand-off behind a card was made.
- **A hand-off signal that comes after the page was let go parks nothing** (`entrance.js`): a
  figure parked then would stand over a page that already came in, with no go left to take it
  away.
