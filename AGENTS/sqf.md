# Game side (SQF and config)

Read this only when working in the parent add-on (`addons/tacphone`): SQF,
config, app registration, the web protocol, interests, or the debug LAN bridge.
All paths below are relative to `addons/tacphone` unless stated otherwise. Web
app rules are in [`apps.md`](apps.md); the Map's handlers are in
[`map.md`](map.md); the .NET side is in [`webhost.md`](webhost.md). The add-on's
[`README.md`](../../README.md) covers display modes and the SQF API for app
authors.

## File map

| Path | Purpose |
| --- | --- |
| `config.cpp`, `script_component.hpp` | Addon config, version/patches, shared macros. |
| `XEH_preStart.sqf`, `XEH_preInit.sqf`, `XEH_postInit.sqf`, `XEH_clientInit.sqf` | Lifecycle entry points (see below). |
| `CfgEventHandlers.hpp` | Wires the XEH scripts. |
| `CfgWeapons.hpp`, `CfgUIGrids.hpp`, `gui.hpp`, `initKeybinds.inc.sqf`, `initSettings.inc.sqf` | Phone item, UI, HUD/layout, keybinds, settings. |
| `CfgNotifications.hpp` | TacPhone `CfgNotifications` templates (`GVAR(NotifyInfo)` / `GVAR(NotifySuccess)` / `GVAR(NotifyAlert)`) for the in-game notification toasts. |
| `functions/fnc_dispatchRequest.sqf` | Resolves `a` and calls the app's request processor. |
| `functions/fnc_dispatchBrowserRequest.sqf` | Shared tail every app request processor ends with: calls the handler from the app's handler table, the `"*"` default handler, or the unknown-command error reply. |
| `functions/fnc_processBrowserRequest.sqf` | Built-in `main` app: `GetFile`, layout, interests, transport helpers, etc. |
| `functions/fnc_notifyShow.sqf` | `Notify.Show`: sanitize/truncate, machine-wide rate-limit bucket, icon from `GVAR(AppInfo)`, `BIS_fnc_showNotification`, optional `systemChat`, reply. |
| `functions/fnc_forwardTransportMessage.sqf` | Forwards one pre-encoded relay/LAN transport string to the in-game Web UI. |
| `functions/fnc_remoteAccess.sqf` | SQF relay pipe: open/close the native WebSocket, `Forward`, auth identity, clipboard. |
| `functions/fnc_sendCommandToPhone.sqf` | Game → web push; the in-game hub broadcasts it to every web client. |
| `functions/fnc_loadPhoneBackground.sqf` | Hidden background browser and the in-game request bridge. |
| `functions/fnc_openDisplay.sqf`, `fnc_loadPhoneHud.sqf`, `fnc_loadPhoneForeground.sqf`, `fnc_canShow.sqf` | Display modes and the phone UI. |
| `functions/fnc_interestSet.sqf`, `fnc_interestClearClient.sqf`, `fnc_getInterestClients.sqf` | Interest registry and targeting. |
| `apps/<App>/` | Per-app sub-addon: `config.cpp`, `ace_tacphone_apps.hpp`, XEH, `functions/fnc_processBrowserRequest.sqf`, `data/*.js`. |
| `apps/radio/` | Radio app sub-addon (TFAR remote control); its handlers are documented in [`radio.md`](radio.md). |
| `apps/vehicle/` | Vehicle app sub-addon (controls/instruments, Air HUD); its handlers are documented in [`vehicle.md`](vehicle.md). |
| `apps/logistics/` | Logistics app sub-addon: server-authoritative request queue, worker roles, per-request public Messenger rooms; see [`apps/logistics/README.md`](../../apps/logistics/README.md). |
| `data/index.html` | Copied host build (git-ignored); `main` serves it for `/`. |
| `XEH_PREP.hpp` | `PREP()` list; every `fnc_*.sqf` must be here. |

## Lifecycle

