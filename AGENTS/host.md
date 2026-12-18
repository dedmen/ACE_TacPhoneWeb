# Host UI (`ACE_TacPhone_Main`)

Read this when changing the host page, panel system, layout, app loader,
transport, inter-app registry, interests, or notifications. App-facing rules are
in [`apps.md`](apps.md); game-side plumbing is in [`sqf.md`](sqf.md). The
user-facing overview and development setup are in
[`ACE_TacPhone_Main/README.md`](../ACE_TacPhone_Main/README.md).

## File map

| Area | Files |
| --- | --- |
| Entry, shared globals, StrictMode | `src/main.tsx` |
| Host object / API surface | `src/Backend/Host.ts`, `src/TacPhoneMain.ts`, `src/Backend/Types.ts` |
| Host-internal helpers (`withTimeout`, game path normalization) | `src/Backend/Internal.ts` |
| Host UI text helper and base-game key list | `src/Backend/i18n.ts` |
| Layout shell, app factory, chooser, error boundary | `src/App.tsx` |
| Panel/tab binding and context | `src/Panels/PanelHost.tsx`, `src/Panels/PanelContext.ts` |
| Panel directory (list/focus/open/floats) | `src/Backend/PanelDirectory.ts` |
| App chooser | `src/Panels/AppChooserPanel.tsx` |
| App discovery, loading, icons, failed apps | `src/Backend/AppDirectory.ts` |
| App runtime dependencies, shim import map, facade adapters | `src/Backend/ModuleRegistry.ts` |
| Host shared modules (`window.TacPhone.modules`) | `src/Backend/SharedModules.ts` |
| SHA-256 for the file manifest (JS fallback for non-secure contexts) | `src/Backend/Sha256.ts` |
| Transport selection and request/response | `src/Backend/Networking.ts` |
| In-game relay hub: control frames, peers, requests, terrain/texture, LAN | `src/Backend/RelayManager.ts` |
| Terrain request cache, SVG split/encode, progressive reply assembly | `src/Backend/TerrainCache.ts` |
| In-game `window.A3API` shim | `src/Backend/A3API.ts` |
| Game → app message routing | `src/Backend/AppMessaging.ts`, `src/Backend/MessageRouter.ts` |
| Inter-app registry and routing | `src/Backend/InterApp.ts`, `src/Panels/TargetChooserDialog.tsx` |
| Data interests | `src/Backend/InterestRegistry.ts` |
| Global game info (multiplayer, player id + player UID, mission/terrain, version, debug) | `src/Backend/GameInfo.ts` |
| Notifications | `src/Backend/Notifications.ts`, `src/Backend/notifyRequest.ts`, `src/Panels/NotificationHost.tsx` |
| Audio (synthesised sounds, master volume, test sound, output device) | `src/Backend/Audio.ts` |
| App options registry and Options panel | `src/Backend/AppOptions.ts`, `src/MainApps/OptionsPanel.tsx` |
| Host-owned options (audio volume + test sound) | `src/Backend/HostOptions.ts` |
| Host screen options (wake lock, fullscreen) | `src/Backend/ScreenMode.ts` (installed by `App.tsx`) |
| Reusable host components | `src/Components/ui/` (kit), `src/Components/SelectMenu.tsx` (+ `.module.css`) |\n| Dev-only UI kit gallery | `src/MainApps/UiKitPanel.tsx` (+ `.module.css`) |
| Theme tokens, shell, status strip, boot/fatal | `src/theme/tokens.css`, `src/theme/base.css`, `src/theme/flexlayout.css`, `src/theme/shell.module.css`, `src/Backend/Theme.ts`, `src/Panels/StatusBar.tsx`, `src/Panels/missionDate.ts`, `BootScreen.tsx`, `FatalScreen.tsx` |
| Built-in `main` app | `src/MainApps/main.tsx` (panels) + `src/MainApps/mainApi.ts` (`apiVersion`, `init`, host-log handler) |
| Error UI | `src/Panels/AppErrorBoundary.tsx` |
| Styles | `src/theme/*.css`, `src/Panels/*.module.css`, `src/MainApps/*.module.css` |

## Boot

1. `src/Backend/SharedModules.ts` holds the `SHARED_MODULES` namespaces in an
   internal `window.TacPhone.modules` map (`Map<string, unknown>`, keyed by the
   bare specifier such as `"react"` or `"qrcode-generator"`); `Backend/Host.ts`
   installs it as `window.TacPhone.modules`. There are no per-module window
   globals: the host import map's `data:` entries read the values back with
   `window.TacPhone.modules.get(...)`.
2. Importing `src/Backend/Host.ts` builds `window.TacPhone` from the service
   singletons (lazy and idempotent; also installed on a microtask).
3. `App.tsx` creates the flexlayout model, loads option overrides saved in the
   same layout envelope, attaches the model to `panelDirectory`, waits for
   `window.TacPhone.localization.whenReady()` (game stringtable), then loads the
   one-time `window.TacPhone.gameInfo` snapshot in parallel with the layout
   before loading apps through `window.TacPhone.apps.LoadAvailableApps()` and
   rendering the app chooser panels. Game info and stored options are available
   before any app `init()` runs.
   `src/main.tsx` decodes the bundled default stringtable before the first
   render, so the remote pairing screen has text without a game connection; see
   [`localization.md`](localization.md).
