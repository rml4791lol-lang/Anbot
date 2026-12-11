# Anbot desktop app

The Electron app for Windows, macOS and Linux. It installs a pinned DeepSeek Harness (DSH 0.2.2-rc.5) and the compatible `anbot` plugin package, boots its own DSH profile `anbot` through `@deepseek-ai/dsh/profile-boot`, and keeps its data in its own `DSH_HOME`. It never writes to `~/.dsh`. Its window shows DSH's Web front end with the plugin, as DSH Desktop does. The desktop distribution is independent from the upstream DS Bot repository. The design is in [docs/plans/2026-10-16-desktop-app.md](../docs/plans/2026-10-16-desktop-app.md).

## Run

```sh
npm ci
node node_modules/electron/install.js   # when npm did not download Electron (no node_modules/electron/dist)
npm start                               # starts the app
```

When GitHub downloads are slow, set `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` before the Electron download. Unset `ELECTRON_RUN_AS_NODE` before `npm start` if your terminal has it (terminals inside some Electron-based editors do): with it, Electron runs as plain Node and the app does not start.

`npm run runtime` downloads the runtime payload (Python with the document libraries, a standalone Node, the Office skill assets) into `build/runtime`. On Linux, run it before `npm start`: the Host uses this plain Node to keep sharp's libvips out of Electron's process. On macOS and Windows the payload is optional for source runs; without it only the Office skills are unavailable. `beforePack` prepares the payload for every package.

npm installs `anbot` from `../ds-bot` as a copy of its package files (`install-links` in `.npmrc`), so the app runs the plugin of this checkout. Run `npm ci` again after you change `anbot` or merge a branch that changes it: while the version stays the same, `npm install` keeps the old copy. `overrides` in `package.json` pins Cordis to 4.1.0 and `dsh-llm`, `dsh-tools` and `dsh-web` to the DSH version; npm does not choose a pre-release to satisfy their `*` ranges.

| Variable | What it sets | Default |
|---|---|---|
| `ANBOT_HOME` | The data location: the `DSH_HOME` of the app. When it is set, the app asks nothing at its first start and imports nothing | The folder chosen at the first start |
| `ANBOT_WORKSPACE` | With `ANBOT_HOME`: the team workspace | `bot/workspace` in the data location |
| `ANBOT_SHELL_DATA` | The app's own data (window, Chromium storage, the Bot browsers' logins, `locations.json`) | Electron's `userData` (Windows: `%APPDATA%\Anbot`; macOS: `~/Library/Application Support/Anbot`) |
| `ANBOT_UPDATE_URL` | The verifiable update feed. Windows and a Linux AppImage read `latest.yml` / `latest-linux.yml`; macOS and a Linux deb read a JSON list like GitHub's `releases` API. With `ANBOT_HOME`, the app checks only when this is set. See [Updates](#updates) | The public Anbot GitHub release; set this only to point at a reachable alternate feed (a LAN mirror or an otherwise authenticated source) |

The earlier `DS_BOT_HOME`, `DS_BOT_WORKSPACE`, `DS_BOT_SHELL_DATA` and `DS_BOT_UPDATE_URL` names remain supported. Existing legacy DS Bot and DeepSeek Bot installations keep their shell data, browser logins, encryption identity and saved locations in place. New installations use the Anbot directory and `~/.anbot` / `~/Anbot`; an existing upstream default data or workspace directory is adopted instead. A saved team workspace keeps its path.

## Run from source (Windows)

From the repository root, run in PowerShell (Node.js 22.19 or later and npm required):

```powershell
.\start.ps1
```

The launcher builds the plugin, installs dependencies when they change, refreshes the app's copy of the plugin when its source changes, and starts the desktop app. The first run downloads dependencies and Electron; later runs reuse them. Configure real model providers in the app's Settings.

Data persists across starts under the gitignored `.ds-bot-local/` in the repository: `data/` holds profiles, model settings, credentials, Bots and chats; `workspace` holds the Bots' files; `shell/` holds window and browser storage. The launcher does not clear these folders or import another team's data. Back up this directory before removing the checkout. Close the app before updating dependencies or launching changed source. The directory keeps its upstream-compatible name so existing launch scripts continue to work.

