# Vehicle app, game side (SQF handlers)

Read this only for the Vehicle app's game side: the request handlers in
`apps/vehicle`, the push builders, the interests' SQF handlers and the
`Debug.*` commands. The web side (panels, module, canvas HUD) is in
[`vehicle.md`](vehicle.md); the shared request/response protocol and
interest mechanics in [`sqf.md`](sqf.md).

## File map

Game (`apps/vehicle/functions`, relative to the parent add-on):

| File | Role |
| --- | --- |
| `fnc_processBrowserRequest.sqf` | `GetVehicle`, `Do` (incl. the `Airdrop` action), `Debug.*` commands. |
| `fnc_onInterestChanged.sqf` | Install/remove the `anim`/`state` PFHs and the cargo inventory event handlers per interest, idempotent. |
| `fnc_onVehicleChanged.sqf` | Player `GetInMan`/`GetOutMan` unit EHs (raw `addEventHandler`; `CBA_fnc_addPlayerEventHandler` does not know these events and returns -1): the event's vehicle argument drives the `Vehicle.Changed` push; a vehicle change mid-drop pushes a `cancelled` airdrop; boarding pushes the fresh `Vehicle.Cargo` snapshot (the cargo push is otherwise activation- and inventory-change-driven). |
| `fnc_getVehicleInfo.sqf`, `fnc_getCapabilities.sqf` | Identity, capability detection (incl. `hasCargo` and `seats` — the total seat count from the engine's position list `count (fullCrew [vehicle, "", true])`, every position occupied or empty (turrets AND cargo seats), occupancy-invariant so the per-vehicle cache is safe; the `gear` animation source is engine-provided at runtime — in neither config nor model — so `hasGear`/`canGear` gate on `gearRetracting`, not an `AnimationSources` class), crew snapshot. |
| `fnc_pushAnim.sqf` | 5 Hz `Vehicle.Anim` payload (incl. the airdrop readiness pair for cargo aircraft). |
| `fnc_buildAnimPayload.sqf` | The anim payload body: instruments, damage, `slingLoaded`, and `canAirdrop`/`airdropReason` (`unlevel`/`low`) built from the same gate expressions as `fnc_doAirdrop`. |
| `fnc_pushState.sqf` | 20 Hz `Vehicle.State` payload (one hashmap + `toJSON` per tick, all interested clients). |
| `fnc_pushCrew.sqf` | Crew push on `GetInMan`/`GetOutMan` (raw unit EHs, registered while `anim` is held). |
| `fnc_pushSling.sqf` | 5 Hz `Vehicle.Sling` push (0.2 s PFH) to the `sling` interest holders, driver-gated, with an immediate one-off push on activation. |
| `fnc_buildSlingPayload.sqf` | The sling payload body: the heli `heading`, `hookReachM` (`SLING_ATTACH_2D` — the web draws its hook-reach circle from it) plus the sling candidates from the shared scan, nearest first, capped at 10, each `{netId, name, relX, relY, width, length, heading, clearance, attached, canLoad}` (position centre and `clearance` in the world frame, X = east / Y = north, from the world-space bounding-box corner sweep; `width`/`length` are the body-frame footprint extents — local Y lateral, local X along `heading` — so the scope draws the footprint rotated to the target's real orientation; `clearance` is heli bottom to cargo top; `name` is the class `displayName`, or a readable name derived from the config name when the class has none — `B_Quadbike_01_F` → `Quadbike 01` — so the scope never shows a netId or the raw class name). |
| `fnc_scanSlingTargets.sqf` | The shared sling candidate scan used by `fnc_doSlingLoad` and `fnc_buildSlingPayload` so the hook and the scope agree on the pick: `AllVehicles`/`ThingX` within the radius (3D distance, `SLING_SCAN_RADIUS` 50 m — capped so the scope stays an aiming aid, not a wide-area radar) that are alive, NOT animals (`isKindOf "Land_Creatures"` — snakes etc. are engine "vehicles") and not carried by another heli, `[Object, canLoad]` pairs nearest first, NOT capped. There is NO vertical listing filter: everything in the radius is shown (a not-yet-reachable target is drawn de-emphasized by the web, never hidden). `canLoad` is the hook's real verdict: the game's `_heli canSlingLoad _obj` (cached per netId, rebuilt when the heli changes) AND the native pilot-hook reach around the heli BELLY (its bounding-box bottom, the same reference the scope's `clearance` uses) — within `SLING_ATTACH_2D` (5 m) horizontal and the cargo top at most `SLING_ATTACH_HEIGHT` (10 m) BELOW the belly, or up to `SLING_ATTACH_ABOVE` (5 m) ABOVE it (a vehicle parked under a grounded helicopter, which the engine's own verdict accepts, e.g. a car roof ~2 m above the skids); the reach is re-checked every tick (it changes with the flight), only the game verdict is cached. |
| `fnc_buildCargo.sqf` | The `Vehicle.Cargo` payload body: the ACE inventory as `{id, name, size, duration}` items (objects by netId, classnames by themselves; `duration` is the paradrop delay in seconds from `ace_cargo_fnc_getDelayItem`, the same value the drop itself uses) plus `spaceFree`/`capacity`. |
| `fnc_pushCargo.sqf` | Interest-gated one-off `Vehicle.Cargo` push: on cargo interest activation (initial snapshot), on every later client join (the per-client `interestClientActivated` event, so a second phone sees the list too), on boarding a vehicle (so a cargo-interest holder does not keep the previous vehicle's list) and the four ACE cargo inventory events, driver and `hasCargo` gated. |
| `fnc_pushAirdrop.sqf` | One-off `Vehicle.Airdrop` push (`inProgress`/`dropped`/`cancelled` + `duration?`/`error?`); not interest-gated, like `Vehicle.Changed`. |
| `fnc_doControl.sqf` | Validated action dispatch with rate limiting (routes `Airdrop` to `fnc_doAirdrop` with the requested item id). |
| `fnc_doAirdrop.sqf` | Airdrop one ACE cargo item: re-checks item, aircraft, the single-drop guard and the gate expressions (tilt/height; deliberately no speed/reverse gate), then starts cargo's progress bar. The bar's condition also fails once `GVAR(airdropActive)` is cleared or no longer matches the drop's id (a cancel happened), and the fail callback suppresses its own push and state cleanup the same way - the cancel path (`fnc_cancelAirdrop`) owns the one `cancelled` push and the bar stops and cuts its display by itself. Both guards check `isNil` before `isNotEqualTo`: a comparison against the cleared (nil) state does not yield a boolean but nil (falsy), so a plain `isNotEqualTo` guard never fires and the bar would run on to a `dropped` push the cancel already ruled out. The drop runs through cargo's own `ace_cargo_paradropItem` event and confirms by push. |
| `fnc_doSlingLoad.sqf` | Hook attach/detach: attach picks the first (nearest) `canLoad` pair of the shared 50 m 3D scan — the scan's reach gate (5 m 2D / 10 m below the heli belly, 5 m above tolerance) means out-of-range cargo is never picked, matching the game's own pilot hook — and `setSlingLoad`s it. The attach record is a per-heli hashmap (heli netId → `[cargo, cargo rope attach, heli rope attach]`): a failed attach rolls both rope-attach flags back, a release detaches and restores both previous states, and a second heli attaching never overwrites the first heli's record. |
| `fnc_debugVehicleInfo.sqf` | `__A3_DEBUG__` only. |
| `debug/fnc_debugPrepareVehicle.sqf` | `__A3_DEBUG__` only; test-scene builder: spawns a helicopter **on a landing strip** and seats the player plus an AI copilot. The strip is resolved from `CfgWorlds` — `ilsPosition` first, else the nearest named airfield from `Names` (label match on airport/airstrip/airfield/airbase/air station), else the old `findEmptyPosition` around the player as a last resort. This replaced "a clear pad near the player", which on hilly terrain picked a slope: the helicopter spawned intersecting it, took collision damage and was destroyed, and every later scenario that reused the vehicle then failed. The pad's altitude comes from `getTerrainHeightASL`, never from `findEmptyPosition`'s return value — that zeroes z, so spawning there buries the vehicle under the surface. The player is teleported onto the strip beside the helicopter (ground onto ground); the old "never move the player" rule guarded against a teleport mid-fall or mid-boarding, and the function already forces the player out of any vehicle first. Boards with the real `GetInDriver`/`GetInTurret`/`GetOut` actions (AI copilot via `moveIn*`), so the game's vehicle events and the phone UI see an authentic change. Repeated calls clean up the previous scene first. |
| `debug/fnc_debugAddCargo.sqf` | `__A3_DEBUG__` only; loads a test crate (default `B_supplyCrate_F`, `RoadCone_F` is the size-1 fast drop) into the player's vehicle through the cargo addon's own load function (`ace_cargo_fnc_loadItem`), so the inventory events and the `Vehicle.Cargo` push fire for real, and answers `ok:false` when the addon refuses. It lifts ACE's stability gate (third argument `true`): `ace_cargo_fnc_canLoadItemIn` refuses anything above 3 m ASL or over 1 m/s, and the test scene is a runway strip (17.8 m ASL on Altis), so the gated path would load nothing while still reporting success. |
| `debug/fnc_debugHoverLock.sqf` | `__A3_DEBUG__` only; test-scene hover lock: a per-frame handler pins the player's vehicle at a fixed ATL position (default: where it is) with zero velocity and level attitude, so the air test legs never race the free fall of an engine-off teleport. One lock at a time (a re-lock replaces it). The handler ends itself when the vehicle is gone (deleted/destroyed) or the player left it (dismount, respawn), and an explicit unlock stops it - no handle outlives its scene. Locking is driver-gated like `Debug.ApplyFlight`; unlocking never is (the legs unlock after dismounts). |
| `debug/fnc_debugSlingScene.sqf` | `__A3_DEBUG__` only; test-scene builder for the sling scope: spawns a sling cargo (default `B_Quadbike_01_F` — the standard crate `B_Slingload_01_Cargo_F` fails the Exile's `canSlingLoad` in the test mission) at a relative offset from the heli (default `[0, -3, -15]` — 3 m behind, 15 m below, WITHIN the pilot-hook reach for a heli in the air, in the same world frame the scope and scan work in); the scene cargo is tracked as a list — repeated non-keep calls delete all previous scene cargo first, a `keep` call appends the probe object alongside (the suite's beyond-range crate + animal-exclusion snake), and `clear` deletes everything and spawns nothing; replies `{ ok, class, cargo }` with the cargo's netId (or `{ ok, cleared }` for a clear). Driver-gated like `Debug.ApplyFlight`. |

## Requests and pushes

Web → game (all through `window.TacPhone.networking.Request`, `a:
"ACE_TacPhone_Vehicle"`):

| `c` | Fields | Reply |
| --- | --- | --- |
| `GetVehicle` | — | `{ inVehicle, isDriver, capabilities, crew, anim?, state? }` |
| `Do` | `action`, `state: bool`, `cargo?: string` | `{ ok, action, state, error?, cargo? }` (`cargo` set for `Hook` and `Airdrop` successes) |
| `Debug.VehicleInfo` | — | `{ ok, inVehicle, isDriver, class }` (debug builds) |
| `Debug.PrepareVehicle` | `seat?: driver/gunner/onfoot`, `class?` | `{ ok, class, vehicle, seat, copilot }` (debug builds) |
| `Debug.ApplyFlight` | `pos?: vec3`, `posASL?: vec3`, `dir?: vec3` + `up?: vec3`, `velocityModelSpace?: vec3`, `velocity?: vec3` — each applied when present | `{ ok, applied: string[] }` (debug builds; driver gate) |
| `Debug.AddCargo` | `class?` (default `B_supplyCrate_F`) | `{ ok, class }` or `{ ok: false, error }` (debug builds; driver gate) |
| `Debug.HoverLock` | `on?: bool` (default `true`), `posATL?: vec3` (default the vehicle's current position) | `{ ok, locked, posATL? }` for a lock or unlock (an unlock without a lock is a plain success), or `{ ok: false, error }` (debug builds; locking is driver-gated, unlocking never is) |
| `Debug.SlingScene` | `class?` (default `B_Quadbike_01_F`), `offset?: vec3` (default `[0, -3, -15]`), `keep?: bool` (append without clearing the scene cargo), `clear?: bool` (delete all scene cargo, spawn nothing) | `{ ok, class, cargo }` (`cargo` is the spawned cargo's netId), `{ ok, cleared }` for a clear, or `{ ok: false, error }` (debug builds; driver gate) |

`action` is one of `Engine`, `Gear`, `Light`, `CollisionLight`, `AutoHover`,
`Hook`, `Airdrop`, `ActiveSensors`, `WheelsBrake`. `Airdrop` (the cargo
capability) carries the item id in `cargo`, always with `state: true`; the
game re-validates every gate and returns `{ ok: false, error }` with
`unknown item`, `airdrop not supported`, `airdrop in progress`,
`unlevel flight` or `not high enough`.

Game → web (only holders of the matching interest receive a stream; pushes
target `FUNC(getInterestClients)` and skip assembly when the list is empty):

| `c` | Payload | Rate/trigger |
| --- | --- | --- |
| `Vehicle.Anim` | anim payload (rpm, speed, altitudes, gear, fuel, engine, damage, `wheelsBrake`, `slingLoaded`, `dir`, `velocityMS`, `velocity`, `vectorDir`, `vectorUp`, `onGround`, airdrop readiness pair for cargo aircraft) — no crew, see `Vehicle.Crew` | 5 Hz while `anim` is held |
| `Vehicle.State` | state payload (rpm, altitudes, aoa, speed, vertSpeed, `velocityMS`, `velocity`, `vectorDir`, `vectorUp`, `dir`, `posATL`, `onGround`, `t`) | 20 Hz while `state` is held |
| `Vehicle.Changed` | `{ inVehicle, isDriver, capabilities, crew? }` (`crew: []` only on foot; in-vehicle crew comes from the `Vehicle.Crew` push of the same event) | player `GetInMan`/`GetOutMan`: `moveIn`/`moveOut` and the `GetInXXXX`/`GetOut` actions |
| `Vehicle.Crew` | `{ crew }` | player `GetInMan`/`GetOutMan` while `anim` is held, plus a 0.5 Hz signature-gated poll covering every occupant — the anim payload no longer carries crew, so driver and passengers both run on it |
| `Vehicle.Cargo` | `{ items: [{ id, name, size, duration }], spaceFree, capacity }` | event-driven while `cargo` is held: an initial snapshot on the interest's first activation and on every later client join, plus the four ACE cargo inventory events, driver-gated |
| `Vehicle.Sling` | `{ hookReachM, heading, targets: [{ netId, name, relX, relY, width, length, heading, clearance, attached, canLoad }], t }` (`hookReachM` is `SLING_ATTACH_2D`, the pilot hook's horizontal reach — the web's grab circle is drawn from it so a game-side change never shows a wrong circle; positions and clearance in the world frame, X = east / Y = north; `relX`/`relY` relative to the heli centre; `width`/`length` are body-frame footprint extents and `heading` the target's own `getDir`; nearest first, capped at 10) | 5 Hz while `sling` is held (driver-gated), plus a one-off push on the interest's first activation |
| `Vehicle.Airdrop` | `{ state: inProgress/dropped/cancelled, item, duration? (s), error? }` | not interest-gated (like `Vehicle.Changed`): the game always tells the phones what it did with a drop; `error` on `cancelled` is a machine string (`unlevel flight`, `not high enough`, `aborted`, `vehicle changed`, `respawned`) |

Interests: `ACE_TacPhone_Vehicle.anim` (held by the control panel, 0.2 s PFH),
`ACE_TacPhone_Vehicle.state` (held by the HUD panel in full mode, 0.05 s PFH),
`ACE_TacPhone_Vehicle.cargo` (held by the control panel while the Cargo
section is expanded **and the player is the driver** — the inventory push is
driver-gated in the game, so a passenger holds nothing; a collapsed panel
holds nothing either) and `ACE_TacPhone_Vehicle.sling` (held by the control
panel while the Sling scope section is on screen — the driver of a
`canSlingLoad` vehicle with sling hooking mode enabled via the Hook tile:
a pending or confirmed attach — 0.2 s PFH plus a one-off push on
activation). Interest handlers are idempotent: duplicate activation
must not start a second PFH or re-install the event handlers, deactivation
must not remove one that is not running.

## Driver gate and rate limiting

- Every `Do` is rejected with `{ok:false, error:"not driver"}` unless the
  player is the driver of the vehicle; the SQF handler re-reads capability and
  current state before every command — the web only hides buttons.
- `GetVehicle` includes the vehicle netId and `Do` requires it, so a command
  queued before a vehicle change cannot hit the new vehicle.
- Each action is limited to 5 commands/s and a repeat of the current state
  within 200 ms is ignored.
- `Hook` picks from the shared 50 m 3D scan (`fnc_scanSlingTargets`): the
  nearest alive, non-animal object that
  `_heli canSlingLoad _obj` accepts,
  that is not carried by another heli, and that the pilot hook can reach
  around the heli belly (its bounding-box bottom, the same reference the scope's clearance uses) —
  within `SLING_ATTACH_2D` (5 m) horizontally and the cargo top at most
  `SLING_ATTACH_HEIGHT` (10 m) below the belly, or up to
  `SLING_ATTACH_ABOVE` (5 m) above it (a vehicle parked under a grounded
  helicopter still counts — the engine's verdict accepts it, e.g. a car
  roof ~2 m above the skids). The limits mirror the game's native hook,
  which refuses and aborts cargo beyond them (the app's instant
  `setSlingLoad` enforces nothing itself). The same scan feeds the
  `Vehicle.Sling` scope, so scope and hook agree on the pick; it never hooks
  the player's own vehicle. A failed `setSlingLoad` rolls the rope-attach
  flags of BOTH ends (cargo and heli) back and reports `sling load failed`;
  the attach record is keyed per heli, so a second heli attaching never
  loses the first's restore state. A release detaches and restores both
  previous rope-attach states.
- All commands run on the player's client; no `remoteExec`.
