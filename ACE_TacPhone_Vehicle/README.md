# ACE TacPhone Vehicle

Vehicle controls and an **Air HUD** for the local player's driver/pilot. Two
panels in one app addon:

- **Vehicle** (`ACE_TacPhone_Vehicle`) — the cockpit on your phone: vehicle
  identity, the switches you can reach in the cockpit (engine, gear, lights,
  collision light, auto-hover, sling-load hook, active sensors, wheel brakes),
  instrument readings, the crew list, and — on vehicles with an ACE cargo
  inventory — a collapsible **Cargo** section with a per-item **Airdrop**
  button (aircraft only) and drop progress.
- **Air HUD** (`ACE_TacPhone_Vehicle_Hud`) — a full-screen virtual horizon:
  pitch ladder, roll scale, heading tape, flight-path marker, slip ball,
  altitude/speed/climb boxes, AOA/G/Mach, and status badges.

Only the driver of the vehicle you are sitting in can operate the controls;
the SQF handler re-validates driver, capability, and vehicle netId for every
command, so the web is never trusted.

## File map

| Item | Path |
| --- | --- |
| Web entry point | `websource/ACE_TacPhone_Vehicle/src/main.tsx` (exports `apiVersion`, `init()`, `GetTacPhoneApps()`, `OnMessageFromGame`) |
| Control panel | `websource/ACE_TacPhone_Vehicle/src/VehiclePanel.tsx` |
| HUD panel | `websource/ACE_TacPhone_Vehicle/src/HudPanel.tsx` |
| Canvas host (DPR, rAF, resize, pause) | `websource/ACE_TacPhone_Vehicle/src/HudCanvas.tsx` |
| Panel styles (both panels) | `websource/ACE_TacPhone_Vehicle/src/VehiclePanel.module.scss` |
| Page-wide runtime state (no React); coalesced 16 ms timeout notify (never rAF) | `websource/ACE_TacPhone_Vehicle/src/VehicleModule.ts` |
| Pure airdrop state machine (all clocks injected) | `websource/ACE_TacPhone_Vehicle/src/airdropState.ts` |
| 5 Hz payload → display values | `websource/ACE_TacPhone_Vehicle/src/animModel.ts` |
| Pitch/roll/heading/alpha/beta/FPM/Mach maths | `websource/ACE_TacPhone_Vehicle/src/attitudeMath.ts` |
| 20 Hz ring buffer + interpolation | `websource/ACE_TacPhone_Vehicle/src/streamBuffer.ts` |
| Client-side command gating | `websource/ACE_TacPhone_Vehicle/src/controlGating.ts` |
| HUD frame builder (pure) | `websource/ACE_TacPhone_Vehicle/src/hudViewModel.ts` |
| Canvas HUD renderer | `websource/ACE_TacPhone_Vehicle/src/hudRenderer.ts` |
| HUD palettes and size scaling | `websource/ACE_TacPhone_Vehicle/src/hudTheme.ts` |
| Inter-app service types | `websource/ACE_TacPhone_Vehicle/src/api.ts` |
| Localized text helper | `websource/ACE_TacPhone_Vehicle/src/i18n.ts` |
| Game addon | `addons/tacphone/apps/vehicle/` |
| Build output (git-ignored) | `addons/tacphone/apps/vehicle/data/ace_tacphone_vehicle.js` |
| Package config | `websource/ACE_TacPhone_Vehicle/package.json` |
| Tests (game + host required) | `websource/ACE_TacPhone_Vehicle/test/` |

## The web ↔ game protocol

Everything goes through `window.TacPhone.networking` with `a: 'ACE_TacPhone_Vehicle'`.

### Requests

