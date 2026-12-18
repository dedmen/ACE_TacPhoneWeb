# Messenger app (`MessagingApp` and the game-side `Messaging` app)

Read this when changing the Messenger web app or its game-side server. The app
contract and packaging rules are in [`apps.md`](apps.md); the game-side wire and
behaviour reference is
[`../../apps/messaging/README.md`](../../apps/messaging/README.md).
UI text uses `window.TacPhone.localization.t()` with the `Messenger` container of
the add-on stringtable; see [`localization.md`](localization.md).

## File map

| Area | Path |
| --- | --- |
| Web entry, registration, `OnMessageFromGame` | `MessagingApp/src/main.tsx` |
| Panel UI | `MessagingApp/src/MessengerApp.tsx` |
| Chat store | `MessagingApp/src/state/ChatStore.ts` |
| Room/message helpers | `MessagingApp/src/state/roomUtils.ts`, `publicRoomUtils.ts` |
| Request/push names and wire types | `MessagingApp/src/protocol.ts` |
| Public inter-app contract | `MessagingApp/src/api.ts` (generated `dist/ace_tacphone_messaging.d.ts`) |
| Inter-app service | `MessagingApp/src/service.ts`, `dialogBus.ts` |
| Notifications | `MessagingApp/src/notifications.ts` |
| Debug helpers | `MessagingApp/src/debug.ts` |
| Components | `MessagingApp/src/components/` |
| Game-side server | `../../apps/messaging/functions/` |
| Game-side registration | `../../apps/messaging/ace_tacphone_apps.hpp` |

## Web app

- `main.tsx` exports `apiVersion`, `GetTacPhoneApps()` (panel id `Messaging`,
  title `Messenger`) and one `OnMessageFromGame` routed through
  `window.TacPhone.utils.CommandRegistry`.
- `ChatStore` is module-scope and keeps chunked `ChatState.*` sync,
  `Room.Upsert` / `Presence.Changed` / `PlayerList.State` merging, optimistic
  sends reconciled through `clientMessageId`, failed sends, visibility-aware
  unread counts, active
  room, panel/page visibility and reconnect `Hello` + re-sync.
- Commands the page sends: `Hello`, `RequestChatState`, `GetPlayerList`,
  `SetClientPresence`, `CreateRoom`, `AddParticipants`, `RemoveParticipants`,
  `SendMessage`, `ForwardMessage`, `InviteToRoom`, `JoinRoom`,
  `GetPublicRooms`, `SetRoomPublic`.
- Pushes the page handles: `ChatState.Room`, `ChatState.Done`, `Room.Upsert`,
  `Message.New`, `Presence.Changed`, `PlayerList.State`, `PublicRooms.State`,
  `Error`. The debug-only `Debug.RoomInfo` snapshot is not registered: the game
  sends it to the requesting test client, never to a page.
