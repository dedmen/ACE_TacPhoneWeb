# @ace-tacphone/api

The app-facing contract of the TacPhone host. This package is the single source
of truth for what an app may import: type declarations, a few runtime constants
and the small shared app helpers (`t`, `createAppInit`, `createExternalStore`,
...), and it never imports host implementation code.

```ts
import type { AppPanelInfo, AppProps, TacPhoneHost } from '@ace-tacphone/api';
import { TACPHONE_API_VERSION } from '@ace-tacphone/api';
```

At runtime the same contract is the single host object `window.TacPhone`
(see `src/globals.ts`); apps never import a host module. The package ships
TypeScript sources directly (`main`/`types` point at `src/index.ts`), so it is
consumed through the workspace's TypeScript build, not prebuilt `.d.ts` files.

## What it exports

| Export | Purpose |
| --- | --- |
| `TACPHONE_API_VERSION` | Contract version (`2`). Every app module must export the same `apiVersion`. |
| `AppProps` | Props of every panel component: `appId`, `panelId`, `node`, `model`, `panel`. The host is the global `window.TacPhone`. |
| `AppModule`, `AppPanelInfo`, `AppComponent` | App entry module and panel registration. |
| `TacPhoneHost` | The `window.TacPhone` object: `apiVersion`, `reactVersion`, `networking`, `apps`, `panels`, `interApp`, `interests`, `notifications`, `audio`, `gameInfo`, `localization`, `options`, `theme`, `utils`, `components`. |
| `ThemeApi`, `ThemeVariant`, `ThemePalette` | `window.TacPhone.theme`: the active display variant (`field` / `night` / `day`), `onDidChange` subscriptions, and the frozen colour palettes (`palette()` for the active variant, `paletteOf(variant)` for a fixed one) that canvas/SVG/OpenLayers renderers use instead of CSS. |
| `t` | Localized text of one key (`%1`..`%9` replaced by `args`); the single translation helper every app re-exports from its `src/i18n.ts` (which keeps the app's `*_BASE_GAME_STRINGS` list). |
| `errorMessage` | One-line description of an unknown error (`error instanceof Error ? error.message : String(error)`), shared by all log/UI sites. |
| `ExternalStore`, `createExternalStore` | The external-store skeleton behind `useSyncExternalStore`: listener set, notify loop and a snapshot with stable identity. `createExternalStore(build)` returns `{ subscribeToSnapshot, getSnapshot, commit }`; a store keeps only its state and snapshot logic and calls `commit(rebuild)` when it changes (skipping the commit while nothing changed, so React skips the re-render). |
| `createPushRouter` | The module-scope game-push router of an app entry point: one `CommandRegistry`, the same handler registered for every push command, and `route(message)`; returns `{ registry, route }`. |
| `createAppInit`, `AppInitOptions` | The idempotent app `init()`: preloads `baseGameStrings`, calls `registerOptions` (re-called on every localization change) and awaits `extra`. Memoized on the first call; a failed run is forgotten, so the next `init()` retries instead of replaying a cached failure. |
| `readOptionChoice`, `readOptionBool`, `readOptionNumber` | Validated reads of `window.TacPhone.options` (`app`, `key`, plus `allowed` for choices), falling back when the stored value has the wrong shape or is out of bounds. |
| `onAppOptionsChanged` | Subscribes to the option changes of one app only; returns the unsubscribe function. |
| `installTestHookWhenDevOrDebug` | The shared test-hook install gate: installs when the page is a Vite dev build (`import.meta.env.DEV`), otherwise when the game reports debug mode (`gameInfo.whenReady()`); `installedCheck` makes it idempotent. |
| `ComponentsApi`, `SelectMenuProps`, `SelectOption` | `window.TacPhone.components`: reusable host components. `SelectMenu` is the listbox select whose menu is portaled to `document.body` (fixed position, above the rest of the UI, no layout/scrollbar impact on the owner). |
| `GameInfo`, `GameInfoApi` | One-time mission snapshot: `multiplayer`, `playerId` (session-local DirectPlay id), `playerUid` (stable per-account id, the key for roles/ownership), `missionName`, `terrainName`, `gameVersion`, `debug`; access through `window.TacPhone.gameInfo.whenReady()`, `get()`, `refresh()` (re-request after a failed load) and `isDebug()`. |
| `LocalizationApi` | `window.TacPhone.localization`: `t(key, ...args)`, `has`, `load`, `whenReady`, `loadStringtables`, `language`, `onDidChange`. Keys live in the add-on stringtable; see `AGENTS/localization.md`. |
| `AudioApi`, `AudioDeviceInfo`, `SpeechOptions` | `window.TacPhone.audio`: `play(preset)` (synthesised, master-volume scaled), `setMasterVolume(volume)`/`playTestSound(volume?)` (0..100), output device `enumerateDevices()`/`setSinkId()`, speech `speak()`/`stopSpeaking()`. |
| `AppOptionsApi`, `AppOptionsRegistration`, `AppOptionDefinition`, `AppOptionPreset` | `window.TacPhone.options`: per-app option schemas (`boolean`/`number`/`select`/`text`, plus value-less `action` buttons with an `onClick`) that persist with the layout and render in the host Options panel. |
| `AppInfo` | Also carries `stringtable`: the app's own stringtable path, empty when it shares the host add-on's file. |
| `Networking` | `WhenReady`, `Request`, `OnConnectionChange`, `LoadGameFileText`, `LoadGameFileTexture`, `LoadGameTerrain`, `ReplyTerrainSVG`, `OnMessageFromGame`. |
| `TerrainData`, `TerrainLayer`, `TerrainLayerListener`, `TerrainLayerProgress` | Return type of `LoadGameTerrain()`: terrain `width`/`height` and standalone per-layer SVG documents, plus the optional per-layer progress callback. |
| `AppCatalog`, `AppInfo`, `PanelMeta` | Read-only app and panel catalog (`window.TacPhone.apps`). |
| `PanelDirectoryApi`, `PanelInfo`, `PanelInstance`, `OpenPanelOptions`, `OpenPanelResult`, `PanelRect`, `PanelPlacement` | Panel enumeration and control. |
| `InterAppRegistry`, `AppServiceInfo`, `InterAppRegistration`, `TargetOptions`, `TargetPolicy`, `TargetChooser` | Inter-app services, routing, and the cross-app event bus: `publish(event, payload?)` (synchronous, no-op without subscribers) and `subscribe(event, handler)` (returns the unsubscribe function; the host drops a panel's subscriptions when that panel unmounts). |
| `InterestRegistryApi` | Reference-counted data interests. |
| `NotificationCenterApi`, `NotificationOptions`, `InGameNotificationOptions`, `TacPhoneNotification`, `NotificationTapHandler`, `NotificationAction` | Toast banners; `inGame` additionally renders the notification outside the phone (`style`, `chat`). |
| `TacPhoneUtils`, `CommandRegistry`, `CommandRegistryConstructor`, `CommandHandler` | `CommandRegistry`, `PanelContext`, `usePanel()`, and the gzip/base64 helpers `compressAndToBase64` and `decompressFromBase64`. |

## App module contract

```ts
import type { AppModule, AppPanelInfo } from '@ace-tacphone/api';

export const apiVersion = 2; // required, must equal TACPHONE_API_VERSION

export function GetTacPhoneApps(): AppPanelInfo[] { /* ... */ }
export function OnMessageFromGame(message: object): void { /* optional */ }
```

`init()` is optional and runs once before `GetTacPhoneApps()`. `GetTacPhoneApps`
may return a promise. Apps read the host directly from `window.TacPhone`; it is
not passed as an argument or prop. A wrong `apiVersion` makes the app a failed
entry in `window.TacPhone.apps.failedApps` with a clear message.

## Notes

- `LoadGameTerrain(config, onLayer?)` resolves to a `TerrainData`
  (`width`, `height`, `layers`) instead of a raw SVG string. The in-game
  transport splits the SVG into standalone per-layer documents and streams
  compressed chunks; the browser transport reassembles them (and still accepts
  the legacy whole-SVG reply). The optional `onLayer` callback receives
  `TerrainLayerProgress` (`layer`, `index`, `count`, `width`, `height`) as soon
  as each layer is decoded, so an app can render cheap layers while heavy ones
  are still transferring; the promise still resolves with all of them.
- `TerrainLayer` is one standalone layer SVG; `TerrainLayerListener` and
  `TerrainLayerProgress` are the progressive-delivery types.
- `ReplyTerrainSVG(uid, config)` is the host-internal producer path used by the
  built-in main app; only the in-game transport implements it.
- Apps should also expose their inter-app service types from `src/api.ts`; that is
  bundled into `dist/*.d.ts` by `@ace-tacphone/build`, not by this package.
- There is no `TacPhoneMain.d.ts` any more. `ACE_TacPhone_Main/src/TacPhoneMain.ts`
  only re-exports this contract for host code; apps must not import it.