| `c` | Fields | Reply |
| --- | --- | --- |
| `GetVehicle` | — | `{ inVehicle, isDriver, vehicle, capabilities, crew, anim?, state? }` |
| `Do` | `action`, `state: bool`, `vehicle` (netId), `cargo?` (the airdrop item id) | `{ ok, action, state, error?, cargo? }` |
| `Debug.VehicleInfo` | — | `{ ok, inVehicle, isDriver, class }` (debug builds) |
| `Debug.PrepareVehicle` | `seat?`, `class?` | `{ ok, class, vehicle, seat, copilot }` (debug builds) |
| `Debug.ApplyFlight` | `pos?`, `dir?`+`up?`, `velocityModelSpace?`, `velocity?` | `{ ok, applied: string[] }` (debug builds) |
| `Debug.AddCargo` | `class?` | `{ ok, class }` (debug builds) |
| `Debug.HoverLock` | `on?` (default `true`), `posATL?` | `{ ok, locked, posATL? }` (debug builds; pins the player's vehicle in place for the test legs, locking is driver-gated, unlocking never is) |

`Do` actions: `Engine`, `Gear`, `Light`, `CollisionLight`, `AutoHover`,
`Hook`, `Airdrop`, `ActiveSensors`, `WheelsBrake`. `Airdrop` always sends
`state: true` plus the item id in `cargo`; the game re-validates every gate
and answers `{ ok: false, error }` with `unknown item`, `airdrop not
supported`, `airdrop in progress`, `unlevel flight` or `not high enough`.

### Pushes

| `c` | Payload | Rate / trigger |
| --- | --- | --- |
| `Vehicle.Anim` | instruments + switch states (5 Hz fields) + the airdrop readiness pair (`canAirdrop`, `airdropReason?`) for cargo aircraft | 5 Hz while the `anim` interest is held |
| `Vehicle.State` | attitude + velocity + `t` (mission time) | 20 Hz while the `state` interest is held (full mode only) |
| `Vehicle.Changed` | `{ inVehicle, isDriver, vehicle, capabilities, crew? }` (`crew: []` only on foot) | player `GetInMan`/`GetOutMan`: `moveIn`/`moveOut` and the `GetInXXXX`/`GetOut` actions |
| `Vehicle.Crew` | `{ crew }` | `GetInMan` / `GetOutMan` while the `anim` interest is held, plus a 0.5 Hz signature-gated poll for every occupant (the 5 Hz anim payload no longer carries crew) |
| `Vehicle.Cargo` | `{ items: [{ id, name, size, duration }], spaceFree, capacity }` | interest-gated, event-driven: one on `cargo` interest activation, then on ACE cargo inventory changes (driver-gated) |
| `Vehicle.Airdrop` | `{ state: 'inProgress' \| 'dropped' \| 'cancelled', item, duration?, error? }` | not interest-gated (like `Vehicle.Changed`): one per airdrop state change; `duration` in seconds on `inProgress`, a machine `error` on `cancelled` |

The module applies `GetVehicle` replies by arrival, but drops a still
in-flight reply once a `Vehicle.Changed` push (or a newer `GetVehicle`
request) arrives: the push is always newer than the state the game read
while the request was queued, so a stale on-foot reply cannot clobber a
fresh in-vehicle state.

### Interests

| Interest | Held by | Effect |
| --- | --- | --- |
| `ACE_TacPhone_Vehicle.anim` | the Vehicle panel (and the HUD panel) | starts the 5 Hz `Vehicle.Anim` stream |
| `ACE_TacPhone_Vehicle.state` | the HUD panel, full mode only | starts the 20 Hz `Vehicle.State` stream |
| `ACE_TacPhone_Vehicle.cargo` | the Vehicle panel, while the Cargo section is expanded **and** the player is the driver (the inventory push is driver-gated in the game) | one `Vehicle.Cargo` snapshot on activation, then one per inventory change |

Interests are reference counted in `VehicleModule`, so both panels can be open
at once and StrictMode double mounts stay balanced. The HUD panel always holds
`state`; the module applies the **eco** option itself (it acquires/releases the
interest when `updateRate` changes), so switching rates at runtime needs no
remount.

### Controls table

| Action | Capability required | What it does (SQF) |
| --- | --- | --- |
| `Engine` | — (always, for the driver) | `engineOn state` (the command, not the `engineOn` action) |
| `Gear` | `canGear` | `action ["LandGearUp"]` when `state=true` (retract), only when fully down; `action ["LandGear"]` when `state=false` (lower), only when fully up |
| `Light` | `canLight` | `setPilotLight state` |
| `CollisionLight` | `canCollisionLight` | `setCollisionLight state` |
| `AutoHover` | `canAutoHover` | `action ["autoHover"/"autoHoverCancel"]` |
| `Hook` | `canSlingLoad` | nearest compatible cargo within 40 m via `canSlingLoad`, then `setSlingLoad`; release with `objNull`. The reply carries the cargo netId |
| `Airdrop` | `hasCargo` (aircraft only in the UI) | `fnc_doAirdrop` with the `cargo` item id: re-checks the item, the aircraft kind, the single-drop guard and the drop gates (tilt ≤ 30°, ≥ 25 m; no speed/reverse gate — a backwards-flying or falling helicopter can still drop), then starts the cargo progress bar; the drop runs through cargo's own `ace_cargo_paradropItem` event. The reply carries the dropped item id |
| `ActiveSensors` | `canActiveSensors` | `action ["ActiveSensorsOn"/"ActiveSensorsOff"]` |
| `WheelsBrake` | `canWheelsBrake` (wheeled only) | `action ["WheelsBrakeOn"/"WheelsBrakeOff"]`; the engine has no brake-state getter, so the game tracks the commanded state and reports it as `wheelsBrake` in the anim payload — the tile drives from it and can release |

Absent capability → the switch tile is **hidden** (not greyed). The client
gates each command (capability, vehicle netId, 200 ms repeat suppression,
5/s rate limit); the SQF handler re-validates everything.

### Cargo and airdrop

The Cargo section (driver + `hasCargo` only, collapsed panels cost nothing)
lists the ACE inventory from the event-driven `Vehicle.Cargo` push with free
and total space; each row shows the item's drop duration in seconds and, on
aircraft, an Airdrop button. The button is disabled while the 5 Hz anim
reports the drop blocked (`unlevel`/`low`) — a localized hint line
explains why — and one drop runs at a time: while the row shows **Dropping**
(countdown in the size slot, a fill bar over the drop duration) every other
drop is blocked web-side and rejected game-side with `airdrop in progress`.
An in-progress drop the game never confirms is force-cancelled after
`duration + 5 s` with a **not confirmed** toast; a cargo push missing the
in-progress item clears the state (the drop happened, its push was lost). The
machine itself is `src/airdropState.ts` — pure, every clock injected, shared
by the module, the panel and the unit tier.

### Switch states: never optimistic

A `Do` that went out puts its tile in a **pending** state (dashed, dimmed).
The tile's active color only changes when the next 5 Hz `Vehicle.Anim` sample
confirms it — over the relay the confirmation is the truth, and a failed
command (for example `not driver`) surfaces as a localized error toast.

Every switch lights up in its "on" state except the Gear tile, which lights
up while the gear is **deployed** (phase < 0.5), like the in-game gear
button. The confirmed state itself stays in the protocol's `up = true`
sense (`controlStates.Gear` = `anim.gear >= 0.5`); the display flips in
`VehiclePanel.tsx` only, so the command sent on a press (`!controlStates`)
and the pending confirmation are untouched.

## HUD legend

The HUD draws, top to bottom:

- **Attitude field** — sky/ground split by pitch, rotated by roll; pitch
  ladder at 5° ticks and 10° labels (toggleable).
- **Roll scale** — arc with 10/20/30/45/60° ticks that turns with the
  horizon; the zero triangle above it stays fixed and is the bank readout.
- **Heading tape** — ±13° tape with 2° ticks and 10° labels, plus an `HDG nnn`
  box.
- **Flight path** — center waterline symbol; the FPM sits at `(beta, alpha)`
  scaled by the 36° pitch / 45° side-slip field of view and is hidden below 2 m/s.
  The speed (m/s) is drawn next to it.
- **Slip ball** — offset from `beta` (sideslip).
- **Boxes** — baro/radar altitude (animation phases), speed (m/s + km/h from
  the velocity vector), vertical speed, and an AOA/G/Mach row.
- **Flags** — one badge with precedence `NO DATA` > `STALE` > `HOVER` > `GND`,
  plus rotor / tail-rotor damage badges in red.

All badge text is localized; the instrument labels and units (`m/s`, `km/h`,
`°`, `HDG`) are literals by design.

### Interpolation and staleness

- The 20 Hz stream is buffered (last 8 samples) and the HUD renders at display
  refresh, interpolating between the two surrounding samples (angles take the
  shortest path). The playhead trails the mission clock by 100 ms (the relay
  budget); the playhead is clamped to 100 ms past the newest sample (the
  newest sample is returned unchanged, no extrapolation).
- The host exposes no mission clock, so the playhead is derived from the
  stream itself: the newest sample's `t` advanced by its arrival age, minus
  the 100 ms playback lag (see `HudCanvas.tsx`).
- Sample age > 500 ms → `STALE`; > 2 s → `NO DATA` and the last attitude is
  frozen with a badge instead of showing a false horizon. The same flags drive
  the DOM banner above the canvas.

### Options

Registered in the host Options panel (app name `ACE_TacPhone_Vehicle`):

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `hudTheme` | select `night` / `day` / `highContrast` | `night` | HUD palette |
| `hudSize` | select `compact` / `normal` / `large` | `normal` | line/font scale (0.75 / 1 / 1.25) |
| `updateRate` | select `full` / `eco` | `full` | `full` holds the 20 Hz state stream; `eco` drops it and runs the HUD from the 5 Hz anim stream with interpolation off |
| `attitudeStyle` | select `classic` / `rotorcraft` / `digitblock` | `classic` | attitude language (design survey 2026-12-18): `classic` = filled sky/ground + roll scale; `rotorcraft` = see-through horizon line + 5 deg cyan/brown ladder + boresight reticle; `digitblock` = line + ladder with a translucent sky/ground wash and big speed/altitude digit blocks instead of the box column |
| `rollVector` | boolean | `false` | line-and-dot roll vector swinging with the bank; grafts onto any style |
| `skyFade` | boolean | `true` | whole-screen gradient fading towards the horizon; any style |
| `showPitchLadder` | boolean | `true` | draw the pitch ladder |
| `reducedMotion` | boolean | `false` | skip interpolation (newest sample as-is) and snap the FPM to whole degrees |
| `showRawValues` | boolean | `false` | show raw 0..1 phases (3 decimals) instead of rounded percentages |

Option changes apply to the running canvas without a remount.

**Eco mode caveat:** at 5 Hz the horizon updates in visibly choppy steps.
Keep it an explicit choice for weak devices or a loaded relay, not a default.

## The vehicle service (inter-app)

The control panel registers the `vehicle` service (version 2 — v2 added
`getCargo` and `airdropCargo`) for as long as it is mounted:

```ts
interface VehicleApi {
    getSnapshot(): VehicleSnapshot;
    getCapabilities(): VehicleCapabilities | undefined;
    getCargo(): CargoPayload | undefined;
    setControl(action: VehicleControlAction, state: boolean): Promise<ControlResult>;
    airdropCargo(itemId: string): Promise<AirdropResult>;
    openHud(): void;
    onDidChange(listener: () => void): () => void;
}
```

Other apps route to it with
`window.TacPhone.interApp.resolveAsync({ service: 'vehicle', panelId: 'ACE_TacPhone_Vehicle', openIfMissing: true })`.
Commands run through the same gating as the panel's own buttons, and the SQF
handler remains the final authority.

## Styling

`VehiclePanel.module.scss` is token-only and never references the removed
landing-page vars (`--bg`, `--text`, `--accent`). The control panel uses the kit
geometry (sand icon plate, square switch tiles, state words, flat amber fuel
bar, dotted instrument/crew rules). On a narrow panel (the small HUD phone
frame, observed width below 480 px) the panel switches to a compact layout:
the identity header disappears and the controls collapse to a row of small
icon tiles (Open HUD included), so the sling scope keeps its space. The HUD
keeps its three functional modes:
`hudTheme.ts` takes neutral chrome from
`window.TacPhone.theme.paletteOf('night'|'day')`, caches each mode once and
never allocates per frame; sky/ground art and `highContrast` stay app-owned. See
[`../AGENTS/style.md`](../AGENTS/style.md) and
[`../AGENTS/vehicle.md`](../AGENTS/vehicle.md) ("Styling").

## Development

```powershell
cd websource
npm install
npm run dev -w ace-tacphone-vehicle
```

The dev script forwards to `ACE_TacPhone_Main`, so the app runs inside the
host page (it needs `window.TacPhone`). Open the printed URL (normally
`http://localhost:5173`) and select **Vehicle** or **Air HUD** in the app
chooser. The game side must be built into the PBO (`hemtt build` from the ACE3
repo root) for the app to be reachable.

## Build

```powershell
npm run build:debug -w ace-tacphone-vehicle   # development: unminified + source maps
npm run build -w ace-tacphone-vehicle         # release, only when explicitly requested
```

Output: one self-contained ESM (`dist/ace_tacphone_vehicle.js`) plus the
generated service declarations (`dist/ace_tacphone_vehicle.d.ts`, from
`src/api.ts`). The root `build:apps` / `copy:data` scripts copy the bundle
into `addons/tacphone/apps/vehicle/data/`.

## Tests

Run from `websource` (live suites need the game and the web host running,
`npm run test:host`):

| Command | What it does |
| --- | --- |
| `npm run test:vehicle` | Live protocol suite: `GetVehicle` on foot/in vehicle, `Do` driver gating and engine confirmation, the gear toggle round trip (`hasGear` presence + retract/lower confirmed by the 5 Hz phase), interest acquisition rate, `Debug.VehicleInfo`, the cargo inventory push (`Debug.AddCargo` fills the next `Vehicle.Cargo`), and the airdrop gate (ground rejection, the `inProgress`/concurrent-drop/`dropped` sequence after a hover-locked debug teleport, and the dismount cancel leg: `cancelled` with `vehicle changed`, never `dropped`) |
| `npm run test:vehicle-ui` | Browser suite: HUD canvas presence and resize behavior, stale/no-data banner, capability-absent tiles not rendered, the Cargo section rendering from the pushed inventory (plus the held cargo interest through the debug view) and the Airdrop button's readiness states (disabled + hint on the ground, enabled at altitude) |
| `npm run test:vehicle-interactive` | Opt-in interactive suite (needs a human in a helicopter as pilot; requires the environment variable **and** `--opt-in`, prints the steps, checks DOM-visible values only, never pixels) |

Unit tests for the pure modules (attitude maths, geometry, stream buffer,
control gating, HUD view model, airdrop state machine, anim payload mapping)
live in
`test/unit/*.unit.mjs` and run headless with `npm run test:unit` from
`websource`.
