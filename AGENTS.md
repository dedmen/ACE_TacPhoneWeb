# AGENTS.md

TacPhone web UI and development web host. This directory is the `ACE_TacPhoneWeb`
submodule at `addons/tacphone/websource`; the parent HEMTT build excludes it.
Build here, then copy the outputs into the parent add-on. The root `package.json`
is an npm workspace. Every incomplete task or placeholder must be listed in
`TODO.md`.

Web code is in `ACE_TacPhone_Main` (host), `ACE_TacPhone_Map`,
`ACE_TacPhone_Radio`, `ACE_TacPhone_Vehicle`, `ACE_TacPhone_Logistics`,
`MessagingApp` and `SampleApp` (apps), and `packages/` (contract/build tooling).
The game side is the parent `addons/tacphone` add-on; the Messenger game half
is `addons/tacphone/apps/messaging`.

## Read only the file for your task

The documentation is split by area so a task does not need to load unrelated app
or SQF details. Pick the row below; every linked file is self-contained and has
its own file map, rules, and links to the deeper READMEs.

| If the task is about... | Read |
| --- | --- |
| Game side: SQF, config, request/response protocol, interests, native relay pipe, debug LAN bridge | [`AGENTS/sqf.md`](AGENTS/sqf.md) |
| Host UI (`ACE_TacPhone_Main`): panels, layout, app loading, networking, inter-app, notifications | [`AGENTS/host.md`](AGENTS/host.md) |
| Map app web UI (`ACE_TacPhone_Map`): panel, markers, polylines, services, options | [`AGENTS/map.md`](AGENTS/map.md) |
| Map app game-side SQF handlers, request/push protocol tables, interests | [`AGENTS/map-sqf.md`](AGENTS/map-sqf.md) |
| Map app terrain pipeline, tile loading and tile options | [`AGENTS/map-terrain.md`](AGENTS/map-terrain.md) |
| Map app GPS routing internals, debug hooks, GPS test scenarios | [`AGENTS/map-gps.md`](AGENTS/map-gps.md) |
| Radio app (`ACE_TacPhone_Radio`), web UI or game-side handlers | [`AGENTS/radio.md`](AGENTS/radio.md) |
| Vehicle app web UI (`ACE_TacPhone_Vehicle`): panels, module, canvas HUD | [`AGENTS/vehicle.md`](AGENTS/vehicle.md) |
| Vehicle app game-side SQF handlers, request/push protocol tables, interests | [`AGENTS/vehicle-sqf.md`](AGENTS/vehicle-sqf.md) |
| Messenger app (`MessagingApp`) and game-side messaging server | [`AGENTS/messaging.md`](AGENTS/messaging.md) |
| Localization: stringtable layout, keys, `t()` usage, what not to translate | [`AGENTS/localization.md`](AGENTS/localization.md) |
| App contract, packaging, creating an app, SampleApp | [`AGENTS/apps.md`](AGENTS/apps.md) |
| Workspace commands, packages, build/release, tooling | [`AGENTS/build.md`](AGENTS/build.md) |
| Development server, app discovery, VS Code debugging | [`AGENTS/dev.md`](AGENTS/dev.md) |
| Debug-only .NET `WebServerExtension` (LAN / direct dev access) | [`AGENTS/webhost.md`](AGENTS/webhost.md) |
| Remote access: native SQF relay, in-game hub, pairing codes, share links | [`AGENTS/remote.md`](AGENTS/remote.md) |
| Planned apps and backlogs that are not implemented (Explosives, Messenger notes, GPS trackers, Map completeness) | [`AGENTS/plans.md`](AGENTS/plans.md) |

When a change crosses an area, read the other file only for that boundary. When
you change behavior, update the matching `AGENTS/*.md` file and its README
section in the same change.

## Rules that apply to every area

