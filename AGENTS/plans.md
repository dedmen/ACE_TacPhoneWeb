# Plans

Read this when a task mentions the Radio, Vehicle/Air HUD, Explosives,
Messenger notes, Logistics, in-game (non-phone) notifications,
GPS trackers, "Map completeness" or the military UI redesign, and before
implementing anything from one of those plans.

Active (not implemented) plans live in `plans/`; each is self-contained and owns
its own file map, phases, tests and open questions. This file only indexes them
and states the rules they share. Implemented plans and finished design docs are
archived in `plans/completed/` (below).

## Active plans (`plans/`)

| Plan | Status | Product | Implementation |
| --- | --- | --- | --- |
| [`PLAN_MILITARY_UI.md`](../plans/PLAN_MILITARY_UI.md) | implemented (2026-11-08; UI-kit browser assertions and AI translations added 2026-11-20; live re-verification pending unrelated Radio/Map/Vehicle fixes) | One military field-terminal visual language and a host-exported component/token kit | `ACE_TacPhone_Main` theme + components; restyles `ACE_TacPhone_Map`, `MessagingApp`, `ACE_TacPhone_Radio`, `ACE_TacPhone_Vehicle` (panel + HUD), `ACE_TacPhone_Logistics`, `SampleApp` |
| [`PLAN_RADIO.md`](../plans/PLAN_RADIO.md) | implemented | TFAR SR/LR remote control, PTT over the relay | `ACE_TacPhone_Radio` + `addons/tacphone/apps/radio` (`ace_tacphone_radio`) |
| [`PLAN_EXPLOSIVES.md`](../plans/PLAN_EXPLOSIVES.md) | plan, ready to start | ACE charge registry with stored positions, remote detonation | `ACE_TacPhone_Explosives` + `addons/tacphone/apps/explosives` (`ace_tacphone_explosives`) |
| [`PLAN_MESSENGER_NOTES.md`](../plans/PLAN_MESSENGER_NOTES.md) | plan, ready to start | Private per-player notes room inside the Messenger | no new app; extends `MessagingApp` + `apps/messaging` |
| [`PLAN_LOGISTICS.md`](../plans/PLAN_LOGISTICS.md) | implemented (2026-11-06; the live protocol suite still needs its first run against a fresh debug mission) | Server-authoritative logistics queue: worker role, progress states + requester/worker cancel, per-request Messenger room, marker/map-pick locations | `ACE_TacPhone_Logistics` + `addons/tacphone/apps/logistics` (`ace_tacphone_logistics`); adds `pickPosition({ allowMarkers })` to the Map service |
| [`PLAN_IN_GAME_NOTIFICATIONS.md`](../plans/PLAN_IN_GAME_NOTIFICATIONS.md) | phases 1–4 implemented (SQF `Notify.Show` + templates, `inGame` web option, live `notify` scenario, docs); stretch phase 5 (chat-line polish, custom `CfgSounds`, 3D-anchored variant) optional | In-game (non-phone) toasts for the owning player while the phone is closed: `Notify.Show` on the built-in `main` app, `BIS_fnc_showNotification` rendering, `inGame` option on the host notification API | No new app: extends `addons/tacphone` (main app) + `ACE_TacPhone_Main` + `@ace-tacphone-api` |
| [`PLAN_GPS_TRACKERS.md`](../plans/PLAN_GPS_TRACKERS.md) | plan, ready to start | Live tracked entities: game-side tracker addon (no app of its own), panel + map layer inside the Map app | `ace_tacphone_trackers` game addon (`apps/trackers`, depends on `ace_tacphone_map`); web UI inside `ACE_TacPhone_Map` |
| [`PLAN_MAP_COMPLETENESS.md`](../plans/PLAN_MAP_COMPLETENESS.md) | **scope only** | Marker shapes, import/export, per-channel solo, live grid | extends `ACE_TacPhone_Map`; no new addon |
| [`PLAN_MAP_MARKER_SHAPES.md`](../plans/PLAN_MAP_MARKER_SHAPES.md) | code complete (2026-11-21: all three phases' code, docs and unit tests; check/unit/build green, PBO installed); live verification pending (`marker-protocol` shape scenario + in-game visuals) | Rectangle/ellipse marker rendering (read-only, display only) | extends `ACE_TacPhone_Map` + `apps/map` (`ace_tacphone_map`); no new app |
| [`PLAN_MAP_GRID.md`](../plans/PLAN_MAP_GRID.md) | plan, ready to start | Cursor grid readout + live-rendered grid | extends `ACE_TacPhone_Map` (+ one game request in phase 3); no new app |
| [`PLAN_VEHICLE_PFD_ND.md`](../plans/PLAN_VEHICLE_PFD_ND.md) | plan, ready to start (design settled 2026-12-18; the open questions block phases 1–3 only) | PFD-style attitude display + Navigation Display with game-data overlays (markers, airports/ILS, sensor targets, cloud density) | `ACE_TacPhone_Vehicle` (HUD + nav view) + `addons/tacphone/apps/vehicle`; no new app |
| [`tacphone-remote-p2p-future.md`](../plans/tacphone-remote-p2p-future.md) | deferred, not scheduled (P2P WebRTC via libdatachannel; the relay stays as fallback) | Peer-to-peer transport in front of the public relay | extension + `RemoteServer/` only; no new app |

The panels each plan fixes (do not invent new ids):

| Plan | Panels |
| --- | --- |
| Radio | `ACE_TacPhone_Radio` |
| Vehicle | `ACE_TacPhone_Vehicle`, `ACE_TacPhone_Vehicle_Hud` |
| Explosives | `ACE_TacPhone_Explosives` |
| Notes | `Messaging` (unchanged) |
| Logistics | `ACE_TacPhone_Logistics` |
| Trackers | `ACE_TacPhone_Map_Trackers` |

The interests each plan fixes. Interest names are literal strings, not macros:
an app's own interest is written with `QGVAR(name)` (which expands to
`ACE_TacPhone_<App>.name`), and another app's interest is spelled out in full.