- `preStart` / `preInit`: compile and prepare functions, install settings, create
  `GVAR(AppInfo)` and `GVAR(AppDataInterests)`, initialise the native relay state
  (`localNamespace` handle `"gone"` sentinel, armed flag, generation, URL, web base),
  and register the built-in `main` app (`requestprocessor` =
  `fnc_processBrowserRequest`).
- `postInit`: collect every `scope > 0` class under `ace_tacphone_apps` from
  `configFile` and `missionConfigFile`, build `GVAR(AppInfo)` entries, and open
  the hidden background browser via `loadPhoneBackground`. In `__A3_DEBUG__`
  builds only, start the LAN web host (`StartServer 8001`) and install the
  `ExtensionCallback` handler before that.
- `clientInit` (client only): initializes the closed display mode, registers the
  device key, and loads the keybinds.
- The mission `Ended` handler closes the native relay
  (`RemoteAccess.Stop`) and, in `__A3_DEBUG__` builds, stops the LAN web host
  (`arma_webhost` `StopServer`), so the process does not keep port 8001 bound
  after the mission ends.
- Display modes are `CLOSED`, `HUD`, `DIALOG`, and internal `HIDDEN`;
  `fnc_openDisplay` toggles/switches and `fnc_canShow` guards them. The hidden
  background browser must stay loaded even when the phone is closed, because it
  is the in-game Web UI hub for external-browser requests.

## Request flow (web → game)

In-game browser:

1. `NetworkingA3.Request` calls `window.A3API.SendAlert`; the engine raises a
   `JSDialog` on the hidden background browser control.
2. `fnc_loadPhoneBackground.sqf` parses `{k, d}`, calls
   `[d, "local", callback] call FUNC(dispatchRequest)`.
3. The callback base64-encodes the result and calls
   `A3API._response(key, base64)` in the page.

Relay and debug LAN clients:

1. The in-game `RelayManager` hub receives the transport string
   (`RELAY:`/`WEBHOST:`), decodes it, and owns all peer/session state.
2. The hub rewrites the request with a fresh A3API `k` and sends it to SQF as a
   normal `main` request through `NetworkingA3.RequestTracked`.
3. SQF sees `{k, d}` only; it never sees `__client`, `__requestKey`, `__silent`
   or any other source metadata. The one exception is the hub-owned
   `__sourceClient` tag (the originating page), which `fnc_dispatchRequest`
   resolves as the client id and deletes before the app processor runs.
4. The hub correlates the reply by the local `k` and sends it back to the
   originating relay/LAN client with the browser's original key.

`fnc_dispatchRequest` looks up `a` in `GVAR(AppInfo)`, calls the app's
`requestprocessor` with `[request, clientId, callback, callbackArgs]`, and handles
a promise return via `continueWith`. A routing mismatch never degrades silently:
an unknown `a`, or an app whose entry has no usable `requestprocessor`, is logged
and answered through the callback with `{ ok: false, error: "..." }` (never a
script error). `XEH_postInit` logs at registration time when a configured
processor cannot be found in `missionNamespace`, and leaves the entry without a
`requestprocessor` key. `clientId` is `"local"` for the in-game page;
a forwarded remote/LAN request carries the hub's `__sourceClient` tag and is
dispatched under that page's id (the tag is deleted first). That is why
`Notify.Show` is local-client only by construction: every transport converges
on the machine that hosts the in-game hub, so the in-game toast can never
render on another player's client (there is no server routing). Web code
validates data; do not repeat type checks in SQF. That means no
`isEqualType`/`typeName`/`count` validation of web-supplied fields, no `params`
type annotations for them, and no fallback branch for a wrong type. Use
`getOrDefault` only for an optional field that the protocol says may be absent;
if it is present, trust it.