Use `.\start.ps1 -DataRoot <folder>` for a different data root (relative paths are resolved against the repository root). The launcher always uses `data/`, `workspace` and `shell/` inside that root. It does not use the installed app's data or the user's `~/.dsh`. `-PrepareOnly` installs and builds without opening a window. If script execution is blocked, use `pwsh -NoProfile -ExecutionPolicy Bypass -File .\start.ps1`; this applies only to that process.

## First start and import

At its first start the app uses the default data location (`~/.anbot`) and team workspace (`~/Anbot`) without asking, and keeps them in `locations.json` in its own data. If the earlier `~/.ds-bot` or `~/Anbot` place exists, it adopts those paths instead. The start window says where the data goes and how much room the drive has, with 「换个位置…」: the system folder picker opens only on that click, and the one folder picked gives the root (`src/place.mjs`, the rule of the Windows onboarding note): the folder itself when it is new or empty, otherwise `Anbot` inside it, as inside a drive; the data goes to `<root>/data` and the Bots' files to `<root>/workspace`. A root the app added is confirmed on a card; a place without write access, inside OneDrive, inside the user's DSH data or inside the program folder is refused with the reason. The start then begins again in the new folder, and the folders this start made at the default place go away. Once a team has been copied in, the line goes, and the data moves through Settings. The offer to copy a team is still a dialog. Neither folder may be inside the other or inside the user's DSH data.