4. The app loader asks the game `{a:"main", c:"GetAvailableApps"}`, which returns
   `{ file, devfile, icon, dependencies, stringtable }` per app. Every app's
   metadata is parsed first so all dependency declarations are known, then
   `Backend/ModuleRegistry.ts` reads and imports the dependency files and
   registers the shim import map (see below). Each app module is loaded from the
   packaged file, or from `/devapps/<Name>/<devfile>` in development, imported
   through `importShim`, checked against `TACPHONE_API_VERSION`, and asked for
   `GetTacPhoneApps()`.
5. `GetGameInfo` is called once through `main` and caches multiplayer, player id
   (`playerId`, the session-local DirectPlay id), player UID (`playerUid`, the
   stable account id that roles and ownership key on), mission name,
   `worldName`, game version and the debug flag. Debug is true only
   for an `__A3_DEBUG__` build with the server/mission `allowDebug` CBA setting
   enabled. A failed request is retried once, then `gameInfo.refresh()`
   re-requests the snapshot (apps call it on reconnect) so a failed first load
   does not leave an empty identity for the page's life.

## Localization (`Backend/Localization.ts`, `Backend/Stringtable.ts`)

`window.TacPhone.localization` is the host translation store; the rules and
excluded text are in [`localization.md`](localization.md).

- `Backend/Stringtable.ts` parses the XML with `DOMParser`, maps game/browser
  language names to stringtable tags, and upper-cases keys for lookup.
- `Backend/Localization.ts` holds the active table, the bundled table
  (`virtual:tacphone-stringtable`, gzip+base64, decoded with
  `decompressFromBase64`), the per-path cache and the on-demand queue.
  `LOAD_STRINGTABLE_FILE = false` disables the runtime XML loader because HEMTT
  ships only `stringtable.bin`; the bundled table is the live source and
  `Localization.Info` only selects its language block.
- `main.tsx` awaits `loadDefaults()` before the first render. `App.tsx` awaits
  `whenReady()` after the transport is ready and re-renders on `onDidChange()`.
- A failed first `Localization.Info` does not pin the browser language for the
  page's life: `whenReady()` shares one in-flight load, and the
  `OnConnectionChange` handler replays it on the next connection while the game
  table is still missing.
- `AppDirectory.loadApps()` calls `loadStringtables()` for the distinct
  `stringtable` paths reported by app metadata before any app `init()`; while the
  XML loader is disabled this is a no-op.
- Base-game keys are not in the add-on stringtable: the host preloads
  `HOST_BASE_GAME_STRINGS` with one `localization.load()` after `whenReady()`,
  and each app does the same with its own list in `init()`.
- A failed file load logs one `console.warn` (kept in release builds) and
  switches missing keys to `main / Localization.Get`, at most 100 per request.

## App modules and dependencies (`Backend/ModuleRegistry.ts`)
`index.html` sets `window.esmsInitOptions = { shimMode: true }` in a plain
`<script>` before the module entry. A native import map must exist before the
first module is fetched and cannot be extended afterwards, but app dependencies
are only known at runtime. The host page itself stays a native module on the
native import map; only app and dependency modules go through `importShim`.

When WebAssembly is unavailable (the in-game sandbox), the shim's module lexer
falls back to an asm.js build, and V8 prints `Invalid asm.js: Unexpected token`
once when it fails to validate it. The fallback then runs as plain JavaScript;
the warning is benign and does not affect module loading.

- `AppDirectory` parses every app's metadata (including the ordered
  `dependencies: [{ name, file }]`) before importing anything, then
  `moduleRegistry.registerDependencies()` starts one `LoadGameFileText` per
  declared dependency file in parallel, decodes and imports them in declaration
  order, and only then loads the apps (in parallel).
- Identical file content is imported once: in-game the dedupe key is the
  SHA-256 of the raw game file text, computed while the modules load and awaited
  before the loader returns so the manifest is complete. The in-game page is a
  `blob:` URL, which is not a secure context, so `crypto.subtle` is unavailable
  and `src/Backend/Sha256.ts` provides the hash; `crypto.subtle` is still
  preferred where a secure context exists. Outside the game hashing is skipped
  and the normalized game path is the key.
- A dependency file is either plain ESM or `TACPHONE-BUNDLE:1:gzip:<base64>`;
  anything else fails that dependency.
- The shim is seeded with the host shared-module import map, then gets one import
  map with per-app scopes keyed by the app/dependency blob URL, so two apps can
  ship different versions of the same specifier.
