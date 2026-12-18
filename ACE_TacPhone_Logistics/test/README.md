# Logistics live protocol tests

`run-tests.mjs` drives the real WebSocket protocol against a running game
(app `ACE_TacPhone_Logistics`) and never imports app or SQF source:

```powershell
npm run test:logistics
npm run test:logistics -- --scenario create-request
npm run test:logistics -- --list
```

## Prerequisites

- Arma 3 is running a mission with the current TacPhone PBO loaded, and a
  player is in it (the suite needs the local identity from `Hello`).
- The TacPhone web host is listening on port 8001.
- The game add-on was built with `__A3_DEBUG__` **and** the mission has
  "Allow debug mode" (`ace_tacphone_allowDebug`) enabled. The setup probe is a
  `Debug.Reset`, so a rejected probe fails the suite before any scenario.
- The Messenger app is present: every request creates a public group room
  named `Logistics <id>`, and the room assertions reuse the Messenger debug
  helpers (`MessagingApp/test/lib/fake-players.mjs`).
- The runner exports and trusts the local HTTPS certificate automatically and
  prints its PEM path; set `NODE_EXTRA_CA_CERTS` only for manual Node runs.
- The live game is shared, and the suite assumes **exclusive access to the
  mission's Logistics state**: the setup `Debug.Reset` wipes the queue, role
  map, id counter and request rooms, and scenarios like `initial-state`,
  `debug-reset` and `closed-history-prune` assert that pristine state. Do not
  run it while another session or suite drives the same game.

## Scenarios

| Scenario             | Covers (plan §11)                                                                 |
| -------------------- | --------------------------------------------------------------------------------- |
| `initial-state`      | 1 — `GetLogisticsState` after the interest: empty snapshot, local role in `roles` |
| `create-request`     | 2 — `CreateRequest` (position): queued upsert, one history entry, non-empty `roomId` |
| `request-room`       | 3 — room is group-kind, empty invite key, `isPublic`, requester is the creator    |
| `fake-worker-room`   | 4 — `Debug.SetRole` on a Messaging fake worker; `Debug.CreateTestRequest` room includes the worker |
| `set-state`          | 5 — worker `SetRequestState` appends history; `player` role gets `"workers only"` and no upsert |
| `second-client-join` | 6 — a second page client joins with an empty key; the chat-state sync includes the room |
| `debug-reset`        | 7 — `Debug.Reset` pushes the empty `Logistics.State` only (no per-request `Remove`), then the blank `Error` banner clear; request rooms deleted |
| `cancel-request`     | 8 — requester and worker cancels; `"already closed"` on done/cancelled with no pushes |
| `worker-rejoin`      | H-3 — worker re-join is idempotent: no second room, no duplicate participant, `ok`, no `Error` push |
| `setrole-unchanged-noop` | M-8 — an unchanged `Debug.SetRole worker` returns `ok` with no `Role.Changed` push |
| `state-snapshot-targeting` | M-2 — the `GetLogisticsState` snapshot is scoped to the requesting player (SKIPS in a single-player topology) |
| `closed-history-prune` | M-14 — the 26th closed request prunes the oldest: `Remove` push, absent from a fresh snapshot |
| `set-state-unchanged-noop` | L-18 — re-sending the current `SetRequestState` answers `ok` with no upsert and no duplicate history entry |
| `malformed-create-request` | H-5 — a malformed `CreateRequest` payload is rejected with its specific error and a valid create still works |
| `created-sanitize` | M-1 — a bogus client-supplied `created` stores `""`, a valid one round-trips, and the queue order follows the id, not `created` |
| `malformed-request-id` | G1 — a non-string `requestId` (`SetRequestState` and `CancelRequest`) is rejected with `"request gone"` instead of aborting the dispatch |

## Protocol notes

- **Every accepted command answers `{ ok: true, pending: true }`** — except
  an unchanged `SetRole` re-assertion, which is a server no-op answering
  `{ ok: true }` with no push (M-8).
  The commands are relayed to the mission server, and the real result arrives
  as a push (`Logistics.State`, `Logistics.Request.Upsert`,
  `Logistics.Request.Remove`, `Logistics.Role.Changed`). The helpers assert on
  the pushes, not the request replies.
- **Rejected commands also push.** An `Error` push
  `{ a, c: "Error", request, message, requestId? }` is scoped to the
  requesting player for every rejected command (the suite's requests are
  always the local player's, so the test client receives it). Exact strings
  asserted: `"workers only"`
  (`SetRequestState` by a non-worker), `"already closed"` (state change on a
  done/cancelled request), `"debug disabled"` / `"Unknown Logistics command: …"`
  (the setup probe).
- **Roles are server-authoritative.** `GVAR(serverRoles)` stores `"worker"`
  only; switching back to `player` deletes the entry, so a player-role player
  has no entry in the `Logistics.State` `roles` map. Switching to `worker`
  auto-joins every open request room (Messenger has no leave-room command).
- **Times are UTC epoch seconds as strings** (`created`, history `at`).
- **The queue interest** is `ACE_TacPhone_Logistics.requests`, acquired
  through the main app's `Interest.Set`. It is bookkeeping-only: delivery is
  event-driven and ungated through the `QGVAR(serverPush)` target event
  (including `Debug.Reset`'s snapshot and blank `Error` pushes), so holding it
  is not required for a push to arrive.

## Adjusted scenarios (closest verifiable variants)

- **11.6 "existing: true for the creator".** `JoinRoom` is relayed, so the
  server's existing-participant result never reaches the page. The
  second-client-join scenario asserts the observable contract instead: the
  chat-state sync includes the room, the room lists the local player, and the
  main client receives **no** `Room.Upsert` re-broadcast (the
  existing-participant branch does not broadcast the room again).
- **11.8 "a player-role non-requester gets 'not your request'" / "a worker can
  cancel a foreign request".** With one real player every request's requester
  is the local player, and `Debug.CreateTestRequest` has no uid override
  (unlike `Debug.SetRole`), so a request with a non-local requester is not
  reachable and fake players cannot issue requests. The cancel-request
  scenario covers the worker branch of the `owner_or_worker` requirement
  (a worker cancels an open request); the player-role rejection of the same
  gating family is the `"workers only"` check in set-state.