- Sync robustness: a `ChatState.Room` chunk rebuilds the room's list from its
  chunk buffer plus pending optimistic sends and non-pending live messages the
  buffer does not contain (matched by `message.id`), so a `Message.New` that
  lands between chunks is neither lost nor duplicated. A `Message.New` for an
  unknown room is dropped outside a sync (a late duplicate for a removed room;
  the server pushes messages only to participants, who always receive the
  room's state first) — except a room invite, which reaches the invitee before
  they ever get a row for that room: the store builds the placeholder room
  (named from the invite) the pre-sync code used. The placeholder does not
  list the local player as a participant (the server counts them in only on
  join), so the composer stays disabled and the invite card offers "Join".
  While a sync is in flight an
  unknown-room message is kept without a room row so the room's chunk picks it
  up; `ChatState.Done` drops it if the room never arrives. The
  `ChatState.Done` `rooms` count is cross-checked against the received
  chunks (a console warn on mismatch means a chunk never landed). Unjoined invite
  placeholders survive a full sync: `ChatState.Done` rebuilds them from the
  invite message, because the server never syncs a room the local player has
  not joined.
- Presence values from `Presence.Changed`, `PlayerList.State` and `Hello` are
  validated against `available`/`minimized`/`offline` at the store boundary
  (`isKnownPresence` / `normalizePresence` in `publicRoomUtils.ts`): an
  invalid value is ignored or coerced to `offline` instead of reaching the
  label lookup, which would throw at render.
- `lastError` is scoped to its command by `lastErrorRequest` (the `Error`
  push's `request` field). The room list's join-denial banner shows the
  settled join's own error and only falls back to a `JoinRoom`-scoped
  `lastError`; the server's generic side-rule denial literal is shared
  with `state/joinDenied.ts` (`JOIN_DENIED_MESSAGE`, in sync with
  `fnc_serverJoinRoom.sqf`). The server echoes the request's `roomId` into the
  `Error` push, so a `JoinRoom` denial settles only the pending join whose
  room it names; a denial without a room id fails every in-flight join.
  A `CreateRoom` error settles **every** pending create by design (the
  request carries no room id to echo); see the note on
  `failPendingRoomCreates`.
- `roomMatchesCreate` additionally requires every explicitly requested player
  to be a participant of the announced room, so concurrent creates do not
  cross-match. A pending create only settles on a room that was not in the
  local list when it was sent — except a direct create, whose deterministic id
  can re-announce a room the page already lists (reviving a left direct room).
- The chat pane renders a bounded tail of the room's messages (last 100) with
  a "Show older messages" button above it that grows the window; the full list
  always stays in the store (`getMessages()` is unaffected).
- Room invites use the chat object kind `messaging.room_invite` with
  `{ roomId, roomName, inviteKey?, kind?, inviterName? }`.
- Public rooms: a `group` room with an empty `inviteKey` is public; the game
  derives `isPublic` in its room payloads and `ChatStore` keeps a separate
  `publicRooms` slice (never merged into `rooms`). `GetPublicRooms` is sent in
  the mount/reconnect handshake and every `PublicRooms.State` push replaces
  the slice wholesale; a room leaves the section as soon as it enters `rooms`
  (and is never re-added locally). `joinRoom()` settles from the
  `ChatState.Room` sync of the joined room, an `Error` push for `JoinRoom`, or
  a 5 s timeout. The room list renders a "Public rooms" section with one-tap
  join, the chat header has a creator-only "Make room public" / "Make room
  private" toggle (`SetRoomPublic`), and the create dialog offers a "Public
  room" checkbox (group specs only). The `messenger` service exposes
  `getPublicRooms()` and `joinPublicRoom(roomId)`.
- Chat objects are stored compressed (`MessagingApp/src/objectCodec.ts`): the
  `SendMessage` payload carries `kind`/`version`/`preview` plus a
  gzip+base64 envelope `__tacphoneObject { v: 1, codec: 'gzip', enc: 'base64', d }`
  holding `{ data, action }`. Payloads under 512 JSON characters, and payloads
  that do not shrink, stay plain; an object that already has the envelope is
  never compressed again (forwarding). `ChatStore` decodes every `Message.New`
  and `ChatState.Room` object through a FIFO push queue, caches decoded payloads
  and enforces `MAX_ENCODED_MESSAGE_CHARS` (96 KiB per message) before sending;
  a broken payload falls back to `{ kind, version, preview }`. The game
  stores the envelope opaquely but caps `SendMessage`
  (`MESSAGING_MAX_MESSAGE_CONTENT` content chars,
  `MESSAGING_MAX_MESSAGE_OBJECTS` objects, `MESSAGING_MAX_OBJECTS_SIZE`
  total, all in `apps/messaging/script_component.hpp`), above this app's
  96 KiB self-limit.
- Composer position attachment: when `window.TacPhone.apps.knownApps` contains
  `ACE_TacPhone_Map`, the composer shows an attach button. The flow
  (`MessagingApp/src/positionObject.ts`) reuses a mounted `map` panel
  (`interApp.list('map')`) or opens `ACE_TacPhone_Map` with `openIfMissing`,
  then calls `pickPosition({ allowMarkers: true })`; `null` is a user cancel
  and keeps the previously attached position. The attached position renders as
  a chip above the input (rounded coordinates plus a remove button) and is
  sent with the message as a `map.position` chat object
  (`{ position: [x, y] }`, version 1); sending is allowed with an empty text
  when a position is attached. The stored preview holds the rounded
  coordinates, the "Map position" subtitle (a Map container key), a
  self-contained crosshair icon and the sender accent. The object carries no
  serialized action: its one action (route to the position) is granted only
  while a GPS panel is mounted, by the Map app's `map.position` renderer (see
  "Object renderers and activation"); without it the card is a plain,
  non-interactive position display.
- The `messenger` service (version `1`) implements `MessengerApi` and is
  registered from the panel lifecycle. `shareObject()` opens the target selector
  through `dialogBus.ts` and resolves on send or cancel; other apps register
  chat-object renderers through `registerObjectRenderer()`.
  `getMessages(roomId)` returns the currently loaded messages with stored chat
  objects already decoded; use it for cross-app actions and for debug
  inspection of reproducible payloads (`map.gps_route`, future position
  messages).
- Notifications: `Message.New` and invites raise `sound: "message"` banners and
  route to the room through `interApp.resolveAsync({ service: 'messenger',
  panelId: 'Messaging' })`. The unread badge mirrors that rule: a message
  counts as unread when its room is not the active one or the panel/page is
  hidden or unfocused, and the active room's badge clears when it becomes
  visible again (`setPanelState`).
- `Messaging.Debug.*` helpers exist only when `gameInfo.isDebug()` is true (an
  `__A3_DEBUG__` game build and the mission/server `allowDebug` setting). The
  debug toolbar requires those helpers.
- Layout: two panes (room list + chat) on a wide panel; below 560 px it switches
  to one pane with a back button.
- Scrollbars: `styles/theme.module.css` sets `scrollbar-color` and styles the
  WebKit scrollbar pseudo-elements. The in-game Chromium otherwise uses overlay
  scrollbars, which hide the gutter when the panel is too short for the room or
  message list. Keep the styling on `.theme` so dialogs (portaled to
  `document.body` with their own `.theme` root) inherit it too.
- Audio: `window.TacPhone.audio` synthesises the `message`, `alert` and `success`
  presets with Web Audio; there are no sound assets. The Playwright scenario
  `audio-notifications.test.mjs` plays all three (audible in a headed `--slow`
  run), checks the 400 ms per-preset cooldown and the `enumerateDevices`/
  `setSinkId("")` contract.

## Game side

`addons/tacphone/apps/messaging` is a server-authoritative backend: rooms,
messages, invites, forwarding, presence, player list, side filtering and debug
commands. The web app sends requests with `a: "Messaging"`; the server pushes
room/message/presence updates to interested clients. The game half of the
protocol, state model, persistence status and debug commands are documented in
[`../../apps/messaging/README.md`](../../apps/messaging/README.md).

Server trust (2026-12-18): relayed uids carry no sender identity, so
`fnc_serverHandleRequest` resolves the claim to a connected player and
enforces a first-wins client-id -> uid binding (`GVAR(serverClientUid)`,
bound at `SetClientPresence`, released on disconnect; `"local"` is the
per-machine in-game page and stays unbound). Group tracking and engine-event
group joins validate the group's side against the creator's through the
`messagingAllowEnemyChat` gate; an unresolvable creator denies.

External room producers: the Logistics server creates one public room per
request (`Logistics <id>`) and makes it public through
`fnc_serverSetRoomPublic` — the requester is the room creator, which the
function requires. The coupling lives in
[`../../apps/logistics/functions/server/fnc_serverRoomAccess.sqf`](../../apps/logistics/functions/server/fnc_serverRoomAccess.sqf)
behind an `isNil` guard; the messaging functions stay `Public: No`.

## Tests

`MessagingApp/test/` has two tiers:

- **Unit, game-free:** `npm run test:unit` runs
  `MessagingApp/test/run-unit-tests.mjs`, which bundles
  `test/unit/object-codec.unit.mjs` in memory through
  `ACE_TacPhone_Main/test/lib/ts-module.mjs` and exercises the codec against a
  `node:zlib` stub of `window.TacPhone.utils`: small payloads stay plain, large
  ones become the gzip envelope, decoding restores `data`/`action`, a corrupted
  payload keeps the preview, forwarding is idempotent, and the decode cache is
  bounded. It also pins `checkEncodedObjects()` /
  `MAX_ENCODED_MESSAGE_CHARS` (the size helper `ChatStore.sendMessage()` uses to
  reject oversized objects). It also bundles
  `test/unit/public-room-utils.unit.mjs`, which pins the pure public-room list
  helpers in `src/state/publicRoomUtils.ts`: tolerant parsing of a raw
  `PublicRooms.State` payload, newest-activity sort with `id` breaking ties,
  pruning rooms the local player already has, and the case-insensitive
  name/participant search. It also bundles
 `test/unit/position-object.unit.mjs`, which pins the composer's
 `map.position` contract: kind/version, the stored shape without a
 serialized action, and the pick flow (a mounted panel is reused, a panel
 is opened when none is mounted, a cancel resolves `null`, and a provider
 without `pickPosition` rejects). No game, no browser, no Arma.
- **Live, game needed:** the Node WebSocket suite needs a running
  `__A3_DEBUG__` game with the TacPhone host on port 8001. The shared test
  runner exports and trusts the local HTTPS certificate automatically and prints
  its PEM path; `NODE_EXTRA_CA_CERTS` is only for manual Node runs. It exercises rooms, messages,
  forwarding, invites, groups, group events, AI groups, leave, presence, side
  filtering, public rooms, reconnect sync and map-marker sharing through fake players; see
  [`../MessagingApp/test/README.md`](../MessagingApp/test/README.md). It is not part
  of `npm run check`.

## Object renderers and activation

An app that provides a chat object kind registers a `MessengerObjectRenderer`:

```ts
interface MessengerObjectRenderer {
    kind: string;
    describe(data, storedPreview): ChatObjectPreview | undefined | Promise<...>;
    activate?(data): void | Promise<void>;
}
```

- The decoded `data`/`action` is deep-frozen once at decode time (and cached
  in `objectCodec.ts`); the same frozen objects reach every card and
  activation of a message. Treat them as read-only — a renderer that mutates
  them corrupts the shared cache entry for every other view of the message.
- `describe()` renders the card while the provider is mounted; the stored
  `preview` is the fallback after a reconnect or when the provider is closed.
- `activate()` owns the entire click behavior of that kind, including stale or
  deleted targets. Messenger only invokes it and reports a rejection in the card.
- The serialized `action` on the chat object is the fallback when no renderer is
  registered. Messenger routes it through `interApp.resolveAsync()` and treats a
  `false` result as "no longer available".
- `preview.actionLabel` (optional) renders the card's action as a labelled
  chip instead of the generic open icon. The Map app's `map.position`
  renderer supplies it ("Show me how to get there") only while a GPS panel is
  mounted; its `activate()` resolves the `gps` service with `openIfMissing`
  and calls `startRouteTo(position)` — the shared-route activation path
  without the preview step. Because the object itself stores no action, the
  same message renders as a non-interactive position card without a GPS panel.
- Messenger source must not contain map-specific (or any other app-specific)
  routing. The provider app handles it: for `map.marker` and `map.position`
  this lives in `ACE_TacPhone_Map/src/MessagingBridge.ts` (the position
  object's contract in `src/MapGps/PositionChatObject.ts`). The `radio.frequency`
  object is produced and rendered the same way by the Radio app
  (`ACE_TacPhone_Radio/src/MessagingBridge.ts`); Messenger stays generic.

## Known limitations

- Game-side persistence in `missionProfileNamespace` is scaffolding only and
  disabled; save triggers, migration and size limits are undecided.
- Relayed game commands answer `{ ok: true, pending: true }` immediately. Flows
  that need the server result synchronously (the new `roomId` of `CreateRoom`,
  `JoinRoom` or forward-to-new-room) do not get one; the push carries the room,
  but the dialogs cannot select or report it from the response.
- `GetPlayerList` is answered by a `PlayerList.State` push; the request reply has
  no list, so the store keeps the pushed state instead of applying an empty one.
- Participant `groupColor` is empty until a future group member colour system.
- The last open room is not remembered across remounts.

## Styling

- The app has no palette of its own: `styles/theme.module.css` scopes type,
  box-sizing and scrollbars, and every colour comes from `--tp-*`. Do not add
  `--mss-*` variables back.
- Use the host kit where it fits (`Icon`, `StatusBadge`, `Notice`, `Dialog`,
  `Sheet`) and wrap portalled content in `components.ThemeRoot`.
- Room rows, message blocks and the composer use the terminal geometry: 2 px
  radii, 1 px rules, an amber left bar for selection/own messages, mono
  timestamps and previews. There are no bubble tails or pill badges.
- Keep the roles, accessible names and test text used by
  `npm run test:messaging`/`test:messaging-ui` (`New chat`, `Messenger debug
  tools`, dialog names).