- A facade core's `__tacphoneFacade` export is expanded into one tiny adapter
  module per specifier (used by the Map app's OpenLayers core).
- A failed dependency fails only the apps that declared it. A shared dependency
  that would need conflicting transitive versions reports a clear error.
- `AppDirectory.getFileManifest()` returns the SHA-256 of every app and
  dependency file read; the Remote Access panel sends it with
  `RemoteAccess.Start`, and the relay caches the files it names (see
  [`remote.md`](remote.md#file-cache)).
- Development (`IsLocalDev()`) resolves dependencies from `node_modules` through
  the Vite dev server and never reads or hashes game files.

Declaration and authoring rules are in
[`apps.md`](apps.md#runtime-dependencies).

## Layout and panels

- The page is exactly one viewport and never scrolls: `index.css` pins
  `html`/`body`/`#root` to `height: 100%` with `overflow: hidden` and
  `overscroll-behavior: none`, and `App.tsx` anchors the flexlayout shell with
  `position: fixed; inset: 0`. Do not reintroduce `100vh` (taller than the
  visible area on mobile Chrome) or margins/borders on `#root`: a scrollable
  document makes touch drags pan the page and fire `pointercancel`, which breaks
  canvas apps such as the Map's freehand drawing. Scrolling belongs inside a
  panel.
- flexlayout drives the tabs/tabsets. `src/App.tsx` is the shell; `PanelHost.tsx`
  creates one `PanelInstance` per open tab and disposes it when the tab is
  closed.
- The default layout is responsive: `defaultLayout()` in `App.tsx` starts a
  phone-width viewport (matchMedia `max-width: 640px`, checked once at layout
  creation) on a single full-width tabset, and on wider clients on the two
  side-by-side chooser tabsets. Saved layouts are never rewritten; the pair only
  ever comes from the default, which clipped the chooser grid at 390 px before
  the narrow case existed. The landscape in-game phone body (`PROFILE_W` in
  `gui.hpp`) is wide, so it keeps the pair.
- `PanelDirectory` (`window.TacPhone.panels`) is the source of truth for
  `list/get/find/focused/largest/activate/open/onDidChange`. `open()` defaults to
  a floating in-layout popup (`placement: 'tab'` docks a tab); native window
  popouts need `window.open` and are unsupported in-game.
- Every tab of a tabset stays mounted; `App.tsx` sets the model attribute
  `tabEnableRenderOnDemand: false` on every model it builds (so an old saved
  layout cannot turn it back on) and flexlayout only hides inactive tab content
  with `display: none`. A background tab therefore keeps its `instanceId`,
  registered app API, canvas and state; switching back is instant instead of
  rebuilding an app such as the Map. `interApp.resolveAsync()` still activates
  the panel, which brings it to the front, and remains the routing path for a
  panel that is not open at all or lives in a collapsed border.
- Unassigned tabs render `AppChooserPanel`: a phone-style icon grid of every
  registered panel. Clients with a precise pointer (`(hover: hover) and
  (pointer: fine)`, i.e. desktop browsers) also get a sticky search field that
  filters by panel title, app name and panel id; touch clients get the grid
  alone. Tiles use the resolved icon and only fall back to a generated monogram
  when the app has no icon or the image fails to decode, so icon and text never
  overlap; apps that failed to load are listed in a separate section. Tile
  title and owning-app name each clamp to two lines — a single-line ellipsis
  cut long bundle names ("ACE_TacPhone_…") mid-word at every grid width. The
  grid refreshes through `appDirectory.onDidChange` because icons resolve after
  the first paint.
- The persisted app choice is the tab config `panelId`. `AppChooserPanel` reads
  it back on mount, and `PanelInstance.setApp()` writes it for the next reload.
  Panel `id`s are persisted in layouts; renaming one breaks saved layouts.
- Layout persistence: `localStorage` when available (external browser), storing
  the plain JSON under `tacphone.layout`. In-game `App.tsx` gzips and
  base64-encodes the model and calls the game's `main` app with `SaveLayout`;
  `GetLayout` returns the string stored in `profileNamespace`. Both paths
  coalesce layout changes into at most one save per 5 seconds; option changes
  use a 300 ms window. The saved JSON is one envelope:
  `{ ...model.toJson(), options: { <app>: { <key>: value } } }`. Old layouts
  without `options` still load. A write that would reach the game is blocked
  until the stored layout has been read at least once: if `GetLayout` fails at
  startup, the first save re-reads it (applying the stored layout when that
  succeeds) instead of writing the default model over the user's saved one.
- `largest()` ranks only the main layout, not floating popups, because areas of
  different layouts are not comparable.

StrictMode is a root rule ([`AGENTS.md`](../AGENTS.md), never disable it):
`createLayoutModel`, app loading, layout restore, and panel instance creation
are idempotent across the double mount.

## Transport (`Backend/Networking.ts`)

The transport is chosen once at module load:

- `IsArma()` is true when the page URL starts with `blob:` (the sandboxed in-game
  browser) → `NetworkingA3`.
- Otherwise → `NetworkingWebsocket`, which connects to `wss://localhost:8001/ws`
  (served by the debug-only LAN extension). Requests are queued until open and
  time out after 30 seconds. `LoadGameTerrain`
  allows 120 seconds for the first frame and then a 60 second idle timeout that
  every terrain chunk restarts, so a slow but progressing layer transfer is not
  cut off by a fixed total timeout.

In-game requests leave through `window.A3API.SendAlert`; the hidden background
browser receives them as a `JSDialog` in
[`fnc_loadPhoneBackground.sqf`](../../functions/fnc_loadPhoneBackground.sqf) and
replies through `A3API._response`. Pushed messages reach the target app's
`OnMessageFromGame` (in-game via an `ExecJS` call, over the WebSocket as
`{k:"command", d:...}`).

### Relay hub (`Backend/RelayManager.ts`)

`NetworkingA3` constructs one `RelayManager` and owns the only app-facing
transport. The hub is the single place that knows about remote clients:

- **Transport input.** SQF calls
  `window.TacPhone.networking.OnTransportMessage(raw)` with an already encoded
  string: `RELAY:` + base64 (control JSON or `<peerId>\n<payload>`),
  `WEBHOST:` + base64 (`{s,k,d}` LAN request), or `WEBHOST_DISCONNECT:<id>`.
  `OnRelayEvent('established' | 'lost')` reports the native socket lifecycle.
- **Relay session.** Opens/closes through SQF `RemoteAccess.Start`/`Stop`,
  sends `auth` after `established`, stores a new secret through
  `GetAuthIdentity`/`SetAuthIdentity`, and sends the file manifest with
  `{t:"files", files}`. It handles `auth-ok`, `peer-joined`, `peer-left`,
  `code`, `code-used`, `share`, `share-revoked`, `error`, `ping`, `pong` and
  `send-result`. Reconnect uses 1–30 s backoff and clears peers; `Stop`
  cancels the timer and ends the relay session only — LAN debug clients keep
  their hub interests and SQF identity.
- **Request rewrite.** A remote request is forwarded with a fresh A3API key and
  recorded in `pendingRemoteRequests` (`transport`, `clientId`, `originalKey`).
  SQF receives a normal request without `__client`/`__requestKey`/`__silent`;
  the hub tags it `__sourceClient` with the originating page, which the SQF
  dispatch resolves as the client id (the hub overwrites any peer-supplied
  value). The hub correlates the reply by the local key and answers the
  originating relay/LAN client with the original key. Timeouts and disconnects
  drop the entry.
- **Terrain and texture.** `RequestTerrainSVG` is produced in the hub via
  `LoadGameTerrain` + `encodeTerrainChunks` and streamed as
  `ReplyRequestTerrainSVG` frames; `RequestTexture` uses `LoadGameFileTexture`.
  Client `Reply*` frames are ignored.
- **Interests.** The hub aggregates per-client interests and only ever sends SQF
  `"local"` for the aggregation. It uses `Interest.Set` with `active:false`
  (not `Interest.Clear`, which would clear every interest of that client). It
  also mirrors every remote `Interest.Set` to SQF under the peer's own id
  (`__sourceClient`), because the apps check per-client interest there (e.g.
  radio transmit requires it); `Client.Disconnected` clears those in SQF — sent
  on relay peer loss and on a LAN `WEBHOST_DISCONNECT`, but never by `Stop`
  (LAN debug clients keep running). Peer/client removal clears the client from
  all sets. The hub stays app-agnostic
  and forwards remote requests without per-app policy, so any interest rule
  must live in SQF.
- **Fan-out.** Every `OnMessageFromGame` is displayed locally and broadcast to
  all relay clients (`{t:"send", targets:["*"], data}`) and LAN clients
  (`WebHost.Send`, debug only). No target filtering — the hub aggregates
  interests under `"local"` (see Interests), so while any remote client holds
  an interest the hub page itself receives those pushes too. A push with no
  local subscriber is warned about once per command by `CommandRegistry`
  (re-armed when a subscriber registers), so a 10 Hz `GPS.Update` while a
  remote client holds the GPS interest logs once, not per message.
- **Panel commands.** `RemoteAccess.Start`/`Stop`/`CopyToClipboard` go to SQF;
  `Status`/`NewCode`/`ShareCreate`/`ShareRevoke`/`Kick` are answered by the hub;
  `GetAuthIdentity`/`SetAuthIdentity`/`Forward` are hub-internal SQF calls.
  `Debug.RemoteAccess` is handled here in JS, gated by `gameInfo.debug`: the
  local page and LAN debug clients may use it in debug builds (the stored
  live tests drive the relay through it); it is `forbidden` in release,
  where the flag is always false.

`LoadGameFileText`, `LoadGameFileTexture`, and `LoadGameTerrain` use the game
filesystem through the transport. The in-game Map's own terrain uses
`LoadGameTerrain` (A3API). The built-in `main` app still contains the legacy
`RequestTerrainSVG`/`RequestTexture` producer handlers, but the native relay hub
does not use them. `RelayManager` calls
`LoadGameTerrain`/`LoadGameFileTexture` itself and sends the chunk/texture frames
straight to the relay/LAN client. `LoadGameTerrain` resolves to a `TerrainData`
(`width`, `height`, `layers: [{ name, svg }]`); a legacy whole-SVG reply is still
accepted by decompressing and splitting it locally. Identical terrain requests
are coalesced in both transports: while one is in flight the next caller shares
it. The WebSocket transport never reuses a completed result, because the relay's
game host can change without this socket reconnecting. The in-game transport
keeps its completed result for the lifetime of its page instead (the page is
recreated when the game terrain changes, so the config always describes the same
terrain); this skips the `A3API` request and the ~700 ms `splitTerrainSVG()` on
every Map reopen. That cache holds at most one config's `TerrainData`. This
absorbs React StrictMode's double mount without sending two `RequestTerrainSVG`
frames.
`ReplyTerrainSVG` is not implemented by the browser transport. A game add-on
built with `__A3_DEBUG__` and the server/mission `allowDebug` CBA setting makes
`gameInfo.isDebug()` true; `ReplyTerrainSVG` then logs each layer's raw SVG size,
gzip size, base64 size, chunk count and compression ratio. The bundled in-game
page is normally a release web build, so the diagnostic uses `console.warn`
(release builds strip `console.log`). Release game builds or `allowDebug = false`
skip it. The app contract version is `2`.

### Progressive terrain layers

`Backend/TerrainCache.ts` owns the request cache, the SVG split, the send-side
chunk encoder and the receive-side multi-frame assembler; `Networking.ts` only
wires them to the two transports. `LoadGameTerrain(config, onLayer?)` accepts a
layer callback. Every layer is handed over as soon as it can be rendered,
instead of waiting for the whole reply:

- the WebSocket transport decides a layer is complete when all of its parts have
  arrived, decompresses it immediately (`DecompressionStream`, so the main thread
  stays free) and calls `onLayer` with
  `{ layer, index, count, width, height }`; the request resolves later with the
  same layers already decoded, so nothing is decompressed twice.
- the in-game transport receives one SVG document, splits it and then calls
  `onLayer` for every layer before resolving; there is nothing to stream there.
- a coalesced caller that attaches mid-transfer receives every layer that is
  still in flight, and the resolved result always contains all of them.

The WebSocket request allows 120 seconds for the first terrain frame and then a
60 second idle timeout that every chunk restarts, so a slow map that still makes
progress is not killed by a fixed total deadline.

`splitTerrainSVG()` serializes the shared shell (root attributes plus `<defs>`)
once and appends one serialized `<g>` per layer. It used to clone and re-serialize
the whole `<defs>` for every layer, which dominated the split cost on large maps.

The Map app is the only consumer: `Map.startTerrainLoad()` builds the view and
`TerrainLayerPipeline` from the first callback (which carries the terrain size)
and pushes each following layer into the pipeline. See
[`map-terrain.md`](map-terrain.md#tile-loading-pipeline).

App bundles loaded through `LoadGameFileText` are not plain JavaScript:
`Backend/AppDirectory.ts` unpacks the `TACPHONE-BUNDLE:<version>:<codec>:<base64>`
line (gzip, base64) before creating the blob URL, and fails with a rebuild
message for anything without a supported header. See
[`apps.md`](apps.md#packaging-rules). The app's blob URL is revoked once the
module has imported, in release builds only: a debug build keeps it alive so
the in-game console and stack traces can still read the source (the inline
source map maps it back to the original files).

The engine moves `ExecJS` sources through base64 and decodes them with `atob`,
so non-ASCII text in in-game replies and pushes arrives as a UTF-8 byte string
(`"Кa32"` → `"Ð\u009aa32"`). The helpers in
[`Backend/GameText.ts`](../ACE_TacPhone_Main/src/Backend/GameText.ts) repair that
at the transport boundary: `Request` parses after `decodeGameText`,
`OnMessageFromGame` walks the parsed message with `decodeGameTextDeep`, and
`LoadGameFileText` / `LoadGameTerrain` decode their text. Only contiguous
high-byte runs are decoded, and pure-ASCII strings return without copying, so
base64 payloads stay cheap. Terrain SVGs can be ~30 MB and cost one scan, plus
one copy if they contain names. Texture content from `LoadGameFileTexture` is
binary and must never be decoded. The WebSocket transport already receives
proper UTF-8 and does not decode anything.

## Inter-app registry (`Backend/InterApp.ts`)

- `register(panel, { service, version, api })` is keyed by panel instance and
  service. The returned disposer is idempotent and no-ops after the panel closes.
- `resolve()` is a synchronous snapshot of mounted panels; `resolveAsync()` is
  the routing path: it opens/activates a panel, waits for the registration
  (`waitMs`, default 3000, capped at 30000), and applies `policy`
  (`auto`/`focused`/`largest`/`first`/`ask`). `openIfMissing` requires
  `panelId`; the default placement is `float`.
- `TargetChooserDialog` installs the `policy: 'ask'` handler once from `App.tsx`.
- Everything is page-local and unauthenticated; the game cannot reach these APIs.
- The registry also owns the page-wide cross-app event bus: `publish(event,
  payload?)` delivers the event synchronously to every current subscriber of
  that name (including the publisher's own panel), and `subscribe(event,
  handler)` returns an unsubscribe function (idempotent). A publish to a name
  with no subscribers is a cheap no-op, and a handler that throws is contained
  so the remaining subscribers still run. Subscriptions are tracked per panel:
  a subscription is owned by the panel that is focused when it is made, and
  when that panel unmounts its subscriptions are dropped together with its
  registrations by the same panel listener. With no focused panel a
  subscription is page-scoped and lives until unsubscribed; apps still return
  the unsubscribe function from their effect cleanup, so the automatic drop is
  a safety net for leaked handlers. The Map app publishes `markers.changed`
  (empty payload, a ping) when its marker state settles — see
  [`map.md`](map.md#map-service-inter-app).

`resolve`/`resolveAsync` target fields:

| Field | Default | Meaning |
| --- | --- | --- |
| `service` | required | Service name to find. |
| `policy` | `auto` | `auto`, `focused`, `largest`, `first` or `ask`. |
| `version` | highest | Requested major version; a mismatch is skipped. |
| `panelId` | any | Restrict candidates to one app panel id. |
| `instanceId` | none | Explicit target (instance or tab id); wins over the policy. |
| `openIfMissing` | `false` | Open the app when nothing provides it; needs `panelId`. |
| `placement` | `float` | Placement used with `openIfMissing`. |
| `activate` | `true` | Activate the target before waiting for registration. |
| `waitMs` | `3000` | Mount/registration budget, capped at 30000. |

`resolve()` is synchronous, never waits and falls back from `ask` to `auto`.
`resolveAsync()` activates/opens and waits; `call()` throws when the service,
method or method call fails. A `PanelInfo` is a snapshot; re-resolve instead of
caching an API across panel closes.

Panel routing (`window.TacPhone.panels`):

- `open(panelId, { placement, select, tabsetId, rect, config })` returns
  `{ tabId, layoutId, tabSetId }`; `placement` is `float` (default) or `tab`.
  Floats are persisted in the layout under `subLayouts`.
- `list()`, `get(instanceId)`, `find(panelId)`, `focused()`, `largest(panelId?)`,
  `activate(instanceId)` and `onDidChange(listener)` are the query/lifecycle
  surface. `largest()` ranks only the main layout; native window popouts are
  unsupported.

## Interests (`Backend/InterestRegistry.ts`)

`acquire(name)` is page-scoped and reference-counted. The first reference sends
`{a:"main", c:"Interest.Set", interest, active:true}`; the last sends
`active:false`. On transport reconnect the registry clears its announced set and
re-announces every held interest. A `pagehide` handler sends one best-effort
`Interest.Clear` for the in-game browser. Remote interests are intercepted by
`RelayManager`: the aggregation reaches SQF as `"local"`, and each remote
`Interest.Set` is additionally mirrored to SQF under the peer's own id
(`__sourceClient`) so per-client app checks (e.g. radio transmit) see it; a
peer's `Client.Disconnected` clears those. Invalid names are rejected with a
warning; nothing throws.

## Notifications (`Backend/Notifications.ts`)

`show(options)` returns an id; `dismiss(id)` animates the banner out. Default
duration is 15 s, `0` means permanent, and at most 5 banners are kept (oldest
dropped silently). A missing or NaN `duration` falls back to the default, and a
large finite one is capped at the largest `setTimeout` delay (2^31−1 ms) so the
browser cannot clamp it to an instant dismissal. `action` is a page-local
function, not a game message. Apps can open/focus panels or call other services
from it.

Options: `title` (required), `body`, `app` (resolves a default icon), `icon`
(overrides it), `duration`, `data` (payload for `action`), `sound`
(`message`/`alert`/`success`), `action` and `inGame` (also renders the
notification in-game while the phone is closed, see below). The action may be
async. There is no persistent notification history or center screen.

`show()` plays `options.sound` once per notification through
`Backend/Audio.ts`; the sound is optional and notification behaviour is otherwise
unchanged. The audio engine throttles bursts, so several notifications shown in
the same instant can share one sound.

`options.inGame` (`InGameNotificationOptions`) additionally renders the
notification outside the phone. `Backend/notifyRequest.ts` maps it to a
fire-and-forget `{ a: "main", c: "Notify.Show", title, body?, app?, style,
chat }` request sent through `networking.Request()` after the banner is stored:
absent `inGame` sends nothing, an unknown/missing style normalises to `info`,
`chat` defaults to false, and `title`/`body`/`app` go verbatim (the game
enforces the rate limit, length caps and text stripping). The banner is never
blocked or failed by the request, and the game renders the in-game toast only
while the phone is closed. A `shown: false, reason: "rate limited"` reply logs
one `console.warn` (kept in release), a `reason: "phone open"` reply is
silent, and request failures only warn. No new host options entry is added
in v1.

`Host.Log` warnings (including "target not connected" delivery diagnostics) are
logged and shown as banners only while `GameInfo.debug` is true; this is checked
in the web UI, so a release bundle against a debug game still shows them. Errors
remain visible.

## Audio (`Backend/Audio.ts`)

`window.TacPhone.audio` is the app-facing surface (`AudioApi`):

- `play(sound)` plays one built-in preset (`message`, `alert`, `success`).
- `setMasterVolume(volume)` (0..100) sets the master `GainNode` every tone
  routes through; the host `audioVolume` option drives it (see
  `Backend/HostOptions.ts`).
- `playTestSound(volume?)` plays a short 440 Hz beep (~150 ms, gain-scaled,
  fade in/out) through the master gain; an explicit `volume` also becomes the
  master volume. It is the user-gesture path of the Options panel, so it is not
  subject to the `hasUserGesture` gate or the preset cooldown; without Web
  Audio it is a no-op.
- `enumerateDevices()` filters `navigator.mediaDevices.enumerateDevices()` down to
  `audiooutput` and returns `[]` when unsupported.
- `setSinkId(deviceId)` uses `AudioContext.setSinkId()` and rejects with a clear
  error when the browser lacks it; the selected id is remembered.
- `getOutputDeviceId()` returns that id, or undefined for the browser default.
- `speak(text, options)` uses the Web Speech API `SpeechSynthesisUtterance`.
  It is silent before the first gesture and when unavailable; `interrupt`
  defaults to true (cancels the current utterance), with optional `rate`,
  `pitch`, `volume` and `lang`.
- `stopSpeaking()` cancels the current utterance; `isSpeechAvailable()` reports
  whether `speechSynthesis` exists.

Sounds are synthesised with oscillators and gain envelopes: there are no audio
assets and no `new Audio()` elements. Every tone connects to a master `GainNode`
created with the context (the host `audioVolume` option sets it), and the graph
ends at the analyser tap in debug builds, else the destination. The single
`AudioContext` is created
lazily on the first user gesture (`pointerdown`/`keydown`/`touchstart`/
`mousedown`, installed at module load with capture + passive), and the gesture
listeners stay installed for the page lifetime. `visibilitychange` and `focus`
also resume a context that backgrounding suspended, so a returning page keeps
autonomous sounds working.

`play()` drops the sound before the first gesture: the browser autoplay policy
would only release it on some later random click. After the first gesture, a
suspended context keeps **at most one pending preset**: `play()` stores it,
resumes, and schedules it when `resume()` settles within ~500 ms; otherwise the
pending sound is dropped. A running context plays immediately. The per-preset
cooldown (400 ms) is the burst guard. Without Web Audio the engine logs one
warning and becomes a no-op. The Web Speech API follows the same gesture gate;
speech is dropped before the first user interaction, and `stopSpeaking()` is a
no-op when the API is missing.

`Backend/AudioTestHooks.ts` installs `window.__TACPHONE_AUDIO_TEST__` only in
the Vite dev server or a game debug build (same pattern as the Map's
`__TACPHONE_MAP_TEST__`); `Host.ts` calls it after the host object is built.
The same bootstrap installs `window.__TACPHONE_DEBUG_EVAL__`, an indirect
`eval()` that throws unless `gameInfo.isDebug()` is true. It exists only for
live page inspection; app code must never call it. It
exposes `getState()` (`state`, `currentTime`, `hasUserGesture`, `pending`,
`scheduled`, `completed`, `lastPeak`), `play(sound)`, `suspend()`, `resume()`
and `renderOffline(sound)`. Enabling it also turns on a debug analyser tap
(`gain -> analyser -> destination`) and a `samplePeak()` poll that uses
`getByteTimeDomainData`, which proves the graph produced non-silent samples;
`renderOffline()` renders the same `PRESETS` through an `OfflineAudioContext`
for a deterministic check on a headless (silent) sink. The
`test/scenarios/audio.test.mjs` Playwright scenario uses them.

Notification sounds and `setSinkId()` share the same context, so a sink change
applies to every sound. Mirroring Arma's audio output device is future
scaffolding: the game cannot report its device today (see `TODO.md`).

## App options (`Backend/AppOptions.ts`, `MainApps/OptionsPanel.tsx`)

`window.TacPhone.options` is the per-app option registry (`AppOptionsApi`).
Apps register their schema once from `init()`:

```ts
window.TacPhone.options.register({
    app: 'MyApp',
    title: 'My App',
    options: [
        { key: 'fast', label: 'Fast mode', type: 'boolean', default: false },
        {
            key: 'detail', label: 'Detail', type: 'select', default: 'medium',
            choices: [{ label: 'Low', value: 'low' }, { label: 'Medium', value: 'medium' }],
        },
    ],
    presets: [
        { id: 'weak', label: 'Weak device', values: { fast: true, detail: 'low' } },
    ],
});
```

- The host registers its own options the same way, under the app name
  `ACE_TacPhone_Host` (`Backend/HostOptions.ts`, called from the built-in main
  app's `init()`): `audioVolume` (number, 0..100, default 100, shown as a
  slider) and `audioTestSound` (`action`, a button that plays
  `audio.playTestSound()` with the current volume). An `action` option has no
  value: the row renders its `label` as a button that runs its `onClick`.
- The host's screen options register the same way but under the built-in
  `main` app (`Backend/ScreenMode.ts`, installed from `App.tsx`), because
  `register()` replaces the whole schema of one app, so each host-owned group
  needs its own app name: `keepScreenAwake` (boolean, default true) holds a
  Web Wake Lock while the document is visible and re-acquires it on return,
  and `fullscreen` (boolean, default false) requests/exits
  `document.documentElement` fullscreen. Both target the external-browser
  path and are feature-detected no-ops in the in-game browser; saved values
  are applied on page load and on every option change.

- `register()` replaces an existing schema for the same app, so an app reload
  is idempotent; stored values are kept.
- Values are overrides only. `get()` falls back to the definition default;
  `reset()` deletes overrides. `apply()` validates and writes several values in
  one change notification and powers preset buttons.
- `OptionsPanel` (`ACE_TacPhone_Options`, shipped by the built-in `main` app)
  is the only UI. It is opened from the app chooser; there is no toolbar button.
  The master-detail split (app rail left, options right) collapses below 560 px
  of panel width through a container query on `.Panel` (which declares
  `container-type: inline-size`): the rail becomes a horizontal scrolling strip
  and each option row stacks its control under the label, so descriptions keep
  the full panel width on phone-width tabs.
- Values are saved with the layout (see the persistence bullet above). Unknown
  app values are preserved across reloads, so uninstalling an app does not lose
  its settings.
- Changes are live: subscribe with `options.onDidChange()` and re-read; panels
  that are not mounted pick up the current values when they mount.

## Theme and reusable host components

`ACE_TacPhone_Main/src/theme/tokens.css` is the single palette: every surface
consumes `--tp-*` and no app declares its own. Variants are written to
`<html data-tp-theme="field|night|day">` by `Backend/Theme.ts`; apps read the
active variant through `window.TacPhone.theme` and subscribe with
`onDidChange()`. `palette()` is the frozen active palette, `paletteOf(variant)`
the frozen palette of one variant (used by fixed-mode canvas renderers such as
the Vehicle HUD). `scripts/check-styles.mjs` enforces the rules; see
[`style.md`](style.md).

`window.TacPhone.components` exposes the host UI kit so apps do not import host
code or reimplement controls. The implementation lives in
`src/Components/ui/` (`controls.tsx`, `surfaces.tsx`, `overlays.tsx`) plus
`ThemeRoot`, `Icon` and `AppIcon`; the app-facing prop types live in
`packages/tacphone-api/src/index.ts`.

- `ThemeRoot` — base class and optional variant for portals and deliberate
  subtrees. Do not wrap a normal panel in a layout-bearing div.
- `Icon` / `AppIcon` — named SVG paths and app icon plates with a monogram
  fallback. `Icon` takes a `name` from the shared set (`icons.ts`, cross-app
  icons only) or a `path` with app-owned geometry, which keeps one-app icons
  out of the host.
- `Button`, `IconButton` — square primary/secondary/ghost/danger controls.
- `TextInput`, `TextArea`, `NumberInput`, `Field`, `Checkbox`, `RadioGroup`,
  `Switch`, `Slider`, `SegmentedControl` — form controls.
- `Panel`, `PanelHeader`, `Toolbar`, `Section`, `Card`, `ListRow` — layout.
- `Badge`, `StatusDot`, `StatusBadge`, `Notice`, `EmptyState`, `ProgressBar`,
  `Spinner`, `KeyValue` — status and readouts. `StatusBadge` is the single
  state mapping; the localized state word is always visible.
- `Dialog`, `Sheet`, `Menu` — overlays with their own `ThemeRoot`.

`SelectMenu` stays separate for historical reasons: a listbox-style select whose
opened menu is portaled to `document.body` and positioned with `position: fixed`
from the trigger rect (z-index 4000, above the Map's marker dialog at 2000), so
opening it never changes the layout of the panel or dialog that owns the trigger
and never adds a scrollbar there. It supports a per-option icon/swatch, disabled
options, `renderOption`/`renderValue`, an optional filter field, stable `testId`
hooks (`<testId>`, `<testId>-menu`, `select-menu-search`,
`select-menu-option-<value>`), and `data-dropdown-menu` on the menu (the Map's
lazy marker-icon `IntersectionObserver` uses it as root). Prefer the kit where
possible; when a surface needs `SelectMenu`, rely on the component defaults
rather than reaching into its CSS module. Escape/arrows/Enter are handled in the
capture phase so an enclosing dialog does not also react to them.

The Options panel uses `SelectMenu` for its `select` widgets. The Map's marker
dialog uses it for marker type (searchable) and channel.

In development, `ACE_TacPhone_UiKit` (registered by `devApps()` only when
`import.meta.env.DEV`) renders every primitive, state, tone, icon and token
swatch as living documentation with `data-testid="ui-kit-*"` hooks. Release
builds do not register it. `test:host-ui` drives it through the `ui-kit`
scenario: every primitive and state, computed tokens and palette, variant
scoping, tone styling, focus rings, 40 px hit boxes, icons and portaled
overlays. A page without the dev panel reports a SKIP.

## Changing the public API

1. Add or change the types in `packages/tacphone-api/src/index.ts` (and
   `packages/tacphone-api/src/globals.ts` for `window` members).
2. Implement/extend the owning service module and expose it from
   `src/Backend/Host.ts`; only add it to `TacPhoneHost` if apps should see it.
3. Re-export host-internal types through `src/Backend/Types.ts` and
   `src/TacPhoneMain.ts`.
4. Update [`apps.md`](apps.md) / the Main README and any affected app.
5. `npm run check`, then `npm run build:all` to rebuild the PBO and install it
   (or `npm run build:debug` for a web-only iteration, which does not update the
   PBO).

## Build

```powershell
npm run build:all      # build + install into the game (web + PBO + native DLL)
npm run build:debug    # web-only iteration; copies data/index.html, no PBO
npm run build          # release, only when explicitly requested
```

The root scripts also copy the output into `..\data\index.html`. Release builds
remove `console.log/debug/info`; `warn`/`error` stay. Do not edit `dist/index.html`
or the copied `data/index.html` by hand.
