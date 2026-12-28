# A simulated Telegram

A Telegram server on this machine: the state of accounts and chats in memory, the API methods over it, and a data centre that speaks real MTProto.
The app talks to it with no account, no Internet and no `FLOOD_WAIT`, and a test may break the connection whenever it likes.

| Layer | Files | Runs in |
|---|---|---|
| World: accounts, chats, messages, journals (`pts`) | `world.ts` | anywhere: no clock, randomness or I/O of its own |
| API methods | `server.ts`, `methods/*.ts`, `media.ts` | the same |
| People and chats by name | `scenario.ts` | the same |
| MTProto over WebSocket, faults | `mtproto/` | Node |

## By hand

    node src/tests/sim/mtproto/cli.ts --port 9300        # the people of mtproto/demo.ts, or --scenario file.ts
    TWEB_PREVIEW=1 pnpm start                             # over HTTP even with a certificate in certs/; then http://9300.sim.localhost:<port>/

Sign in with a phone number the first command prints; the code is always `12345`. Two people need two browser profiles. The host names the
simulator's port (`src/config/simulator.ts`) and gives it a storage of its own: an account signed in on `localhost` is not touched. Only a dev
server and the suites' own build read it: any other bundle on that host is the ordinary client of the real Telegram.

## A browser test

`pnpm test:sim` (`playwright.sim.config.ts`) runs `e2e/sim*.spec.ts` in Chromium, with `SIM_ALL_ENGINES=1` or on CI in Firefox and WebKit too, on the cached static build
the popup suites use (docs/agents/testing-and-tooling.md): the first run after an edit of the app builds it again, the next ones start at once. The fixture makes a world per test and records every page's video
(`test-results/<test>/video`):

    test('a message arrives', async({simWorld}) => {
      const world = await simWorld({
        users: {me: {contacts: ['bob']}, bob: {}},
        messages: [{from: 'bob', to: 'me', text: 'Hi'}]
      });
      const page = await world.open('me');                                                // signed in; open() with nobody is the sign-in page
      await openChat(page, 'Bob');
      world.as('bob', 'messages.sendMessage', {peer: 'me', message: 'You there?'});       // somebody without a browser
      await expect(bubble(page, 'You there?')).toBeVisible();
      expect(world.texts('me', 'bob')).toEqual(['Hi', 'You there?']);                     // what the server has
    });

`SIM_WORKERS=4` runs four tests at a time. `SIM_LOG=1` prints every call and the type of its answer. A test fails when the simulator itself does (`dc.errors`); a method nobody has written yet answers
`METHOD_NOT_SIMULATED` and is listed in the test's annotations.

## Faults

    dc.faults.onCall({match: 'messages.sendMessage', loseAnswer: true})       // done, the connection breaks before the answer
    dc.faults.onCall({match: /^messages/, error: {code: 420, type: 'FLOOD_WAIT_5'}, times: 3})
    dc.faults.onUpdate({match: /updateNewMessage|updateShortMessage/, drop: true})  // a hole in the pts
    dc.disconnect(); dc.setOffline(true); dc.changeSalts(); dc.forgetTempKeys()

All the rules: `mtproto/faults.ts`. A plain private message is pushed as `updateShortMessage` unless `server.shortUpdates` is off.

## With no network at all

`new SimServer({now, seed, scenario}).connect(userId).invoke(method, params)` answers synchronously and takes and gives objects the way `invokeApi` does.
The same scenario, clock and calls give the same answers.

## A new method

`defineMethods({'messages.x': ({world, userId}, params) => answer})` in the file of its area, imported by `index.ts`. State changes go through `World`:
`changeAccount` / `changeChannel` for updates with a `pts`, `tell` for the ones without, `push` for the ones nobody gets later; the journals then
feed both the pushes and `updates.getDifference`. The encoder is strict: an answer with a missing field or a wrong type is an error of the test.
`e2e/simFuzz.spec.ts` does random things under random faults and compares the screen with the server after every round: `SIM_FUZZ=7 pnpm test:sim simFuzz` runs seed 7, `SIM_FUZZ=1-20` twenty of them. What a seed does is always the same, when the faults hit is not: repeat a failing one (`--repeat-each=8`).

`onServer(setup)` is for a feature that adds something of its own to every message or chat given out (`reactions.ts`, `polls.ts`, `stories.ts`). `testing.ts`
has what a unit test needs to call a method as an account.
Files here run in bare Node too: `.ts` in relative imports, no enums, no parameter properties, no aliases but in `import type`.
