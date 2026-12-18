# Workspace, build, and release

Read this when changing workspace scripts, packages, build configuration, or
copying artifacts into the game. Runtime rules live in the area docs.

## Layout

| Path | Purpose |
| --- | --- |
| `packages/tacphone-api/` | `@ace-tacphone/api`: the app-facing contract types (`src/index.ts`, `src/globals.ts`). Types only; runtime is `window.TacPhone`. |
| `packages/tacphone-build/` | `@ace-tacphone/build`: `shared-modules.js`, `singlefile.ts`, and the `tacphone-build` CLI. |
| `ACE_TacPhone_Main/` | Host: React UI, layout, networking, app loader, public API. |
| `ACE_TacPhone_Map/` | Reference app, sibling of the host. |
| `ACE_TacPhone_Radio/` | Radio app (TFAR SR/LR remote control), sibling of the host. |
| `MessagingApp/` | Messenger app (chat, rooms, presence), sibling of the host. |
| `SampleApp/` | Minimal example app; also the new-app template. |
| `WebServerExtension/` | .NET 10 NativeAOT `arma_webhost_x64`; debug-only LAN/dev host. Release builds use the native SQF relay. See [`webhost.md`](webhost.md). |
| `RemoteServer/` | .NET 10 relay + static host for public remote access. Separate deployable, not part of the add-on. See [`remote.md`](remote.md). |
| `WebHostExtension_FeatureFlagsExport/` | C shim for `RVExtensionFeatureFlags`; `WebServerExtension/featureflags.obj` is checked in and linked. |
| `scripts/` | `build-all.mjs`: changed-only build/install; `copy-data.mjs`: post-build copy of web outputs into the game `data\` folders; `test-all.mjs`: all live suites. |
| `../` (`addons/tacphone`) | Parent game add-on: SQF, config, apps. See [`sqf.md`](sqf.md). |

## Commands

From this directory (workspace root):

```powershell
npm install            # one root lockfile, hoisted workspace deps
npm run dev            # host Vite server; open the printed URL
npm run build:all      # DEFAULT for building/installing into the game: web + PBO (+ debug DLL)
npm run build:debug    # web assets only (no PBO): host + every app + data copy
npm run build          # RELEASE ONLY when the user explicitly asks for it
npm run build:host     # host build + data copy
npm run build:host:debug # development host build + data copy
npm run build:apps     # app builds + data copy
npm run build:apps:debug
npm run copy:data      # copy the current dist outputs again
npm run check          # tsc -b in every workspace package, then the string, style and BOM guards
npm run lint
npm run check:importmap
npm run check:bom      # fails when any add-on file starts with a UTF-8 BOM
npm run sync:api-types -- <source.d.ts> <target-dir-or-file>...
npm run test:host      # live host runtime tests; needs the game running
npm run test:host-ui   # Playwright host page tests (audio); needs the host dev page
npm run test:messaging # live Messenger WebSocket tests; needs the game running
npm run test:messaging-ui # Playwright Messenger UI tests; needs the game and host page
npm run test:map       # Map protocol + Playwright browser tests; needs the game running
npm run test:radio     # Radio protocol + Playwright browser tests; needs the game running
npm run test:unit      # game-free unit tests (no Arma, no browser)
npm run test:gps-interactive # opt-in: in-vehicle GPS follow; needs a human
npm run test:radio-interactive # opt-in: real TFAR radios; needs a human
npm run test:all       # every suite above, in one summary; needs the game running
```

**When asked to build for the game or copy files into the game, run
`npm run build:all`.** It is the only root command that builds the PBO and copies
it (plus the debug-only native DLL) into the game; it defaults to debug. It refuses to
install while Arma is running, so ask the user to close the game first (or use
`-- --build-only`).

`npm run build:debug` is a web-only iteration command. It builds the host and
every app and copies those files into the game's git-ignored `data\` folders, but
it does **not** build or install the PBO or the native DLL. A `build:debug` run
alone does not update what the game actually loads from `@acedev`.

Only run the release `npm run build` when the user explicitly asks for a release
build or a shipping artifact; never infer a release build from a generic "build
the project" request. Debug output is unminified, keeps `console.log`, and
carries an inline source map, so the in-game developer console maps the
blob-imported bundle back to the original `.tsx`. The data folders are
git-ignored, so a debug bundle there is a local test artifact, not a release.

`npm run build:all` is the normal build-and-install command for the game. It
checks whether Arma is running (and refuses to install while it is; use
`-- --build-only` to compile anyway), compares web sources to their `dist`
outputs, compares the PBO output to the game-side sources, and (debug builds
only) compares the native web-host sources to the publish DLL. It rebuilds only
the changed pieces, copies changed web data, builds the PBO with
`hemtt build --no-bin --just tacphone` (debug) or `hemtt build --just tacphone`
(release), and copies the PBO and, in debug builds, `arma_webhost_x64.dll` into
the game folders. `-- --check` prints the decisions, `-- --release` selects a
release web/PBO build (manual use only), `-- --force` rebuilds everything, and
`ARMA3_PATH` or `--arma-path` overrides the Arma installation path. Without an
override the script reads
`HKLM\SOFTWARE\WOW6432Node\bohemia interactive\arma 3` value `main` (and the
`...\main` key shape). Release builds neither publish nor install the DLL.

Host (`ACE_TacPhone_Main`):

```powershell
npm run build:debug    # development: unminified + inline source maps
npm run build          # release, only when explicitly requested
npx tsc -b             # typecheck only
```

The root `build:host`/`build:debug` scripts copy the generated host page into the
game data folder automatically (see [Post-build copy](#post-build-copy)).

Public relay (`RemoteServer/`, optional): copy the same host build into the
server before publishing/deploying it:

```powershell
Copy-Item ACE_TacPhone_Main\dist\index.html RemoteServer\src\TacPhone.RemoteServer\wwwroot\index.html
Copy-Item ACE_TacPhone_Main\dist\index.html RemoteServer\publish\wwwroot\index.html
```

The relay serves its own copy of the host page. Updating `addons/tacphone/data/index.html`
and the in-game PBO is not enough; an old relay copy silently drops app pushes
that arrive before the app finishes loading.

Apps (`ACE_TacPhone_Map`, `ACE_TacPhone_Radio`, `MessagingApp`, `SampleApp`),
run from the app folder:

```powershell
npm run build:debug    # development: tsc -b + vite debug + bundle-api-types
npm run build          # release, only when explicitly requested
```

The root `build:apps`/`build:debug` scripts copy the app bundles (including the
Map's `ace_tacphone_ol.js` facade) into the game `data\` folders automatically.
Building one app package directly does not copy anything; use `npm run copy:data`
or the root scripts.

The Map app's build also runs `tacphone-build facade build` after `vite build`
and writes `dist\ace_tacphone_ol.js`; that artifact is a normal
`TACPHONE-BUNDLE:` file and goes into the app's game `data\` folder like the app
bundle. See [`apps.md`](apps.md#runtime-dependencies).

All copy destinations are git-ignored in ACE3. A successful app build also emits
the generated `dist/<name>.d.ts` used by consumers.

## Post-build copy

`scripts/copy-data.mjs` runs after the root build scripts and copies:

| Built file | Game-side target |
| --- | --- |
| `ACE_TacPhone_Main/dist/index.html` | `../data/index.html` |
| `ACE_TacPhone_Map/dist/ace_tacphone_map.js` | `../apps/map/data/ace_tacphone_map.js` |
| `ACE_TacPhone_Map/dist/ace_tacphone_ol.js` | `../apps/map/data/ace_tacphone_ol.js` |
| `ACE_TacPhone_Radio/dist/ace_tacphone_radio.js` | `../apps/radio/data/ace_tacphone_radio.js` |
| `MessagingApp/dist/ace_tacphone_messaging.js` | `../apps/messaging/data/ace_tacphone_messaging.js` |
| `SampleApp/dist/ace_tacphone_sampleapp.js` | `../apps/SampleApp/data/ace_tacphone_sampleapp.js` |
| `ACE_TacPhone_Vehicle/dist/ace_tacphone_vehicle.js` | `../apps/vehicle/data/ace_tacphone_vehicle.js` |
| `ACE_TacPhone_Logistics/dist/ace_tacphone_logistics.js` | `../apps/logistics/data/ace_tacphone_logistics.js` |

Paths are relative to the workspace root. If a target folder does not exist, that
entry is skipped with a log line and the build continues. `node
scripts/copy-data.mjs` copies everything; add `host` or `apps` to copy one group.
The in-game browser keeps `data/index.html` open while Arma is running, so close
the game before a host copy or expect `EBUSY`.

## Applying the game build

Use `npm run build:all`; it builds the changed web/PBO/native pieces, copies web
data, then copies the PBO into `@acedev\addons` and the native DLL into the game
root. It refuses to install while Arma is running.

HEMTT writes the PBO to `.hemttout/build/addons/ace_tacphone.pbo`; a bare
`hemtt build` does **not** update the game, and neither does `npm run build:debug`
(web assets only). If `build:all` cannot find the installation, set `ARMA3_PATH`
or pass `-- --arma-path "<Arma 3 root>"`.

Only if you must copy the PBO by hand, close Arma first and copy the built PBO
over the dev mod copy, then restart:

```powershell
Copy-Item .hemttout\build\addons\ace_tacphone.pbo `
    'D:\Spiele\SteamLibrary\steamapps\common\Arma 3\@acedev\addons\ace_tacphone.pbo' -Force
```

