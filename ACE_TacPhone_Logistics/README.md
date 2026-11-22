# ACE TacPhone Logistics

A shared supply-request queue for the squad: anyone can file a request
(description + a marker or raw position), the requester and the logistics
workers track its progress through the state machine, and every request owns
a public Messenger room so the crew can coordinate the pickup.

The queue, the progress states and the player roles are **server-authoritative**
(`addons/tacphone/apps/logistics`); this web app is a view on the server
state. The design is `plans/PLAN_LOGISTICS.md`; the game-side README is
`addons/tacphone/apps/logistics/README.md`.

## Features

- **Queue panel** (`ACE_TacPhone_Logistics`): one row per request with state
  badge, requester, location and creation time (UTC epoch rendered in the
  viewer's local time); a "Mine" badge for the local player's requests,
  matched on the stable player UID (`gameInfo.playerUid`, never the
  session-local `playerId`);
  All / Open / Done filters (closed requests — done and cancelled — count as
  Done).
- **Roles**: the segmented Player / Worker control in the panel header sends
  `SetRole`; the same role is a host option (the Options panel), so it can be
  switched without the queue open. Workers additionally get the progress-state
  control on every row and may cancel foreign requests.
- **New-request dialog**: description (≤ 500 chars, required) and a location
  picked from the Map (`map.pickPosition({ allowMarkers: true })`): an
  existing marker or a tapped position. Sending stays pending until the
  matching `Logistics.Request.Upsert` push arrives.
- **Detail view**: full state history with actor names, "Show on map",
  "Open chat" (joins the request's public room in the Messenger, then opens
  it), and cancel.
- **Notifications**: toasts with the `inGame` option (phone closed) when an
  own request changes state or when a new request is filed.
- Pushes are handled page-wide (module-level `CommandRegistry`), so the queue
  stays in sync even while no panel is mounted.

## File map

| Item | Path |
| --- | --- |
| Web entry point | `src/main.tsx` (exports `apiVersion`, `init()`, `GetTacPhoneApps()`, `OnMessageFromGame`) |
| Queue panel | `src/LogisticsPanel.tsx` |
| Row, detail, history, badge, role control | `src/components/RequestRow.tsx`, `RequestDetail.tsx`, `HistoryList.tsx`, `StateBadge.tsx`, `RoleControl.tsx` |
| New-request dialog | `src/NewRequestDialog.tsx` |
| Cross-app links (Map pick, show-on-map, open chat) | `src/MapLink.tsx` |
| Page-wide runtime state (no React) | `src/LogisticsModule.ts` |
| Render-facing snapshot (the React bridge; views must read from it, never the module's mutable fields) | `src/useLogistics.ts` |
| Pure helpers (formatting, filters) | `src/requestModel.ts` |
| Wire types + command/push constants | `src/types.ts` |
| Panel id + app name | `src/api.ts` |
| Localized text helper | `src/i18n.ts` |
| Game addon | `addons/tacphone/apps/logistics/` |
| Build output (git-ignored) | `addons/tacphone/apps/logistics/data/ace_tacphone_logistics.js` |
| Package config | `package.json` |
| Tests | `test/` (unit, live protocol, stubbed browser UI) |

## The web ↔ game protocol

Everything goes through `window.TacPhone.networking` with
`a: 'ACE_TacPhone_Logistics'`. Every request answers `{ ok: true, pending:
true }`; the result arrives as a push, and rejections arrive as an `Error`
push.

### Requests

| `c` | Fields | Result push |
| --- | --- | --- |
| `GetLogisticsState` | — | `Logistics.State` snapshot |
| `CreateRequest` | `description`, `location { kind, marker, position }` | `Logistics.Request.Upsert` |
| `SetRequestState` | `requestId`, `state` (workers only) | upsert, or `Error` |
| `CancelRequest` | `requestId` (requester or any worker) | upsert `cancelled`, or `Error` |
| `SetRole` | `role: "player" \| "worker"` | `Logistics.Role.Changed` |

### Pushes

| `c` | Payload |
| --- | --- |
| `Logistics.State` | `{ requests: [...], roles: { uid: role } }` — full snapshot |
| `Logistics.Request.Upsert` | the request record (creation or any change) |
| `Logistics.Request.Remove` | `{ id }` — debug reset only |
| `Logistics.Role.Changed` | `{ uid, role, name }` — role is `player`, `worker` or `left` |
| `Error` | `{ request, message, requestId? }` — a blank `message` (`""`) clears the page's error banner (the debug reset sends it) |

Pushes are ungated broadcasts (the queue is event-driven and the interest is
held only by pages, never by a dedicated server); the module replaces its
request map with the snapshot and merges upserts/removals on top.

### Interests

| Interest | Held by | Effect |
| --- | --- | --- |
| `ACE_TacPhone_Logistics.requests` | the module while any panel is mounted | bookkeeping only today (the server pushes ungated); it will gate any future demand-driven work |

Acquired in the module lifecycle with `window.TacPhone.interests.acquire()`;
reference counted so StrictMode double mounts stay balanced.

### Cross-app links

`MapLink.tsx` reaches the other apps exclusively through
`window.TacPhone.interApp.resolveAsync()` with local structural copies of
their service types (never an import of the app folders):

- `map.pickPosition({ allowMarkers: true })` — the location pick; a missing
  Map app or a Map build without the method degrades to the `MapMissing`
  banner instead of a broken dialog.
- `map.focusMarker(name, { highlight, fallbackPosition })` /
  `map.flyTo(...)` — "Show on map", falling back to the snapshotted position
  when the marker is gone.
- `messenger.joinRoom(roomId, "")` + `messenger.openRoom(roomId)` — "Open
  chat"; the room is public (empty invite key), so the join only needs the
  same-side check.

## Styling

`src/components/LogisticsStyles.module.css` is token-only (the former `--log-*`
palette and purple accent are gone). Queue rows, filters, the role switch and the
new-request sheet use the field-terminal geometry, and state badges use the
shared state mapping with the localized state word always visible. See
[`../AGENTS/style.md`](../AGENTS/style.md).

## Tests

- `npm run test:unit` (root) includes this app's
  `test/run-unit-tests.mjs` (pure helpers in `requestModel.ts`).
- `npm run test:logistics` — the live protocol suite
  (`test/run-tests.mjs`); needs the debug game with the host on port 8001.
- `npm run test:logistics-ui` — the Playwright UI suite
  (`test/run-browser-tests.mjs`), which mounts the app from source against a
  stubbed `window.TacPhone` and therefore needs neither Arma nor a web host.

## Build

Build from the workspace root (`websource/`):

```powershell
npm run build:apps          # all apps, release
npm run build:apps:debug    # all apps, debug
npm run build:debug -w ace-tacphone-logistics   # this app only
```

The bundle is copied into `addons/tacphone/apps/logistics/data/` by
`scripts/copy-data.mjs`; run `hemtt build` from the ACE3 root afterwards.