- **PowerShell Commands**: All commands must be run using **PowerShell**. Use semicolons (`;`) to separate multiple commands on one line, not `&&`. Example: `Copy-Item file1.txt ..\data\file1.txt; Copy-Item file2.txt ..\data\file2.txt`. Using shell operators like `&&` will cause PowerShell parser errors.
- The in-game browser is sandboxed Chromium 126: `fetch`/XHR cannot reach the
  network (only `data:` and `blob:` URLs work), and there is no `localStorage`
  or `IndexedDB`. Use `window.TacPhone.networking` for everything. Open dev
  pages through `http://localhost:<port>`, never `127.0.0.1`; `IsLocalDev()`
  matches that exact prefix to load apps from the dev server.
- All user-readable UI text goes through
  `window.TacPhone.localization.t()`; keys live in
  `addons/tacphone/stringtable.xml`. Do not hardcode fallback strings, call
  `t()` at module scope, or translate units and game-supplied names. Keys use
  UpperCamelCase tokens (`STR_ACE_Tacphone_Map_PanelTitle`); AI-translated
  languages carry `ai-translated="true"` on their language tag. See
  [`AGENTS/localization.md`](AGENTS/localization.md).
- `StrictMode` is enabled in `ACE_TacPhone_Main/src/main.tsx` on purpose: React
  mounts components twice in development. App loading, panel-instance creation,
  layout restore, and every app lifecycle effect must stay idempotent. Never
  disable StrictMode to hide a double-mount bug.
- `window.TacPhone` is the only app-facing global and `@ace-tacphone/api` the
  only app contract. Apps never import host code or `TacPhoneMain.ts`, and the
  host is not passed as a prop or argument.
- The PBO (game-side SQF) and the web bundle always ship and install together,
  so there is no protocol skew between them to design for: a field the web
  guards is optional for vehicle/state reasons (e.g. a capability the current
  vehicle lacks), never because of an older or newer install.
- Remote access is split by design: SQF only opens/closes the native
  `webRequest` WebSocket and forwards opaque transport strings; the in-game Web
  UI hub (`ACE_TacPhone_Main/src/Backend/RelayManager.ts`, owned by
  `NetworkingA3`) owns relay control frames, peers, codes/shares, reconnect,
  request correlation, terrain/texture production and broadcast fan-out. Do not
  move routing or correlation back into SQF. Remote and LAN requests reach SQF
  as normal requests with a fresh A3API `k`; SQF must never see `__client`,
  `__requestKey` or `__silent`. The hub tags each forwarded request with
   `__sourceClient` (the originating page); the SQF dispatch layer resolves it
   as the client id and strips it before the app sees the request.
- App bundle packaging (one self-contained ESM per app, allowed import
  specifiers, the fixed shared modules, the `TACPHONE-BUNDLE` container): the
  single source is [`packages/tacphone-build/README.md`](packages/tacphone-build/README.md)
  (`singlefile.ts`, `shared-modules.js`, "Import rules").
- Every tab of a tabset stays mounted, background ones included, so a background
  panel keeps its live instance and registered API; flexlayout only hides its
  content with `display: none`. Route through
  `window.TacPhone.interApp.resolveAsync()` (it activates the panel and waits) so
  the target is also brought to the front; native window popouts
  (`window.open`) are unsupported in the in-game browser.
- Apps read their page-wide module state through a `useSyncExternalStore`
  snapshot (Logistics: `src/useLogistics.ts`, the reference) and never from
  the mutable fields during render: the React Compiler memoizes render output
  on the local values it sees, so a mutable singleton field read directly in
  JSX is treated as stable and freezes subtrees (e.g. a `connected` banner
  that never clears) — a tick-state re-render does not defeat the cache.
  Event-time reads (handlers, effects) stay on the live fields.
- **Builds**: use `npm run build:all` to build and install into the game (web
  apps, PBO, and the debug-only LAN DLL). `npm run build:debug` is web-only (host + apps, copied
  into the game `data/` folders; no PBO install) and is only for quick web
  iteration. Only run the release `npm run build` when the user explicitly asks
  for a release or shipping build. Never save a file with a UTF-8 BOM: HEMTT
  refuses the build (`npm run check:bom` guards it).