The game loads that PBO from `@acedev\addons` on the next start. Never replace it
while Arma has the file open.

The native extension is separate and debug-only: debug builds load
`D:\Spiele\SteamLibrary\steamapps\common\Arma 3\arma_webhost_x64.dll`. Use
`npm run build:all`; in debug mode it compares the `WebServerExtension` sources
with the publish DLL, runs `dotnet publish` only when needed, and copies the
result to the game root. Release builds skip this entirely (the PBO compiles out
the LAN bridge and the native relay needs no DLL). The game only picks it up on
restart. It refuses to install while Arma is running.

## Build behavior

- `npm run build:all` is the normal game build-and-install command: changed web
  apps, the PBO, and (debug builds only) the native DLL, then the install
  copies.
- `build:all` change-detection does not see the add-on `stringtable.xml` as a
  host dependency (the `tacphoneStringtable` plugin reads it at build time, but
  the file is outside the workspace), so a stringtable edit rebuilds only the
  PBO and packs the stale host `data/index.html` with the old strings still
  baked in. After editing `stringtable.xml`, run `npm run build:host` first,
  then `build:all`.
- `npm run build:debug` is the web-only development build: unminified with an
  inline source map. Its outputs are copied into the git-ignored game `data\`
  folders for local testing; it does not build or install the PBO. Never ship
  them.
- `npm run build` is a release build: minified, no source map, and
  `console.log/debug/info` calls are removed. Run it only when the user
  explicitly asks for a release/shipping artifact. `console.warn` and
  `console.error` stay in both modes; keep them useful.
- An app bundle is never stored as plain JavaScript. Both modes write one ASCII
  line, `TACPHONE-BUNDLE:1:gzip:<base64>`, because `loadFile` and
  `A3API.RequestFile` pass text through C strings and would truncate raw gzip at
  its first NUL byte. The single-file plugin does this after the inline source
  map is attached, so debugging still works. `AppDirectory` unpacks it; there is
  no plain-bundle fallback. See `packages/tacphone-build/README.md`.
- The host produces one self-contained `dist/index.html` (inline script and
  import map) for the in-game `CT_WEBBROWSER`. The host is not compressed this
  way; only app bundles are.
- An app produces one self-contained ESM bundle plus a self-contained
  declaration file. See [`apps.md`](apps.md) for the packaging rules.
- There are no unit *bundles*. `npm run check` is the typecheck; builds run the
  shared-import checker automatically. That checker decodes the bundle first; a
  bundle without the header fails the build of its own package and only warns
  while another package is built, so a stale `dist/` cannot block unrelated
  builds. Game-free unit tests are separate from the build: `npm run test:unit`
  runs `scripts/test-unit.mjs`, which spawns the Messenger, Map and Radio unit
  runners (the Radio runner covers the six browser-free modules `frequency`,
  `radio-id`, `ptt-machine`, `radio-state`, `debounce` and
  `radio-frequency-object`; see
  [`ACE_TacPhone_Main/test/README.md`](../ACE_TacPhone_Main/test/README.md)).
- Live runtime suites need the game and web host running: `npm run test:host`
  (see [`ACE_TacPhone_Main/test/README.md`](../ACE_TacPhone_Main/test/README.md)),
  `npm run test:messaging` (see
  [`MessagingApp/test/README.md`](../MessagingApp/test/README.md)),
  `npm run test:messaging-ui` (Playwright Messenger UI, including marker sharing
  and Map focus), and
  `npm run test:map` (see [`ACE_TacPhone_Map/test/README.md`](../ACE_TacPhone_Map/test/README.md);
  its browser scenario uses Playwright with the installed browser channel),
  and `npm run test:radio` (Radio protocol suite plus the Playwright
  `radio-ui` scenario; see
  [`ACE_TacPhone_Radio/test/README.md`](../ACE_TacPhone_Radio/test/README.md)).
  `npm run test:host-ui` is the host's own Playwright suite (audio unlock,
  keep-alive and the one pending sound); it takes the same prerequisites as the
  other browser suites. The host suite also has a browser checklist for the
  Options panel and Map settings. `npm run test:all` runs the host, Messenger,
  Map, Radio and `unit` suites sequentially and prints one summary. Browser suites run
  once per available browser: Chrome plus Firefox when
  `npx playwright install firefox` has been run, otherwise Firefox is reported
  as skipped. Use `-- --browsers chrome` to force one engine, `-- --suite
  unit,map`, `-- --no-browser` or `-- --fail-fast` to narrow it. Add `-- --slow`
  to the browser suites (or `test:all`) to show the Playwright browser and slow
  every action; `--slow-ms <ms>` changes the delay.
- **`npm run test:gps-interactive` is opt-in only.** It needs a human inside a
  vehicle, so it is deliberately absent from `test:all`, `test:map` and every
  default listing; without `$env:TACPHONE_GPS_INTERACTIVE = '1'` (or `--opt-in`)
  the runner prints the instructions and exits 0 with a SKIP. Never add it to an
  aggregate suite.
- **`npm run test:radio-interactive` is opt-in only.** It needs a human with a
  TFAR SR handheld and an LR backpack equipped, so it is deliberately absent
  from `test:all`, `test:radio` and every default listing; without
  `$env:TACPHONE_RADIO_INTERACTIVE = '1'` (or `--opt-in`) the runner prints the
  instructions and exits 0 with a SKIP. Never add it to an aggregate suite.
- **Live suites must not import app source; the unit tier imports pure modules
  through the Vite loader.** The live Node/browser scenarios use only the public
  protocol, the DOM and the debug hooks. `test/unit/*.unit.mjs` may import a
  verified browser-free app module through `ts-module.mjs` (an in-memory Vite
  bundle of the real TypeScript); modules that touch `window`/DOM at import time
  (for example `GpsModule.ts`) stay out, and `gps-payload` asserts that guard.
- The shared test harness lives in `ACE_TacPhone_Main/test/lib/`:
  `browser.mjs` (`DEFAULT_PAGE_URL`, channel, `launchBrowser`), `host-page.mjs`
  (`launchHostPage`, `openAppThroughChooser`, `activatePanelTab`, `requestApp`),
  `skip.mjs` (`SkipError`/`skip`), `assertions.mjs`, `ws-client.mjs` (the one
  RFC 6455 client, with per-request `{ app }` and the Messenger push helpers),
  `ts-module.mjs`/`unit-runner.mjs` (game-free unit loader and CLI). App test
  folders import it and keep
  only app-specific helpers (the Map keeps `map-page.mjs` with `openMapPage`,
  `getMapState`, `getMapView` and the marker/polyline protocol helpers, plus
  `gps-page.mjs` with `openGpsPage`, `getGpsDebug`, `waitForGpsDebug`,
  `gpsCall`, `gpsT`, `pointAt`; the Messenger keeps `fake-players.mjs`).
  Never keep a second copy of a shared helper, and `ACE_TacPhone_Main/test` must
  not import `ACE_TacPhone_Map`, `MessagingApp` or `SampleApp`.

## `@ace-tacphone/api`

The single source of truth for what an app may import:

- `TACPHONE_API_VERSION` (currently `2`) and the app module/panel types.
- `TacPhoneHost` (`window.TacPhone`) and every host service type.
- The `Window.TacPhone` augmentation in `src/globals.ts`.

Add or change public types here first, then implement them in
`ACE_TacPhone_Main/src/Backend/Host.ts` (and the owning service module). Host
code re-exports the same contract through `src/TacPhoneMain.ts`; apps must not
import that file.

## `@ace-tacphone/build`

Read [`packages/tacphone-build/README.md`](../packages/tacphone-build/README.md)
before changing it. The parts that affect day-to-day work:

- `shared-modules.js` is the sole source for the host import map, the host module
  map (`window.TacPhone.modules`), Vite dedupe, app build externals, and the
  checker. To add a shared module, update this file **and** publish its namespace
  in `ACE_TacPhone_Main/src/Backend/SharedModules.ts`; apps cannot add mappings.
- `singlefile.ts` (`@ace-tacphone/build/singlefile`) inlines CSS/assets for app
  bundles. The host uses `vite-plugin-singlefile` instead; do not swap them.
- `tacphone-build bundle-api-types --app . --entry src/api.ts --name <Name>`
  bundles an app's inter-app types into `dist/<name>.d.ts`.
- `tacphone-build sync-api-types <source.d.ts> <target...>` copies an already
  generated app declaration to consumers. Never hand-edit a synced copy.
- `tacphone-build facade build --app <dir> --package <name> --prefix <prefix>
  --out <file>` turns the specifiers a `tacphoneFacade()` build externalized into
  one compressed facade module; the Map app runs it after `vite build`.
- `tacphone-build check-shared-imports` validates the host import map and every
  discovered app bundle; it also runs at the end of every build.
- `tacphone-build check-strings` (part of `npm run check`) fails when web code
  uses a stringtable key that is undefined or has no English text, and lists
  unused keys. See [`localization.md`](localization.md).
- `scripts/check-bom.mjs` (part of `npm run check`, standalone as
  `npm run check:bom`) fails when any text file in the add-on starts with a
  UTF-8 BOM. HEMTT and the Arma config/stringtable parser reject or mis-read
  those files, so save without a BOM. .NET tooling re-introduces BOMs into
  generated `obj/` files (restore's `.nuget.g.props`, the AOT linker's
  `link.rsp`) after any `dotnet` restore/build/test run under
  `WebServerExtension` or `RemoteServer`; `build:all` strips them from every
  project's `obj/` before the HEMTT PBO build, so a BOM `error[BOM]` from
  HEMTT means a new .NET project appeared that `build-all.mjs` does not list
  in `BOM_OBJ_DIRS`.
- `tacphone-build base-strings --download` lists base-game stringtable entries
  whose English text matches an add-on key, with all their translations, so an
  existing vanilla string can be reused instead of adding a new one.
- `tacphone-build translate` fills missing languages with AI translations and
  marks those language tags `ai-translated="true"`. See
  [`localization.md`](localization.md#ai-translations).
- `hemtt ln sort` drops unknown XML attributes; run `tacphone-build mark-ai`
  afterwards to restore the per-language `ai-translated="true"` marks from the
  saved list.
- `tacphoneStringtable({ path })` (host `vite.config.ts`) bundles the add-on
  stringtable into `index.html` as a compressed default table; do not parse the
  XML at runtime for it.

The host no longer generates or syncs `TacPhoneMain.d.ts`, and no app keeps a
copy of the host contract.