Every app request processor is a handler table: the function builds a hashmap
of command name → handler code, `compileFinal`s it once into
`GVAR(browserRequestHandlers)`, and ends with
`[GVAR(browserRequestHandlers), _request, _clientId] call
ace_tacphone_fnc_dispatchBrowserRequest` — the shared tail every processor
(main app and apps alike) uses for the handler call. A table may carry the
reserved `"*"` key as a default handler for every command the table does not
list (that is how the `Debug.*` prefix combinations are routed); without it,
an unknown command is logged and answered with
`{ ok: false, error: "unknown command: ..." }`.

### Processor contract

A request processor may declare only the arguments it needs:

```sqf
params ["_request"];                            // most app processors
params ["_request", "_clientId"];               // needs the requester
params ["_request", "_clientId", "_callback", "_callbackArgs"]; // replies itself
```

The last two are optional for the processor but are now always passed by
`dispatchRequest`:

- `_callback` — the reply callback `dispatchRequest` would normally call with
  `[_result, _callbackArgs]`. In-game it base64-encodes the result into
  `A3API._response`; over the WebSocket it wraps it as `{k, d: _result}`.
- `_callbackArgs` — the opaque arguments for that callback (for WebSocket
  requests the sender id and the original `{k, d}` envelope).

A processor that answers on its own (streaming, multiple replies, replies from a
later request) returns the sentinel hashmap:

```sqf
createHashMapFromArray [["__tacphone_stream", true]]
```

`dispatchRequest` then sends no reply of its own. Without the sentinel it calls
`[_result, _callbackArgs] call _callback` exactly once, as before.

### Terrain and texture

Terrain and texture production is owned entirely by the in-game Web UI hub. A
remote `RequestTerrainSVG`/`RequestTexture` is handled in `RelayManager`, which
calls `LoadGameTerrain`/`LoadGameFileTexture` through the normal transport and
sends the reply frames itself. SQF has no terrain/texture proxy: no pending
transfer map, no `uid` counter, no `ReplyRequestTerrainSVG` /
`ReplyRequestTexture` branches, no `fnc_terrainRequestCleanup`.