Both change later in Anbot's Settings > General > Locations. The plugin moves the team workspace and tells the app, which writes it into `locations.json`. The app names the user's DSH data to the plugin (`ANBOT_USER_DSH_HOME`), so that neither the team workspace nor a Bot's folder can be set there. The data location moves through the app (`src/move-data.mjs`): the new folder must be empty or new and apart from the old data, the team workspace, the user's DSH data and the program folder. The app stops the Host, copies the data (without the team's lock) into a staging folder beside the new one, renames it to the new folder once it is whole, writes `locations.json` and starts again. A failed or interrupted copy leaves the old location in use and removes the staging folder; the old folder always stays. A run on throwaway folders (`ANBOT_HOME` or `DS_BOT_HOME`) keeps its data location.

When the user's DSH (`DSH_HOME`, else `~/.dsh`) has a Bot team, the app offers to copy it (`src/import.mjs`). It only reads there. Before the copy it checks that no running DSH holds the team and that no chat is in a newer session format than the pinned DSH reads. Then the pinned DSH reads each chat once: a newer DSH can write records that the pinned one refuses in the same format. It reads a throwaway copy in the data location, with a profile of its own (`import-check`: `dsh-base` and `dsh-web-app`, without `anbot`), and removes the copy afterwards. A chat that a newer DSH wrote stops the copy as a newer format does; a damaged one does not, since the user's DSH cannot read it either. Then the app starts the Host once on the new data location, so that DSH does not register the copied Sessions' folders as projects. The copy takes `bot/` (without its lock, turns in flight and workspace), every Session the team names, the attachments, `.credentials.yaml`, `.env`, the model rows of one profile's `cordis.patch.yml`, and the old team workspace's files, which go into the new folder without replacing a file there. `bot/imported.json` records it. At its next turn, each Bot and group moves on to a fresh part in the new folder.

The Sessions checked and copied include the current Session and saved parts of each Bot's background tasks. On startup, the app can also restore Sessions an earlier import missed if they are still in the original DSH home and their format is not newer than the app's pinned DSH. It does not overwrite existing Sessions.

The Host reads model settings and API keys the way DSH does: environment variables such as `DEEPSEEK_API_KEY`, and `.env` and `.credentials.yaml` in the data location. DSH keeps model provider settings in the profile's `cordis.patch.yml` and saved API keys in `.credentials.yaml`. [ChatGPT plan sign-in](../ds-bot/README.md#models) is separate: the desktop app encrypts the sign-in with OS-backed secure storage.

## The profile

The Host's profile `anbot` is in `profiles/ds-bot` in the data location. It stacks five bundles, and after them the bundles that the user installs:

| Bundle | What it adds |
|---|---|
| `@deepseek-ai/dsh-base` | DSH's shared core: models, Sessions, tools, settings, plugin management |
| `@deepseek-ai/dsh-web-app` | DSH's Web front end, which the window shows, and the host services that it and anbot use |
| Voice input bundle | Desktop dictation |
| `@changfenhuang/dsh-genui` | Generative UI rendering |
| `anbot` | The Bot team |

At every start the Host puts these five bundles at the head of the profile's bundle list. Settings for one machine go into the profile's `cordis.patch.yml`, as in DSH. A profile from an earlier build that lists `dsbot-engine` gets `@deepseek-ai/dsh-web-app` in its place.

## Check a change

`npm test` checks the composition of the profile, the import on throwaway folders, the first-run check on a chat with a record that the pinned DSH does not know, and that every package the app runs on is a dependency (see [Package](#package)). It also checks the window and the tray: the close hides the window, the tray opens it again, a window that is gone is built anew against the Host that runs, the application menu of macOS has no Quit of its own, the launch URL of the Host is used once, and the update waits for a window that is hidden. The main process runs there with the Electron parts as test doubles (`test/helpers/`), so that no display, no DSH and no data of the user are needed.

`scripts/shot.mjs` starts the app on throwaway folders, saves a screenshot of its window, prints the page text, closes the window the way a user does (it hides, and the app goes on) and ends the app the way the tray's Quit ends it. Use the mock model of the plugin, `../ds-bot/dev/mock-llm.mjs` (`MOCK_PORT=<port> node ../ds-bot/dev/mock-llm.mjs`).

```sh
ANBOT_HOME=<tmp>/home ANBOT_SHELL_DATA=<tmp>/shell \
DEEPSEEK_BASE_URL=http://127.0.0.1:<port>/v1 DEEPSEEK_API_KEY=mock-key \
node scripts/shot.mjs <tmp>/shot.png 20
```

Never point `ANBOT_HOME` at `~/.dsh` or at the data of an app that you use.

## Package

[electron-builder](https://www.electron.build/) packages the app with the settings in `electron-builder.yml`. Build on the platform that you package for: the native modules (`node-pty`, `sharp`, `koffi`) are taken from `node_modules` as npm installed them, not rebuilt. The LibreOffice engine packages that file previews start (`@deepseek-ai/libreoffice-kit-*`) ship as plain files in `resources/node_modules`, beside the asar: Electron cannot start a program from inside the asar, even an unpacked one (#679), and Node's lookup from the kit inside the asar finds them there.

```sh
npm run pack           # the app without an installer: dist-pack/win-unpacked/ (Windows), dist-pack/mac*/ (macOS), dist-pack/linux-unpacked/ (Linux)
npm run dist           # the installer: dist-pack/Anbot-<version>-win-x64.exe (Windows), a .zip (macOS), an .AppImage and a .deb (Linux)
npm run check-packed   # copies files that end in .asar, converts an image and a Word document with the packaged sharp and LibreOffice engine, starts the packaged app on throwaway folders with the mock model, chats once, closes it
```

macOS produces one zip per architecture. Build arm64 on an Apple chip Mac and x64 on an Intel Mac, or under Rosetta with an x64 Node that also ran `npm ci`. Do not cross-build: it packages native modules from `node_modules`; a combined build put 12 arm64-only native modules in its x64 app. `scripts/before-pack.mjs` stops a build whose architecture is not the one of the Node that runs it. A release build is signed with the project's own certificate: electron-builder's own signing is off (`mac.identity: null`, because it accepts only an identity the machine trusts), and the afterPack hook `scripts/sign-mac-app.mjs` signs the packed app and checks the result (`scripts/make-signing-cert.mjs` makes the certificate, `scripts/setup-mac-signing.mjs` puts it in the build's keychain). Without a certificate the app is ad-hoc sealed, and a release event without one fails rather than publishing it. The same certificate in every release is what keeps the designated requirement, and with it macOS's Accessibility and Screen Recording permissions, stable across updates. It ships as a zip, not a dmg: macOS 26 calls a downloaded unsigned dmg damaged and does not open it, and an ad-hoc signature on the dmg does not help (#351). Safari unzips the download; move Anbot to Applications. On first open, use System Settings → Privacy & Security → Open Anyway. Do not disable Gatekeeper.

`check-packed` takes another executable as its first argument, and a file for a screenshot of the window as its second. It runs an app that lies inside this checkout from a copy in its throwaway folder: from inside the checkout, Node would find a module that the package left out in the checkout's own `node_modules`.

electron-builder packs only the packages that it finds through `dependencies` and `optionalDependencies`. The DSH packages ask for many packages as peers, which npm installs but electron-builder would leave out, so `package.json` lists them as dependencies. `npm test` fails when one is missing and names it.

The Windows installer installs for the current user only, without administrator rights, by default into `%LOCALAPPDATA%\Programs\Anbot` (`build/installer.nsh` skips the page that asks for all users or only for the current one). The uninstaller removes the program and keeps the data location and the app's own data. CI builds the Windows installer on every pull request, checks the packaged app, then installs it, checks the installed app and uninstalls it. For a change to `app/` or the workflows, it also updates the installed app before the uninstall (see [Updates](#updates)).

Linux gets one AppImage for every distribution with glibc 2.28 or newer — it updates itself and needs no per-distribution packages — and a deb for Debian/Ubuntu, built in the same `npm run dist`. Hosts with an older glibc (CentOS 7, glibc 2.17) fail to load DSH's `libghostty-vt.so`; [`docker/`](../docker/) is the fallback there. An AppImage mounts through FUSE 2 (`libfuse2t64` on Ubuntu 24.04+/Debian 13+, `libfuse2` on Ubuntu 22.04, `fuse-libs` on Fedora, `fuse2` on Arch; `--appimage-extract-and-run` works without it). Ubuntu 24.04 and later restrict the unprivileged user namespaces that Chromium's sandbox needs, so an AppImage can refuse to start there ("The SUID sandbox helper binary was found, but is not configured correctly"): the deb does not have this problem, since its post-install sets `chrome-sandbox` up (electron-builder 26 also writes an AppArmor profile). The binary and the deb's menu entry are `anbot` (`executableName`); the deb installs into `/opt/Anbot`. The deb declares replacement and conflict with both legacy packages `ds-bot` and `deepseek-bot`, so apt replaces an upstream installation instead of keeping two copies. CI builds the Linux packages on every pull request, checks the AppImage's self-update on a throwaway copy, and installs, checks, update-checks and removes the deb.

## Updates

The installed app on Windows updates itself with electron-updater (`src/updates.mjs`), and so does an AppImage on Linux (`APPIMAGE` is set then). At its start and every 4 hours it reads `latest.yml` (Windows) or `latest-linux.yml` (AppImage) of the newest GitHub release, which names the installer and its sha512. It downloads that installer in the background and checks its sha512. When the download is done, a dialog on the team window asks whether to restart now (a download that is done during the start waits for the team window): then the app stops its Host and runs the installer, which opens the app again. Otherwise the installer runs when the app quits.

The checks start before the Host (after a first start's import), so that a version whose Host does not start can still update. When the start fails, the start window shows its failure page, and the app waits up to 15 seconds for the newest check. When it found a newer version, a box on the failure page says so; after the box the app waits for the download, then installs it and opens again, unless the user has tried again meanwhile. For a deb, or a macOS build without a shipped key or a signed zip, the release page opens after the box instead.

On macOS, the app updates itself from a signed zip rather than Squirrel.Mac. Squirrel verifies a newer bundle against the running one's designated requirement, and an ad-hoc bundle has no Team ID there: its requirement is a cdhash that changes with every build, so every update looked like a different app. Instead `src/self-update.mjs` reads the same release feed at start and every 4 hours, downloads `Anbot-${version}-mac-arm64.zip` (or `-x64`) together with its `.sig`, and checks an Ed25519 signature over the zip's sha256 with the public key packaged as `resources/update-key.pub` (`app/keys/update-key.pub`, made by `node scripts/sign-update.mjs keygen`). A verified zip waits for the dialog on the team window; Restart now stops the Host and starts a detached script that unpacks the zip with `ditto`, checks the same sha256 and its code signature, waits for the old app to quit, moves the old bundle aside, moves the new one in and opens it. Choosing Later installs the same way as the app quits. Any failure puts the old bundle back. Without a shipped key, or with a release that has no `.sig` for this Mac, the app falls back to opening the release page. `ANBOT_UPDATE_URL` points at a JSON list like the `releases` API response; a release needs `tag_name` and the machine's zip in `assets`.

A Linux deb works the release-page way, except that it waits for the `linux-amd64` deb (Debian's name for x64). Stable installs ignore prereleases; prerelease installs can see them. `ANBOT_UPDATE_URL` on macOS and for a deb points to a JSON list like the `releases` API response. A release needs `tag_name`, an HTTPS `html_url`, and the machine's package in `assets`.

The macOS zips are signed in the release job: `scripts/release-notes.mjs` calls `scripts/sign-update.mjs` for each one when `ANBOT_UPDATE_KEY` (the secret) or `ANBOT_UPDATE_KEY_FILE` is set, and attaches `Anbot-${version}-mac-<arch>.zip.sig` beside the zip. The workflow sets `ANBOT_REQUIRE_UPDATE_SIGNATURE`, which makes a missing key fail the release instead of shipping unsigned zips.

On Windows and for an AppImage, `app-update.yml` tells the app where its releases are; `npm run dist` writes it from `publish` in `electron-builder.yml`, together with `latest.yml` / `latest-linux.yml` beside the installer (`npm run pack` writes neither). Neither command publishes. The [Anbot release repository](https://github.com/rml4791lol-lang/Anbot/releases/latest) is public, so the default GitHub URLs work anonymously; no updater token is embedded in the product. Supply `ANBOT_UPDATE_URL` for a reachable alternate public, LAN, or otherwise authenticated feed when unattended updates need a different source. The release workflow builds the packages when a release is published and attaches the Windows installer with its `.blockmap` and `latest.yml` and the signed phone APK to the release; it also attaches the `anbot` plugin tarball to the same release. v0.0.1 attaches no Linux package, so the Linux targets build from source until a later release adds them. npm publication is disabled. The release tag is the app version and must match the bundled `anbot` plugin version. The macOS release job builds each zip on a matching-architecture runner and attaches only the zip.

On throwaway folders (`ANBOT_HOME` or `DS_BOT_HOME`) the app checks for updates only from `ANBOT_UPDATE_URL` (or the compatible `DS_BOT_UPDATE_URL`), and it never asks: the update waits until the app quits. `scripts/check-update.mjs` checks the update of a packaged app with such a feed:

```sh
npx electron-builder --publish never -c.extraMetadata.version=<next version> -c.directories.output=dist-next   # the feed
node scripts/check-update.mjs "dist-pack/win-unpacked/Anbot.exe" dist-next --kill   # Windows
node scripts/check-update.mjs ./Anbot-<version>-linux-x86_64.AppImage dist-next --kill   # a Linux AppImage (latest-linux.yml)
```

It serves the feed folder, starts the app on throwaway folders and waits until the app has downloaded the update and checked its sha512. Then it ends the app the way the tray's Quit ends it, so that the app installs the update as it quits; with `--kill` it ends the app, so that nothing is installed. On your own machine use `--kill`: the installer would install into `%LOCALAPPDATA%\Programs\Anbot`, and an AppImage replaces itself. The download stays in `%LOCALAPPDATA%\anbot-updater` (`~/.cache/anbot-updater` on Linux). CI runs it without `--kill` on its installed app, then checks that the installed version is the new one and that the updated app passes `check-packed`; for an AppImage it checks that the file is the new one.

On macOS and for a Linux deb, pass the app executable and a version to mock a newer release:

```sh
node scripts/check-update.mjs "<app executable>" 99.0.0
```

The script serves a releases list with one release of that version that has this machine's package (the Mac's zip, or the `linux-amd64` deb), starts the app on throwaway folders with it, waits until the app logs the new version, and ends the app the way the tray's Quit ends it. It does not open a browser.

## The tray and quitting

The app builds a system tray icon on Windows, macOS and Linux (`src/shell.mjs`, `src/tray.mjs`); the icon is the app's own (`assets/tray.*`, committed rasters; `npm run icon` rebuilds the window and Linux icons from `assets/icon.png`, not the tray files). The menu holds "Open Anbot" and "Quit Anbot". Whether the icon is visible belongs to the desktop: on Linux, GNOME and KDE draw it only with a tray extension.

Closing the window hides it: the Host and the Bots go on working, and the Bot browsers' tabs stay. Starting the app again brings the window back, because the second copy hands itself to the one that runs. When the window is gone for good, the tray's Open builds a new one that talks to the Host that runs: it loads the Host's plain address, and the cookie of the first load still carries the session, so neither the launch token nor a second Host is needed.

No window closed ends the app once the team window is up; the tray's Quit is the one ordinary way out. Before the hand-off there is only the start window, and closing it quits. The first close asks once, because the app stays in the tray; the answer is kept in the app's own data (the `tray-close-acknowledged` file in its user data folder). A close during the first start's import or during a data move cancels that work, as it did before. An update that restarts the app, a data move that restarts it and the end of the operating system's session close the window for good; a failed start keeps the start window up as the recovery page.

The application menu of macOS has no Quit and no ⌘Q, for the same reason: the tray's Quit is the one ordinary way out. Only when the tray cannot be built does the menu carry a Quit, so that the app can still be ended.

Without a tray (some Linux desktops have none), closing the window asks whether the app should end, and minimizes it when the answer is no: the window stays reachable, and the app does not vanish. This is the one exceptional path, and it is the only place where the app asks before it ends.

The launch URL of the Host is good for one use only. When the first load never came through (the window died while it loaded), no window carries the token again: the new window loads the Host's plain address, and the Host refuses it when the cookie is not there. Starting the app again then gives a new token.

`scripts/check-lifecycle.mjs` (`npm run check-lifecycle`) checks this in a real Electron with a fake Host: no DSH, no model, no data of the user. It keeps its data in `app/.dsh-test-tray-lifecycle` and removes it afterwards. It needs a desktop; the unit tests cover the same rules without one.

## Layout

| File | What it does |
|---|---|
| `src/main.mjs` | Main process: one instance, the start window and the team window, which loads the Host's loopback address as DSH Web does, and the sign-in page DSH opens, which goes to the system browser |
| `src/start/`, `src/start-window.mjs`, `src/start-frame.mjs`, `scripts/start-assets.mjs` | The start window (720 × 540, Mica on Windows 11, the vibrancy on macOS): the whale swims across the waterline as the real startup phases finish, cards morph in place, and the window grows to the team window's rectangle on hand-off |
| `src/shell.mjs`, `src/tray.mjs`, `src/background-notice.mjs` | The window and the tray: the window hides instead of closing, the tray opens it again and quits the app, and the one-time confirmation before the window hides |
| `src/update-prompt.mjs` | An update prompt that waits for the window to be shown again |
| `src/host-port.mjs` | The Host's port, kept between starts, since the page keeps its storage per address |
| `src/logs.mjs`, `src/downloads.mjs` | Rotating `main.log` (2 MB × 3 in userData) with key, token and home-path redaction; downloads folder lookup that falls back cleanly when the OS Downloads path is missing |
| `src/preload.cjs` | Hands the start page `anbotStart`, Anbot's settings the data location and its move, and Anbot's Bot browsers their webview leases and cookie imports. On Windows and macOS it marks the page for the frameless window; on Windows it also sends the caption buttons the colors of the surface under them |
| `src/bot-browser.mjs`, `src/bot-views.mjs` | The Bot browsers' webviews and native views: only a leased one attaches, with fixed preferences; each Bot's logins stay on disk until the Bot is deleted; pages cannot reach the Host |
| `src/cookie-parse.mjs`, `src/cookie-import.mjs`, `src/browser-sources.mjs` | Browser login imports: parser (Cookie-Editor JSON, Netscape, Playwright storageState with `localStorage`, DevTools Copy as cURL, URL-scoped Cookie header), partition write with site filtering, session persistence, zero-network `localStorage` seeding, read-back and flush, and multi-browser profile discovery (live `DevToolsActivePort` CDP for Chrome/Edge 144+ Windows `v20`, macOS Keychain direct SQLite decryption, cloned `--profile-directory` CDP pipe, and Firefox/Zen SQLite); values never leave the main process |
| `src/window-frame.mjs`, `src/material.css`, `src/macos.css`, `src/windows.css`, `src/fonts.css` | The frameless window on Windows and macOS: the caption band with the system window controls over it; the stylesheet that lets the system material (Mica on Windows 11 22H2 and later, the sidebar vibrancy on macOS) through the sidebar; on macOS the room for the traffic lights; on Windows the opaque glass surfaces that keep ClearType text; and the font sheet that leaves CJK fallback to the OS |
| `src/host-process.mjs` | Starts the Host in the bundled plain Node on Linux, Electron's Node mode elsewhere, and owns its exit |
| `src/host.mjs` | The Host: boots the profile with `runProfile()` and reports the launch URL and the page injections; for the first-run check (`ANBOT_CHECK`), the chats it cannot read |
| `src/profile.mjs`, `src/legacy.mjs` | The profiles: the app's own and the first-run check's, their bundles, creation and update, and the migration / encryption identity compatibility with earlier installs |
| `src/app-patch.mjs`, `src/office-patch.mjs`, `src/goal-patch.mjs`, `src/search-patch.mjs` | The app's profile overlays (passed through `patchFiles`): turns off DSH Web's automatic credential step (`credentialOnboarding: false`), wires the bundled Office runtime when present, removes DSH's `/goal` command and tool from presets in favor of Anbot's group Goal, and restores a working search provider when `web-search-auto` was disabled |
| `src/session-check.mjs` | Which chats the pinned DSH refuses because a newer DSH wrote them |
| `src/first-run.mjs` | The first start's places (the defaults, the saved ones, the folder picker of 「换个位置…」), its offer to import, and the texts of the data move |
| `src/place.mjs` | The place line of the start page (drive, free space) and the root rule of a picked folder |
| `src/import.mjs` | The import of a Bot team from the user's DSH |
| `src/move-data.mjs` | The move of the data location: which folders can take it, and the copy through a staging folder |
| `src/updates.mjs` | The self-updates (Windows installer, Linux AppImage) and the release-page checks (Linux deb, and macOS without a shipped key) |
| `src/self-update.mjs` | The macOS self-update: the signed zip's check and download, and the detached script that swaps the bundle |
| `scripts/sign-update.mjs` | The update key pair and the detached signature of a macOS zip |
| `scripts/make-signing-cert.mjs` | Once, on the maintainer's Mac: the self-signed certificate every macOS build is signed with, so macOS keeps its permissions across updates |
| `scripts/setup-mac-signing.mjs` | The release job's signing identity: imports MAC_SIGN_P12 into a keychain of that run, or says why the build falls back to ad-hoc |
| `engine/` | On hold, not installed: the bundle `dsbot-engine` for the app's own window in `ui/` |
| `test/` | `npm test`: the composition of the profile, the dependencies that the package needs, and the window and the tray (the main process runs there with the Electron parts as test doubles, in `test/helpers/`) |
| `ui/` | On hold, not built or packaged: the app's own window. React, built with Vite (`vite.config.js`) into `ui/dist`. It draws the plugin's own Bot views from `../ds-bot/src/client/` (sidebar, chat rows, docks, dialogs and their stylesheets) and puts its own Markdown in place of DSH's. It uses anbot's `api/bot` channel and its live feed `api/bot/feed` |
| `assets/` | The app icon: `icon.png` (1024 px, the committed master), `icon.ico` (Windows, 16 to 256 px) and the per-size PNGs in `icons/` (16 to 512 px) that electron-builder installs for the Linux menu and taskbar, and the tray marks: `tray.ico` (Windows), `tray.png` (Linux) and `trayTemplate.png` with its `@2x` (macOS). `npm run icon` (`scripts/icon.mjs`) rebuilds the `.ico` and the `icons/` set from `icon.png`; the tray marks are committed rasters |
| `electron-builder.yml`, `build/` | The package and the installers: app identity, files, icons, the Windows installer, the macOS zip and the Linux AppImage and deb |
| `scripts/check-packed.mjs` | `npm run check-packed`: the check of a packaged app |
| `scripts/check-update.mjs` | The check of a packaged app's update from a feed folder (Windows, AppImage) or a mocked release (macOS, deb) |
| `scripts/check-update-size.mjs` | The release job's check that a macOS package fits the smallest update size cap of any published version, so every installation accepts it |
| `scripts/report-package-size.mjs` | `npm run report-size`: what each macOS zip of this build spent of the cap the installed app applies, and a warning at 87.5% of it (448 MiB of 512 MiB) when the room the next releases need gets thin. It reports only; `check-update-size.mjs` is what fails a release |
| `scripts/verify-install.mjs` | `scripts/install-local.sh`'s check of an app it just swapped in: the nine Bot settings item by item, the groups, the Main Bot's chat, diagnostics and the update repository against the saved state, and a Bot's skill shortlist only reported |
| `scripts/release-notes.mjs` | The release's `Download / 下载` table, `SHA256SUMS.txt` and the version-less package copies, run by the release workflow after every package is attached |
| `scripts/check-lifecycle.mjs` | `npm run check-lifecycle`: the check of the window and the tray in a real Electron, with a fake Host |

The Host installs plugins with the app's own pnpm (`node_modules/pnpm`).

Some files adapt code from DSH Desktop (MIT); see [NOTICE](../NOTICE).
