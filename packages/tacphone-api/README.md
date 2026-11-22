# @ace-tacphone/api

The app-facing contract of the TacPhone host. This package is the single source
of truth for what an app may import: it contains only type declarations and a few
runtime constants, and never imports host implementation code.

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
| `TacPhoneHost` | The `window.TacPhone` object: `apiVersion`, `reactVersion`, `networking`, `apps`, `panels`, `interApp`, `interests`, `notifications`, `audio`, `gameInfo`, `localization`, `options`, `utils`, `components`. |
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