- `dist/`, `data/index.html`, and `apps/*/data/*.js` are generated, git-ignored
  artifacts. Never edit them by hand. Live runtime suites need the game and web
  host running (`npm run test:host`, `npm run test:host-ui`,
  `npm run test:messaging`, `npm run test:messaging-ui`, `npm run test:map`, or
  `npm run test:all`), plus the Vite dev server on `localhost:5173`
  (`npm run dev`): the TacPhone pages load the web apps from it, so every
  live runner calls `requireDevServer()` (`test/lib/dev-server.mjs`) at the
  start of the test block and aborts before any scenario when it is
  unreachable. `npm run test:unit` needs neither game nor browser, and
  `npm run test:gps-interactive` is opt-in and needs a human in a vehicle.
  Release builds strip `console.log/debug/info` and keep `warn`/`error`. Node
  20.19+ or 22.12+.
- **Test harness**: the shared browser/Node helpers live in
  `ACE_TacPhone_Main/test/lib/`; app test folders import them and keep only
  app-specific helpers. `ACE_TacPhone_Main/test` must not import another app's
  test code. Live suites never import app or SQF source: they use the public
  protocol, the DOM and the debug hooks (for the Map,
  `window.__TACPHONE_MAP_TEST__`). The one exception is the **unit tier**:
  `test/unit/*.unit.mjs` may import a verified browser-free app module through
  `ACE_TacPhone_Main/test/lib/ts-module.mjs` (an in-memory Vite bundle of the real
  TypeScript). Unit tests are deterministic and timer-free, and never import a
  module that touches `window`/DOM at import time. Every game-facing live suite
  arms a game-side `ScriptError` guard through the debug-only `Debug.Eval` bridge
  before its scenarios (`ACE_TacPhone_Main/test/lib/script-error-guard.mjs`) and
  fails if any script error was raised during the run; without a debug build the
  guard reports unavailable and the suite runs unguarded. It also arms the
  player guard (`ACE_TacPhone_Main/test/lib/player-guard.mjs`), which runs
  `player allowDamage false;` for the suite and restores `allowDamage true` at
  suite end, so a scenario that wrecks the player's vehicle can not kill the
  shared test player - a dead player ends the mission and every suite after it
  in the run. **The live game is shared between concurrent sessions/subagents**
  (e.g. another session's test run or a subagent that kills and relaunches it):
  before blaming product code for probe anomalies (the player suddenly on foot,
  interests vanishing, the host connection dropping), rule out a parallel
  driver of the same game, and check `Get-Process *arma*` when the host stops
  responding. **A probe you run yourself is such a driver**: never run
  `tacphone-eval.mjs` (or any `Debug.Eval` snippet) while a live suite is
  running. Its script errors are logged into the suite's guard window and fail
  an otherwise green suite, and its interest/vehicle writes corrupt the
  scenarios (seen 2026-12-17: a Map run passed all 10 Firefox scenarios and
  still failed on a probe's `!: Type Object, expected Bool`). A probe that moves
  or lifts the player must also arm `player allowDamage false` for its own
  duration and restore `true` at the end, and must never leave the player in or
  falling from a vehicle: re-pin a lifted vehicle to the ground *before*
  dismounting, because unlocking at altitude drops the wreck onto the player and
  dismounting from a hovering one is equally fatal. The same rule covers
  **builds**: `tacphone-eval.mjs` stages each probe as
  `addons/tacphone/dev/tacphone_eval_<id>.sqf` and deletes it afterwards, so a
  probe running during `hemtt build` makes the workspace VFS lose a file it has
  already listed (`VfsError: Could not get metadata …`) and the build fails.
  The tool enforces the first half itself: it refuses to stage while a
  `hemtt.exe` process is alive, on every path that stages - a real eval, a
  daemon request and the daemon's warmup alike - so a probe can no longer
  collide with a build. The second half is still on you: never let a build's
  scratch files outlive the run that made them, because a probe that dies
  mid-flight (a closed WebSocket, a killed launcher) leaves one behind. `hemtt` **compiles** `dev/`
  too, so a syntax error in a throwaway probe fails the whole build: lint
  before building. A probe that looks up a game-side global by name must match
  it **case-insensitively** - `PREP` and `GVAR` both lowercase the entire name,
  so `ace_tacphone_map_fnc_getMarkerChannels` is really
  `ace_tacphone_map_fnc_getmarkerchannels` and
  `GVAR(AppDataInterests)` is `ace_tacphone_appdatainterests`. A
  case-sensitive `find` on the declared spelling silently finds nothing and the
  probe reports an empty result instead of failing. The same silence applies to
  a CBA listener: `CBA_fnc_addEventHandler` takes `[eventName, handler]`, so a
  tag in the first slot registers a handler for an event called by the tag's
  name and never fires. **A probe that observes "nothing happened" is only
  evidence once a control proves its own observer works** - fire the event by
  hand in the same probe, or cross-check against the RPT, before concluding the
  product path is dead (2026-12-17: three probe iterations "proved" the
  `interestClientActivated` join event was dead; it fires correctly, and the RPT
  showed the cargo push going out at the very second the test timed out).
- **Interactive tests**: a scenario that needs a human watching or playing
  (currently only `npm run test:gps-interactive`) must be opt-in through both an
  environment variable and a `--opt-in` flag, must print what the human has to do,
  and must never be part of `test:all`, `test:map` or any default listing.
- **Test analysis**: Automated tests must be deterministic and headless-capable.
  Prefer DOM, attribute, geometry and `getComputedStyle()` assertions over pixel
  inspection. OCR/image analysis is allowed only when it runs locally on the test
  machine without a cloud/external AI service. If AI image analysis is needed, a
  `@LocalAgentHigh` subagent may be used only on the maintainer's machine, and
  only after asking the user first; tests must not depend on that agent for normal
  pass/fail or on other developers' machines.
## Deeper reference

- [`AGENTS/host.md`](AGENTS/host.md) — host internals: panels, layout, loader,
  transport, relay hub, inter-app registry, interests, notifications, options.
- [`AGENTS/apps.md`](AGENTS/apps.md) — app contract, services, interests,
  packaging, runtime dependencies, creating/renaming an app.
- [`AGENTS/map.md`](AGENTS/map.md) — Map app internals; game side in
  [`AGENTS/map-sqf.md`](AGENTS/map-sqf.md), terrain in
  [`AGENTS/map-terrain.md`](AGENTS/map-terrain.md), GPS routing in
  [`AGENTS/map-gps.md`](AGENTS/map-gps.md).
- [`AGENTS/radio.md`](AGENTS/radio.md) — Radio app (TFAR) internals and game-side handlers.
- [`AGENTS/messaging.md`](AGENTS/messaging.md) — Messenger internals and its
  game-side server.
- [`AGENTS/localization.md`](AGENTS/localization.md) — stringtable layout,
  key naming, `t()` usage, excluded text, bundled default table.
- [`ACE_TacPhone_Main/README.md`](ACE_TacPhone_Main/README.md) — host overview,
  development and build.
- [`ACE_TacPhone_Map/README.md`](ACE_TacPhone_Map/README.md) — Map features and usage.
- [`SampleApp/README.md`](SampleApp/README.md) — minimal end-to-end app.
- [`packages/tacphone-api/README.md`](packages/tacphone-api/README.md) — exported
  contract types.
- [`packages/tacphone-build/README.md`](packages/tacphone-build/README.md) —
  `tacphone-build` CLI, shared modules, single-file plugin.
- [`AGENTS/plans.md`](AGENTS/plans.md) — index of the active `PLAN_*.md` design
  documents (Radio, Vehicle/Air HUD, Explosives, Messenger notes) and the two
  scope-only backlogs (GPS trackers, Map completeness), plus their shared rules.
  Active plans live in `plans/`; implemented plans and finished design docs are
  archived in `plans/completed/` — do not read those for task context.
- [`TODO.md`](TODO.md) — all known incomplete work and placeholders.