| Interest | Rate | Owner |
| --- | --- | --- |
| `ACE_TacPhone_Radio.radios` | push on change | Radio panel |
| `ACE_TacPhone_Vehicle.anim` | 5 Hz | Vehicle panels |
| `ACE_TacPhone_Vehicle.state` | 20 Hz | Vehicle panels |
| `ACE_TacPhone_Vehicle.nav` | 1 Hz while the ND view is open + change pushes (PLAN_VEHICLE_PFD_ND) | Vehicle panel (NAV DISP) |
| `ACE_TacPhone_Explosives.charges` | 1 Hz refresh + change pushes | Explosives panel |
| `ACE_TacPhone_Logistics.requests` | event pushes + snapshot on request | Logistics panel |
| `ACE_TacPhone_Map.trackers` | 1 Hz refresh + change pushes (server-side, interest relayed to the server) | Trackers panel + tracker layer (Map app) |

## Implemented — archived (`plans/completed/`)

**IMPLEMENTED — archived. Do not read these for task context; the live code and
the area AGENTS files are the source of truth.** They are kept as design
history; check the code and `TODO.md` before assuming a statement in one still
holds.

| File | What it documents |
| --- | --- |
| [`PLAN_GPS.md`](../plans/completed/PLAN_GPS.md) | GPS mode and route planning in `ACE_TacPhone_Map` |
| [`PLAN_LOCALIZATION.md`](../plans/completed/PLAN_LOCALIZATION.md) | stringtable layout, keys, `t()` usage |
| [`PLAN_MAP_MARKER_CHANNELS.md`](../plans/completed/PLAN_MAP_MARKER_CHANNELS.md) | marker channels, global game info, create dialog |
| [`PLAN_MARKER_DIALOG_SELECTMENU_TESTS.md`](../plans/completed/PLAN_MARKER_DIALOG_SELECTMENU_TESTS.md) | marker dialog, reusable `SelectMenu`, marker UI tests |
| [`PLAN_API_REWORK.md`](../plans/completed/PLAN_API_REWORK.md) | API / build rework (`@ace-tacphone/api`, `tacphone-build`) |
| [`PLAN_APP_DEPENDENCIES.md`](../plans/completed/PLAN_APP_DEPENDENCIES.md) | app dependencies via `es-module-shims` |
| [`PLAN_DATA_INTERESTS.md`](../plans/completed/PLAN_DATA_INTERESTS.md) | demand-driven game → web data interests |
| [`PLAN_PUBLIC_ROOMS.md`](../plans/completed/PLAN_PUBLIC_ROOMS.md) | public Messenger group rooms (empty `inviteKey`), public list + one-tap join |
| [`tacphone-native-relay.md`](../plans/completed/tacphone-native-relay.md) | native SQF `webRequest` relay design |
| [`tacphone-remote-relay.md`](../plans/completed/tacphone-remote-relay.md) | public relay transport (relay-only): extension relay client, SQF commands, pairing/share UI, `RemoteServer/` |
| [`tacphone-terrain-cache.md`](../plans/completed/tacphone-terrain-cache.md) | in-game terrain request cache |
| [`tacphone-terrain-chunking.md`](../plans/completed/tacphone-terrain-chunking.md) | per-layer terrain chunking |
| [`tacphone-static-compression.md`](../plans/completed/tacphone-static-compression.md) | precompressed static host assets |
| [`tacphone-native-websocket-future.md`](../plans/completed/tacphone-native-websocket-future.md) | the native-WebSocket decision |
| [`PLAN_VEHICLE_AIRHUD.md`](../plans/completed/PLAN_VEHICLE_AIRHUD.md) | Vehicle controls/instruments and a canvas Air HUD with a virtual horizon |

