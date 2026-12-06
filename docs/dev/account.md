# Account: an email and a code

The user signs in with an email and a six-digit code; the first code for an address makes its
account. The service behind it stays out of sight: the interface says “Anbot account” and never
names a relay, a token or a key. What is decided is in `docs/plans/2026-12-06-start-greeting-and-entrance.md`
(behaviour and the service's endpoints); this note is how it is built, run and checked.

## Where it lives

| Part | File | What |
| --- | --- | --- |
| Host | `ds-bot/src/host/account.js` | the five channels (`account-status`, `account-send-code`, `account-sign-in`, `account-prepare`, `account-sign-out`): talks to the service, keeps the session in DSH's credential store, makes the route and its key, reads the quota |
| Wiring | `ds-bot/src/host/channel.js`, `ds-bot/index.js` | the channels; the four writes are local-only (`ACCOUNT_WRITES`) |
| Actions | `ds-bot/src/client/team-actions.js`, `ds-bot/src/client/index.js` | `accountStatus`, `accountSendCode`, `accountSignIn`, `accountPrepare`, `accountSignOut`; `index.js` adds the client's store as `actions.accountStore` (`createAccountStore`, `greeting.js`) |
| First screen | `ds-bot/src/client/greeting.js` | the greeting, the sign-in card, the one live line, the ready card |
| Entry | `ds-bot/src/client/model-menu.js` (`ModelChoiceDock`) | opens the greeting where an account service is configured and nobody is signed in; otherwise the model card |
| Menu | `ds-bot/src/client/account-menu.js` | sign out, the quota |
| App | `app/account.config.example.json`, `app/src/account-config.mjs`, `app/src/main.mjs`, `app/scripts/before-pack.mjs` | the service's address and the default model come from a file that is not committed; the app passes them to the host as `ANBOT_ACCOUNT` |

A build without the config file carries no account service and shows the model card as before; an `ANBOT_ACCOUNT` inherited from whoever launched the app is dropped (`hostEnv`).

## What a failed read may do

- Only the service ending a sign-in (a renewal or a read it refuses) signs out. A service that
  cannot be reached, fails or answers badly keeps the session, the credential's record and the
  route's key: a refresh token cannot be made again without a new code. The status then says
  signed in with no quota, and the greeting says the quota could not be read.
- When the service ends the sign-in, the route's key goes with it, so no Bot keeps using an
  account that is signed out. The record of the credential Anbot made stays, because it cannot
  be removed without a session: the next sign-in finds the same credential and a sign-out
  removes it.
- A reading host deletes nothing. A paired phone or a browser cannot make this computer ask the
  service anew: a `fresh` status is the computer's own.
- One account action runs at a time. Another address than the one signed in signs the first
  account out before it signs in, after the code was accepted, so a wrong code costs the
  account that is signed in nothing.
- Why a setup did not finish is kept with the session, so a restart does not call it ready.
- The route remembers the address it was made for; a later build that names another address
  makes it anew.

## Run it

- Unit tests: `ds-bot/test/account.test.js` (the service mocked: code, sign-in, token, models,
  quota, sign-out, who may call which channel), `ds-bot/test/account-sign-out.test.js`,
  `ds-bot/test/account-menu.test.js`; the greeting's own tests sit in
  `ds-bot/test/model-menu.test.js`.
- A local service: `node ds-bot/dev/mock-account.mjs <port>`, which answers the three account
  endpoints and the relay-style ones; its code is `246810`. A test can make one endpoint fail
  for a while (`fail(path, status)`, `heal()`), and end or expire the session it gave.
- In the development app: put
  `{ "name": "Anbot", "baseUrl": "http://127.0.0.1:<port>", "defaultModel": "account-model-1" }`
  into `app/account.config.json` (gitignored) and start the app on throwaway folders
  (`docs/dev/start-handoff.md`). The first Main Bot's chat opens on the greeting; the walk is
  greeting → email → code (the sixth digit signs in) → the ready card.

## Checks that found real defects

- The dock must not call the `useAccount` hook the slot injects (it takes a selector, and it is
  DSH's account); it reads `actions.accountStore` through `greeting.js`'s `useAccount`. The
  tests pass a hook that throws without a selector (`harnessAccount` in `test/model-menu.test.js`).
- While the account's status is still being read, the first Main Bot without a model renders
  nothing: a model card that flashes before the greeting would look like a wrong first screen.
- A sign-in that is refused puts the reason on the card and keeps the stage; a sign-out brings
  the greeting back for that chat.
- An independent review (2026-12-06) found, and the tests now hold: a read of the service that
  failed signed the user out and deleted the refresh token (the account menu asks for a fresh
  status when it opens); two sign-ins at once made two credentials; a sign-in under another
  address used the first account's key; the shell let the team page go whenever `ready()`
  refused, also under a start window already in its hand-off (`docs/dev/start-handoff.md`).

## Pitfalls

- The mock account has no model endpoint, so the Main Bot's own opening message fails right after
  the sign-in (“这一轮运行失败了”). That turn is upstream behaviour (`roster.js` releases a new
  Main Bot's greeting once it has a model); the failure belongs to the mock.
- Loopback `http` is allowed for the service's address so a local mock can be used; anything
  else must be `https` (`account.js`, `serviceOrigin`).
- Never write the service's real address, an account or a code into the repository, a log or a
  report.
