# The data directory and the copied-home guard

## Where the data lives

The Anbot data is one folder: `rt.home`. In every installation it is the `bot` folder of the
deployment's own data root, so `<data>/bot` — the desktop app's `<data>` is its `DSH_HOME`
(`~/.anbot`), a plain DSH's is `~/.dsh`, and the test bench's is `.dsh-test-<name>`. The team
state is `<home>/state.json`; the rest of the folder is the team's ledger, memory, browsers and
logs. The team workspace is a different place: `rt.config.workspace ?? ANBOT_WORKSPACE ??
join(rt.home, 'workspace')`. The desktop app keeps it beside the data and not inside it: the
data goes to `<root>/data` and the workspace to `<root>/workspace`, so the defaults are
`~/.anbot` and `~/Anbot` (`~/.ds-bot` and `~/DS Bot` are the names before the rename).

## The marker

`ds-bot/src/host/home-guard.js` writes `<home>/home-origin.json`:

```json
{ "version": 1, "root": "<the real path of the data root>", "home": "<the real path of the Anbot home>" }
```

It names the directory the data was made in. It is a file of its own, not a part of `state.json`:
the state describes the team, and this describes where the team lives. A data directory that has
no marker yet — one from a build before the guard — gets one on its next start, and nothing else
changes. The paths are real paths, so `/tmp` and `/private/tmp` are the same directory on macOS,
and a data directory reached through a link is the same one.

A copy that is started **before** the original is not seen as a copy: it holds the same data as
the original and no marker of its own, so it writes a marker that names itself and the guard
stays off. Afterwards each side holds a marker that names itself, and neither is ever seen as a
copy. Copy the data only after the original has run once.

## A copy of the data

Copying the data directory to try a second installation used to leave the Sessions of the first
one pointing into it: DSH gives a Session its folder by the absolute path, and the copy keeps
those paths. A Bot in the copy then read and wrote where the first installation works — the
copied workspace registry still names the original's folder, so even a new Session landed there.

The guard notices that at the start: the marker names a directory that is not this one, that still
exists, and that still holds an Anbot data (`bot/`). A data directory that was **moved** (the old
one is gone) is not a copy: the marker is written again and nothing changes.

When the data is a copy, every Session of the team is checked before the model is asked for
anything (the last listener of `system-prompt/assemble`, so DSH reads the folder again after it
returns and the model is told the new one):

- A Session that works **inside the original's data** is mapped to the same relative path in this
  copy. If that folder exists, the Session is moved there (`workingDirectory.set`), and the
  change is recorded in the Session's log.
- A Session of a Bot on a local agent CLI is refused instead, even where that folder exists: the
  CLI takes its folder when its own session opens (`session/new { cwd }`), and DSH's saved
  folder never reaches it, so moving the Session would leave the CLI working in the original's
  folder while the log and the system prompt named the copy.
- A Session whose mapped folder does not exist in the copy, or one that works **outside this
  copy's data**, is refused: the turn ends before the model runs, with a reason that names
  where the data was copied from, where the Session still points and how to go on. The refusal is
  in the diagnostics log (Settings → Diagnostics) and in the host log, in English: it is host text.
  The chat card says the turn failed, and its Technical details name the code and the reason the
  host kept.

A copy works only inside its own data. The team workspace is no exception: the desktop app keeps
it beside the data, so a copied desktop data inherits the original's workspace, and every Session
that works there is refused with the team folder named in the reason.

A refused Session of a Bot's own chat is given a folder inside the copy from the interface: Bot
settings → Working folder, the details drawer's Working folder row, and the folder menu behind
both (which also takes a typed path) all end in `update_bot` with a `workDir`, and the host then
calls `followFolder`, which moves every part of the Bot's own chat to the new folder — a running
turn at its next step. No chat turn is involved, so the guard, which reads a Session's folder only
before the model runs, has nothing to refuse in that save.

What a Bot's folder may be is a rule of its own: DSH's data, the team's data and any folder that
holds them are closed to a Bot, which could change its own permissions or the team from there.
Inside a copy that leaves a folder in the copy's team workspace, and only while that workspace
lies inside the copy: the bench keeps it there (`<bench>/bot/workspace`), so a copied bench has
such a folder to pick. The desktop app keeps the workspace beside the data, so a copy of that
layout has none, and the switch below is its way on.

The folders are compared with the rules of the platform they belong to, so a Windows
installation is guarded as well as a POSIX one: a drive letter and a backslash make a Windows
path, whichever host the guard runs on.

## The switch

`ANBOT_ALLOW_COPIED_HOME=1` turns the guard off for someone who knows the data was copied and
means to work in the old folders on purpose. The data is still reported as a copy in the log. A
blank value counts as unset, and `0`, `false`, `off` and `no` (in any case) leave the guard on;
every other value turns it off, `1`, `true` and `yes` as much as `00`.

## Checking it on the bench

The bench keeps its data in `.dsh-test-<name>` beside the checkout, so the copy is a copy of
that folder:

```sh
# The first installation: a Bot, a group and a Session that works in the team workspace.
dev/bench.sh p6a 3496 9096 reset

# The copy, and the second installation on it.
cp -R .dsh-test-p6a .dsh-test-p6b
dev/bench.sh p6b 3497 9097 start
```

Ask a Bot in the copy to run a command (`pwd` says which folder it ran in). The Session's log
under `.dsh-test-p6b/sessions/<project>/<session>/` holds a `working-directory/change` event with
the folder it moved to, and the tool result holds the folder the command ran in: both name the
copy, not the original. With `ANBOT_ALLOW_COPIED_HOME=1` in the environment of the second
installation, the same run answers with the original's folder instead.

```sh
dev/bench.sh p6a 3496 9096 stop
dev/bench.sh p6b 3497 9097 stop
```

The bench keeps the team workspace inside the data (`<bench>/bot/workspace`), so a copied bench
is moved into the copy. The desktop app keeps the workspace beside the data: a copy of that
layout has no workspace inside its own data, so its Sessions are refused.
