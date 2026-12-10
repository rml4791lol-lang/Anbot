# Account: an email and a code

The user signs in with an email and a six-digit code; the first code for an address makes its
account. The service behind it stays out of sight: the interface says “Anbot account” and never
names a relay, a token or a key. What is decided is in `docs/plans/2026-12-06-start-greeting-and-entrance.md`
(behaviour and the service's endpoints); this note is how it is built, run and checked.

## Where it lives

| Part | File | What |
| --- | --- | --- |
| Host | `ds-bot/src/features/account/host/account.js` | the five channels (`account-status`, `account-send-code`, `account-sign-in`, `account-prepare`, `account-sign-out`): talks to the service, keeps the session in DSH's credential store, makes the route and its key, reads the quota |
| Wiring | `ds-bot/src/host/channel.js`, `ds-bot/index.js` | the channels; the four writes are local-only (`ACCOUNT_WRITES`) |
| Actions | `ds-bot/src/client/team-actions.js`, `ds-bot/src/client/index.js` | `accountStatus`, `accountSendCode`, `accountSignIn`, `accountPrepare`, `accountSignOut`; `index.js` adds the client's store as `actions.accountStore` (`createAccountStore`, `greeting.js`) |
| First screen | `ds-bot/src/features/onboarding/client/greeting.js` | the greeting, the sign-in card, the one live line, the ready card |
| Entry | `ds-bot/src/features/models/client/model-menu.js` (`ModelChoiceDock`) | opens the greeting where an account service is configured and nobody is signed in; otherwise the model card |
| Menu | `ds-bot/src/features/account/client/account-menu.js` | sign out, the quota; the way in opens the first Main Bot's chat, and is offered only while that chat opens on the greeting |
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
- Why a setup did not finish is kept with the session, so a restart does not call it ready. A
  retry that fails ends with a status that says why, as a sign-in does; the reason is replaced
  only when the models are the account's.
- The route remembers the address it was made for. A route made for another address, or made
  before anything recorded its address, is made anew. Where DSH cannot remove a route, it
  stays and only gets the key.
- After a read that failed, a status that is not asked for fresh waits before it asks the
  service again, so a start without a network is not one slow attempt after another.
- A status read remembers the sign-in it began under. An answer that arrives after another
  sign-in or a sign-out changes nothing: it neither stands in for the account's own read nor
  ends the sign-in, however it failed.
- A sign-in the service ends while it is still being set up is over: the caller hears why,
  and nothing of it is kept.

- When the packaged configuration lists models, the route exists from the first start
  without a key; its models are listed as needing one until the key is set, and the model
  pickers say so on their rows. The first screen opens on the sign-in greeting; a user who
  has a key of their own chooses "Use my own model" there. The route is part of the
  package: one removed on the providers page is back at the next start, and a sign-in
  connects it again. The default model comes first of the listed ones, wherever the
  configuration names it; a list is kept to 500 models with the default always among them,
  and a model id is one word of at most 200 characters. A configuration that lists no
  models is different: the sign-in makes the route, the providers page does not mark it as
  the package's, and a removal is not answered with a promise that it will be back. Nor is
  a route the user adds under the same id: the page marks the package's own route, at the
  configuration's address, not any route that happens to use its id.
- The route carries `streamIdleTimeoutMs: 120000` (two minutes): DSH's pi-ai adapter waits
  five minutes by default for one silent stream read, which a user reads as a frozen turn.
  `providers.patchRoute` adds the field in place to a route made by an older build — a value
  already there is left alone — so an installed team gets the bound without a new sign-in.

## Run it

- Unit tests: `ds-bot/test/account.test.js` (the service mocked: code, sign-in, token, models,
  quota, sign-out, who may call which channel), `ds-bot/test/account-sign-out.test.js`,
  `ds-bot/test/account-menu.test.js`; the greeting's own tests sit in
  `ds-bot/test/model-menu.test.js`.
- A local service: `node ds-bot/dev/mock-account.mjs <port>`, which answers the three account
  endpoints and the relay-style ones; its code is `246810`. A test can make one endpoint fail
  for a while (`fail(path, status)`, `heal()`), end or expire the session it gave, and hold the
  next request to an endpoint until it releases it (`hold(path)`, `release(path)`): the answer
  is made then, as the service would make it at that time.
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
- The second round of that review found, and the tests now hold: a retry that failed cleared
  the reason of a setup that did not finish, so a restart called it ready; a route made
  before its address was recorded kept the old address under a new key; a quota that failed
  once stayed unread after a setup that read it; a status read answered after another
  sign-in could end the new one.
- After a sign-out the first Main Bot keeps the account's route as its model. The dock reads
  the account's status for that model too, or the chat opened with neither a greeting nor a
  model card while every turn failed on a route without a key. The read follows that state
  itself: it runs again when a Bot comes to have no model of its own while its chat is open.
- The sign-in code field once used the key `Code`, and its Chinese word overwrote the one a
  failed turn uses for its error code. It has its own key, `Sign-in code`; `test/i18n.test.js`
  holds both.
- Money with no unit price is not shown as tokens: nothing is estimated, so the quota is said
  to be unread (`quotaText`).
- A window that cannot write the team keeps in memory the session it read. Asked again after
  the service refused that session, it ended a sign-in the window that can write made
  meanwhile. A refused session is read again from the store before the service is asked next;
  nothing of the earlier read is kept (not the account the service described, not a credential
  this window remembers), and a read that is on is shared, so no caller sees half of one.

## Pitfalls

- The mock account has no model endpoint, so the Main Bot's own opening message fails right after
  the sign-in (“这一轮运行失败了”). That turn is upstream behaviour (`roster.js` releases a new
  Main Bot's greeting once it has a model); the failure belongs to the mock.
- Loopback `http` is allowed for the service's address so a local mock can be used; anything
  else must be `https` (`account.js`, `serviceOrigin`).
- Never write the service's real address, an account or a code into the repository, a log or a
  report.