## Rules

- **A plan is design, not code.** Nothing in a plan's file map exists until that
  phase lands. Do not reference plan files as if they were source.
- **`scope only` means stop.** `plans/PLAN_MAP_COMPLETENESS.md` is agreed
  intent, not a design. Do not elaborate, implement or wire it until the
  user asks for that file by name. `TODO.md` may link the file, but do not
  turn its bullets into tasks.
- **No half-wired apps.** Each plan ends a phase with a build and a check and
  never leaves an app registered in `apps.hpp` without a bundle, or a bundle
  without a copy entry. Follow [`apps.md`](apps.md) for naming, packaging,
  interests and localization.
- **Build rules.** The shared build rules (commands, generated artifacts,
  PowerShell `;`, release only on request) live in [`build.md`](build.md) and
  [`AGENTS.md`](../AGENTS.md); plans must not restate them.
- **Docs win on conflict.** If a plan contradicts `AGENTS/*.md`, the AGENTS file
  is right until the plan is implemented; then change code, doc and plan line in
  the same change.
- **Keep `TODO.md` thin.** A plan owns its own checklist. `TODO.md` links the
  plan and may name the one blocker to settle first; everything else stays in the
  plan until the matching phase has landed, and then moves over with the same tag
  and wording.
- **Do not add an app to the workspace, build scripts, `.gitignore`,
  `stringtable.xml` or the root README "available apps" list before phase 1 of
  its plan.** A chooser entry without a bundle is worse than no entry.

## When a plan is implemented

1. Flip the status line at the top of the plan to `implemented`, or delete the
   plan when nothing in it is left open.
2. Move the plan to `plans/completed/` (it joins the archived index above).
3. Update [`AGENTS.md`](../AGENTS.md) (routing table row, web-code list) and the
   plan's own "Docs to update" section in the same change.
4. Move whatever the plan could not finish into `TODO.md` with the same tags and
   wording, then remove it from the plan.
5. Add the interest to [`sqf.md`](sqf.md)'s interest examples and the panel id to
   the app table in [`apps.md`](apps.md).