Built-in `main` commands include `GetAvailableApps`, `GetGameInfo`, `GetFile`,
`GetPlayerPos`, `GetTime`, `GetDate` (the mission's `[year, month, day, hour,
minute]`; the status strip clock source, also pushed on every in-game minute
change as `Host.Date`), `Interest.Set`, `Interest.Clear`, `Notify.Show`,
`GetLayout`, `SaveLayout`, `Client.Disconnected`, and (debug only)
`WebHost.Send`.
`Debug.Status`, `Debug.SetLocalDisplayMode`, `Debug.GetInterests` and
`Debug.Notify.Reset` (clears the in-game notification rate-limit bucket) are
test-only SQF bridges for the live host suite, compiled only in `__A3_DEBUG__`
builds and requiring the `Allow debug mode` setting; they are not part of the
app-facing contract.
To run debug SQF in the live game, use the `tacphone-eval.mjs` tool (skill
`tacphone-sqf-eval`, beside it in this directory): it lints the snippet
against the HEMTT workspace, preprocesses it, and sends it through the
debug-only SQF eval bridge on the `main` app — never hand-craft frames for
that bridge. The code travels base64-encoded (`codeB64`, decoded in-game with
`ctrlWebBrowserAction ["FromBase64", ...]`), so quotes and backslashes survive
the LAN JSON pipe; the tool enforces the in-game `compile` constraints and
reports in-game script errors verbatim. Linting runs through a persistent HLS
daemon (`tools/temp/tacphone-eval-daemon.json`, 30 min idle, `--foreground`
opts out) that is reused across runs, so a clean lint is bounded by a fixed
quiet window rather than by a workspace scan; the daemon keeps the copy of the
tool it started with, so an edit to `tacphone-eval.mjs` needs the daemon
restarted to take effect. The tool refuses to stage a probe while a `hemtt.exe`
process is alive (build, check or dev), on every path that stages - a real
eval, a daemon request and the daemon's warmup alike: staging or deleting a
scratch file mid-build is what makes the workspace VFS lose it. The in-game
request itself has a hard 30 s reply deadline (`--timeout` only stretches the
client side): a probe that
outlives it keeps running in the game, so long probes must be fire-and-forget
(`createScript` writing to a `missionNamespace` variable read by a second
`Debug.Eval`) and must not touch `allowDamage` or the scene without a
self-cleanup. Two parser gotchas from HEMTT HLS v1.23.1: a top-level
`createScript { ... }` or `_c = code { ... }` statement fails its parse
(`SPE2` / in-game "Missing ;") while the same block passed to
`addEventHandler` parses fine — keep probe code to plain statements, or split
the long logic into a `spawn`-ed function call the parser accepts.
`Debug.RemoteAccess` is handled in the in-game hub (JS), gated by
`gameInfo.debug`; LAN debug clients may use it in debug builds (the stored
live tests drive the relay through it).
`GetGameInfo` is the
mission snapshot for the host (`multiplayer`, `playerId` = `getPlayerID player`
— the session-local DirectPlay id the Map uses for own markers, `playerUid` =
`getPlayerUID player` — the stable account id the web uses for roles and
ownership, `missionName`, `terrainName` via `worldName`, `gameVersion`, and a
debug flag that requires both `__A3_DEBUG__` and the `allowDebug` CBA setting).
The two ids are different namespaces (`"0"` vs a SteamID64 in multiplayer);
`playerUid` is `""` for non-players. The host may re-request it through
`gameInfo.refresh()` after a failed first load.
`SaveLayout` stores the layout as an opaque, gzipped-and-base64-encoded string
in `profileNamespace` under `ace_tacphone_layout` (one layout per player
profile); `GetLayout` returns that string, or `""` when nothing was saved yet.
`SaveLayout` only rejects an oversized value (an empty layout is valid) and skips
the profile write when the layout is unchanged. It does not call
`saveProfileNamespace`; the game writes the profile on its own. `GetFile` remaps `/` or `""` to
`data\index.html`, normalises `/` to `\`, and returns `""` when the file does
not exist.

`Notify.Show` is the in-game (non-phone) notification channel: it renders a
`BIS_fnc_showNotification` toast for the owning player while the phone is
closed (design:
[`plans/PLAN_IN_GAME_NOTIFICATIONS.md`](../plans/PLAN_IN_GAME_NOTIFICATIONS.md)).
Payload: `title` (required), `body?`, `app?`, `style?` (`info`/`success`/
`alert`, default `info`) and `chat?` (adds one `systemChat` line). The handler
(`fnc_notifyShow.sqf`) strips CR/LF and `<`/`>`, truncates to 64/160
characters, enforces a machine-wide rolling limit of 5 toasts per 10 s, and
takes the icon from the named app's config `icon` in `GVAR(AppInfo)` (generic
icon for unknown apps); the `CfgNotifications` templates use `priority = 0`,
so TacPhone toasts never out-rank mission notifications. It replies
`{ ok:true, shown:false, reason:"phone open" }` while the phone is open
(HUD/DIALOG) and `{ ok:true, shown:false, reason:"rate limited" }` when the
limit is hit; otherwise `{ ok:true, shown:true }`. It is local-client only by
construction: no transport reaches another player's client, so the toast can
never render there.

## Extension calls

The **array form** of `callExtension` returns an array, not a string:
```sqf
private _response = "arma_webhost" callExtension ["SendTo", [_payload]];
// _response is [result, returnCode, errorCode]
private _status = if (_response isEqualType []) then { _response param [0, ""] } else { _response };
```

`SendTo` takes one JSON payload `{targets, data}`; SQF never builds a target list.
The extension parses it and returns `OK <delivered> <requested>`.

- Always unwrap element 0 before `fromJSON`, `parseSimpleArray`, string comparison,
  or splitting `OK <delivered> <requested>`.
- The single-argument form (`"ext" callExtension "arg"`) still returns a string.
  Do not assume one shape at a shared call site.
- Existing examples: `fnc_processBrowserRequest.sqf` (`WebHost.Send`),
  `XEH_postInit.sqf` (`GetFile`/`FileContent`, `StartServer`).
- A `fromJSON` on the raw array fails with "Type array, expected string"; that is
  this mistake, not a bad extension response.

### Extension diagnostics

The extension has no console. `arma_webhost` sends `{level, message, time}`
through the `Log` extension callback; `XEH_postInit.sqf` buffers the last 50
entries and pushes `Host.Log` to the in-game page, which writes it to the dev
console and shows warnings/errors as notifications. `GetHostLog` (local only)
returns and clears the buffer; the host `main` app replays it from `init()`.

## Game → web push

```sqf
[createHashMapFromArray [["a", "ACE_TacPhone_Map"], ["c", "Marker.Upsert"], ...]] call FUNC(sendCommandToPhone)
```

- One argument only; there is no target list. The in-game page displays the
  message and broadcasts it to **all** relay and LAN clients. SQF returns `false`
  only when the in-game phone browser is not open.
- The message must contain `a` (target app) and `c` (command). The host delivers
  it to that app's `OnMessageFromGame`; the app routes `c` with
  `window.TacPhone.utils.CommandRegistry`.
- Interest gating still decides whether the game produces data at all, but the
  hub does not filter the resulting broadcast. Do not broadcast expensive data
  without an interest check.

## App registration

Register an app as a config class under `ace_tacphone_apps`, either in the addon
or in a mission `description.ext`:

```cpp
class ace_tacphone_apps {
    class MyApp {
        scope = 2;
        icon = "\path\to\icon.paa";              // optional default panel icon
        ace_tacphone_file = QPATHTOF(data\myapp.js);
        ace_tacphone_devFile = "src\main.tsx";   // dev entry, relative to the app folder
        ace_tacphone_stringtable = "\my_mod\addons\myapp\stringtable.xml"; // optional
        ace_tacphone_requestProcessor = QFUNC(processBrowserRequest);
    };
};
```

- The class name is the routing key (`a` in requests) and must equal the app's
  `tacphone.app` value and panel id conventions.
- `requestprocessor` is looked up in `missionNamespace`; it must be a prepared
  function (`PREP(name)` plus `functions/fnc_name.sqf`). When the name resolves
  to nothing, the app is registered without a `requestprocessor` key (a warning
  is logged), and requests to it fail with a logged `{ ok: false, error }` reply
  in `fnc_dispatchRequest`.
- Nested apps under `apps/<App>/` are their own addon (own `config.cpp`), so they
  do not need a root config entry. `apps/script_component.hpp` provides the
  shared `APPNAME`/`COMPONENT` macros.
- `ace_tacphone_file` is required for normal apps; `main` is built into the host
  and needs no file.
- `ace_tacphone_stringtable` is optional; set it when the app's text lives in a
  different add-on. It is exposed as `stringtable` in `GVAR(AppInfo)` and loaded
  before the app's `init()`. Keys and containers are documented in
  [`localization.md`](localization.md).

## Localization requests

The host bundles the whole stringtable into `index.html` at build time; HEMTT
ships only `stringtable.bin`, so the XML file is not read at runtime. SQF never
reads or parses the stringtable; it only answers these cheap `main` commands:

| Command | Fields | Result |
| --- | --- | --- |
| `Localization.Info` | — | `{ language, stringtable }`; `language` is the engine `language`, `stringtable` is `QPATHTOF(stringtable.xml)`. |
| `Localization.Get` | `keys` (array of key IDs) | `{ key: text }` for the requested keys, using `localize` (the web side bounds its batch size). On-demand fallback only. |

Key ownership and naming are in [`localization.md`](localization.md). Do not add
bulk string lookups in SQF; bulk data must come from the file request.

## Interests

The web side calls `window.TacPhone.interests.acquire(name)`; SQF sees it as a
`main` command:

| Command | Fields | Effect |
| --- | --- | --- |
| `Interest.Set` | `interest`, `active` | Add/remove the client. Idempotent. |
| `Interest.Clear` | — | Remove every interest of the client (page unload). |

`GVAR(AppDataInterests)` maps interest name → `{ clients, active }`. App
interests in use: `ACE_TacPhone_Map.markers` and `ACE_TacPhone_Map.gps` (Map),
`ACE_TacPhone_Radio.radios` (Radio; transmit requires it, so interest
release is a valid transmit stop signal), `ACE_TacPhone_Vehicle.anim`
(5 Hz), `ACE_TacPhone_Vehicle.state` (20 Hz) and
`ACE_TacPhone_Vehicle.sling` (5 Hz sling scope) (Vehicle; the 20 Hz
state stream is only assembled while the HUD panel holds it),
`ACE_TacPhone_Logistics.requests` (Logistics; bookkeeping-only — the queue is
event-driven, so the server pushes broadcast ungated like the Messenger ones
and the transition handlers install nothing).
`fnc_interestSet` fires `ace_tacphone_interestActivated` /
`ace_tacphone_interestDeactivated` (CBA local events, payload `[interestName]`)
only on the first client joining or the last one leaving, and
`ace_tacphone_interestClientActivated` (payload `[interestName, clientId]`)
when a client joins an interest another client already holds — apps that owe
a joining client a one-off snapshot (Vehicle cargo) listen for it.
The hub tracks remote-client interests per client (`RelayPeers`) and mirrors
each one into SQF under that client's own id (`__sourceClient` on the hub's
`Interest.Set`); the aggregated `"local"` set SQF sees from the hub covers
only the 0↔1 transition of the whole interest. `fnc_getInterestClients`
returns the ids, but they are only used to decide whether anybody is
interested; game pushes are broadcasts. `fnc_interestClearClient` drops all interests of a disconnected
client (used by the debug LAN `Disconnect` path).

Pattern for an app:

1. Register the two CBA handlers in `postInit`; make them idempotent.
2. On activation, add exactly the game event handlers the app needs; on
   deactivation, remove exactly those handlers. Handlers run synchronously, so
   keep them small and do no data assembly there.
3. In each data handler, early-out when `getInterestClients` returns `[]` before
   building data. Call `sendCommandToPhone` with one message; the hub broadcasts.
4. On disconnect, SQF clears the client's interests via `interestClearClient` or
   the hub's `Client.Disconnected`; no app action is needed.

## Shared guards (core `script_component.hpp`)

- `ACE_TACPHONE_REQUIRE_DEBUG` — guard for the test-only `Debug.*` bridges:
  the server-controlled "Allow debug mode" setting must be on, otherwise the
  block exits with the standard error reply. Use it as a flat top-level
  statement of the handler block.
- `ACE_TACPHONE_LOCAL_ONLY` — command may only run from the in-game page;
  relay and LAN clients get `forbidden`. Requires `_clientId` in scope; exits
  the enclosing block with the standard error reply.
- `ACE_TACPHONE_REQUIRE_INTEREST(interest)` — cheap early-out for push
  functions: nobody holds the interest, so nothing may be assembled or
  broadcast. Use it as a flat top-level statement of the push body, before
  any data assembly.

## SQF rules

- `callExtension` with the array syntax returns `[result, returnCode, errorCode]`,
  not a string. Unwrap `param [0, ""]` before parsing or comparing. See
  [Extension calls](#extension-calls).
- Performance is critical. Prefer the cheapest expression that does the job and
  avoid per-call allocation/iteration, especially in event handlers and
  per-frame code.
- Avoid type checks. The web code validates data before sending it; assume the
  types are correct. Type checks are expensive and redundant here.
- Do not poll for interest state; install handlers on activation and remove them
  on deactivation.
- Keep the interest transition handlers cheap (add/remove handlers only).
- Use `getInterestClients` and early-out before assembling marker/terrain data;
  the send itself is always a broadcast.

## Common tasks

- **New request command**: add a branch to the app's
  `fnc_processBrowserRequest.sqf`, return a hashmap (or a promise), and call it
  from the app with `Request({ a, c, ... })`. For a multi-part reply that arrives
  as several later requests, use the callback/sentinel pattern described in
  [processor contract](#processor-contract).
- **Push to the page** (client-side SQF): build `{a, c, ...}` and call
  `sendCommandToPhone`; the hub broadcasts it to the in-game page and every web
  client on that machine.
- **Push to the page** (server-side, e.g. a server-authoritative queue): never
  call `sendCommandToPhone` from the server — on a dedicated server it only
  reaches the server machine, which hosts no page. Instead, send the push JSON
  through a `CBA_fnc_targetEvent` to the target players (`allPlayers` for a
  broadcast, `[sender]` for a request-scoped push like an `Error`), with a
  per-player CBA handler in `XEH_postInit.sqf` that forwards it via a client
  function to the local `sendCommandToPhone`. Logistics is the reference:
  `fnc_serverPushAll` → `fnc_clientHandlePush` → `fnc_clientPushToWeb`
  (`apps/logistics/README.md`).
- **New interest**: define the name in the app's `script_component.hpp` and as a
  web constant, acquire it from the panel, register CBA transitions in
  `XEH_postInit.sqf`, and early-out through `getInterestClients`.
- **New app**: copy `apps/SampleApp` (see
  [`SampleApp/README.md`](../SampleApp/README.md)), register the class, keep
  `QFUNC`/`PREP`/file names consistent, build the web side, and copy the JS into
  `apps/<folder>/data/`.

## Build

Build the game side from the ACE3 repository root:

```powershell
hemtt build            # add --no-bin for a faster local build
```

`addon.toml` excludes `websource/**`, so web bundles must be copied into
`apps/<folder>/data/` for in-game use. Restart Arma (or reload the mission) after
changing config, app registration, or SQF. Web changes hot-reload only in the dev
server; a production phone needs the rebuilt host `data/index.html`.
`addon.toml` also excludes `*.sqfc` — HEMTT compiles every SQF file to a
binarized `.sqfc` unconditionally (no flag stops it), and if one shipped in the
PBO the engine would run the frozen bytecode instead of the `.sqf`, freezing
every `#ifdef __A3_DEBUG__` branch at build time. Never remove that exclusion,
and never stage a `.sqfc` into the tree (the dev tree carries none; the
`ace3debug` mod relies on the same trick).

## Game launch (debug launcher)

`tools/arma_launch.py` (repo root, Python 3 stdlib only; available as the
project `arma-launch` skill) starts Arma 3 itself:
it re-reads the newest RPT (`%LOCALAPPDATA%\Arma 3`) and reuses that session's
executable, flags and `-mod` list, then passes the mission's `mission.sqm` as
the last argument so Arma opens 3DEN with the mission loaded. A tiny mod
(`extras/autoStart`, built with hemtt, staged as `@ace3debug`) then starts the
mission preview automatically, and the launcher tails the new session's RPT,
reporting `ready: 3DEN editor loaded` and `ready: mission preview started`
(exit 0 when the mission is ready, 1 on `--ready-timeout`;
`--no-wait` returns right after start). `--mp` starts a **multiplayer**
preview instead (3DEN boots a local dedicated server and connects to
it); the auto-start mod confirms every screen the preview opens on its
own, so no interaction is needed (the MP default `--ready-timeout` is
600 s; singleplayer stays 300 s). A missing file (`Warning Message: Script <path> not found`,
e.g. `preprocessFileLineNumbers` on a file that is not in the staged PBO) is
a hard failure: 3DEN parks behind a modal error dialog that blocks the
preview, so the launcher reports the file, kills the game and exits 1. The
window stays **visible** by default: a minimized (0x0 client area) or
off-screen window hangs the game when the preview mission boots.

How the auto-start works (every point verified against the RPT in 3DEN):

- The SQF scheduler is dead in 3DEN: no `spawn`, no `sleep`, no CBA
  scheduler helpers. What ticks is a **mission `EachFrame` handler given a
  code object** — string bodies never tick, and a handler attached at
  display-load time never ticks either (too early).
- The mod therefore registers on CBA XEH `PreInit`, which the 3DEN display
  fires 2–34 s after load and several more times per session. The hook
  force-re-attaches a fresh `EachFrame` code object, which ticks immediately.
- The poller arms for 2 s (starting the preview earlier races the editor's
  own init), then retries `do3DENAction "MissionPreview"` every 0.5 s until
  it succeeds. The `OnMissionPreview` handler sets a done flag and removes
  the poller; later `PreInit` firings see the flag and refuse to re-attach.
- The config hooks run in the config-expression precompiler: plain
  statements, `diag_log`, `format`, `compile preprocessFileLineNumbers '…'`,
  unary `call`, sequential `;`-separated statements. config.cpp is not C++ —
  no escape rules, single backslashes: `'ace3debug\register.sqf'`.
- `else if` does not exist in SQF — chain conditions in separate `if`s
  (or nest). Also parenthesize negated postfix commands:
  `!(ns getVariable […]`)` — `!ns getVariable […]` binds the `!` to the
  namespace variable.
- `exitWith` exits only the innermost enclosing block, one level — inside an
  `if…then/else` branch it exits the branch block, **not** the function: the
  block's value is evaluated and execution continues after the `if`, so a
  nested `exitWith` guard silently never rejects (verified live, 13 Nov 2026:
  the branch logged, then the function kept running to its accept path).
  Write every guard as a flat top-level statement of the function body, with
  the branch computing a flag the guard tests.
- A file's in-game path is its PBO prefix: `$PBOPREFIX$` must be exactly
  `ace3debug`, so files resolve as `ace3debug\<file>`. Inspect PBOs only with
  hemtt (`hemtt utils pbo inspect|unpack|extract`), never by parsing
  binaries.
- The MP switch works because the PBO ships **plain `.sqf` text**: the
  `addon.toml` in the autoStart addon excludes `*.sqfc` from packing (HEMTT
  always compiles `.sqfc`, there is no flag to stop it), so the engine's
  preprocessor runs at load time and resolves `#ifdef CMD__ACE3DEBUG_MP`
  against the startup `-preprocDefine`. A binarized `.sqfc` would freeze the
  branch at build time and the flag would be ignored.

```powershell
python tools/arma_launch.py                        # relaunch last session, auto-run in 3DEN
python tools/arma_launch.py --kill                 # kill a running game first, then relaunch
python tools/arma_launch.py --mission SomeMission  # open a different mission (name or path)
python tools/arma_launch.py --autotest --wait      # skip 3DEN: run the mission directly, exit code = pass/fail
python tools/arma_launch.py --no-autostart         # 3DEN with the mission, but don't auto-start it
python tools/arma_launch.py --mp                   # multiplayer preview (local dedicated server)
python tools/arma_launch.py --minimize             # background the window (default: visible)
python tools/arma_launch.py --dry-run              # print the command line only
```

`--autotest` uses the game's built-in autotest mode (`-autotest=<cfg>`, cfg
written to the temp dir): the mission runs without 3DEN and the game exits
non-zero if it does not end with `END1` (result logged as `<AutoTest ...>` in
the RPT). It implies no auto-start mod and no ready report.

The ready watcher identifies the new RPT as a file that did not exist before
launch — newest-by-mtime is not reliable, because the previous session's RPT
is written right up until its kill, moments before the next launch.
