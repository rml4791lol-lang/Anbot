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
| App | `app/account.config.example.json`, `app/src/main.mjs`, `app/scripts/before-pack.mjs` | the service's address and the default model come from a file that is not committed; the app passes them to the host as `ANBOT_ACCOUNT` |

A build without the config file carries no account service and shows the model card as before.

- When the packaged configuration lists models, the route exists from the first start
  without a key; its models are listed as needing one until the key is set; the first screen
  asks for the key, or for a sign-in where the account service is set up.

## Run it

- Unit tests: `ds-bot/test/account.test.js` (the service mocked: code, sign-in, token, models,
  quota, sign-out, who may call which channel), `ds-bot/test/account-sign-out.test.js`,
  `ds-bot/test/account-menu.test.js`; the greeting's own tests sit in
  `ds-bot/test/model-menu.test.js`.
- A local service: `node ds-bot/dev/mock-account.mjs <port>`, which answers the three account
  endpoints and the relay-style ones; its code is `246810`.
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
- An account service that cannot be reached used to sign the user out on the first status
  read (#148): `status()` took every failure of `self()` for an expired session. Only the
  service's own refusal ends a sign-in now: a 401 that a refresh could not cure, and a 401 or
  403 on the renewal itself. A service that cannot be reached, that fails, or that answers a
  renewal with any other status leaves the sign-in standing: the answer says `unreachable: true`
  and carries no quota, and the service is not asked again for the cache time unless the
  caller asks for a fresh answer.
- The status is a read, so a window that cannot write the team may run it. Such a window does
  not end a sign-in the service refused: it shows the user as signed out and leaves the stored
  one for the window that can write. Once it can write again it reads what is stored once more
  and asks the service again, and ends the sign-in there when the service still refuses it: a
  sign-in the other window made meanwhile is kept.
- A sign-in the service ended leaves the route's key in place, with the record that says Anbot
  made the credential for it. The credential neither expires nor has a quota of its own, so the
  Bots go on working; only signing out removes it, also the sign-out after a later sign-in. A
  window reads that record before it signs in, so the sign-out removes the credential even when
  nothing read the status first.

## Pitfalls

- The mock account's model endpoint serves no real model, so a turn on the route it sets up
  fails (“这一轮运行失败了”). The failure belongs to the mock. The first Main Bot sends no
  opening message, so nothing runs by itself right after the sign-in.
- Loopback `http` is allowed for the service's address so a local mock can be used; anything
  else must be `https` (`account.js`, `serviceOrigin`).
- Never write the service's real address, an account or a code into the repository, a log or a
  report.
