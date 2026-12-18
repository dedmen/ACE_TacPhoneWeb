# Vehicle app (`ACE_TacPhone_Vehicle`)

Read this only for the Vehicle app's web side (panels, module, canvas Air
HUD). The game-side SQF handlers and the full request/push protocol tables
are in [`vehicle-sqf.md`](vehicle-sqf.md); the shared app
contract/packaging in [`apps.md`](apps.md); the protocol/interest mechanics
in [`sqf.md`](sqf.md). UI text uses
`window.TacPhone.localization.t()` with the `Vehicle` container of the add-on
stringtable; see [`localization.md`](localization.md). The full reference is
[`ACE_TacPhone_Vehicle/README.md`](../ACE_TacPhone_Vehicle/README.md).

Two panels (`ACE_TacPhone_Vehicle` controls + instruments,
`ACE_TacPhone_Vehicle_Hud` virtual horizon), one page-local service
(`vehicle`, v2). Only the local player's driver/pilot can use it: the SQF
handler rejects every action unless
`driver (vehicle player) isEqualTo player` (the web is not trusted), and on
foot / not the driver the panel shows a localized empty state. The Map app's
vehicle performance/speed model is separate from this app; the two do not
share state.

## File map

Web (`ACE_TacPhone_Vehicle/`):

| Area | Files |
| --- | --- |
| Entry, `init()`, `GetTacPhoneApps()` (both panels), `OnMessageFromGame` | `src/main.tsx` |
| Inter-app contract (source of `dist/ace_tacphone_vehicle.d.ts`), `VEHICLE_SERVICE = "vehicle"` v2 | `src/api.ts` |
| Payload, capability, crew, cargo and control types | `src/types.ts` |
| Pure airdrop state machine (start/finish/cancel, backup deadline, self-heal, countdown maths; all clocks injected — shared by module, panel and unit tier) | `src/airdropState.ts` |
| Single owner of interests, snapshot, pushes, staleness, control requests (no React) | `src/VehicleModule.ts` |
| Pure mapping of the 5 Hz payload to display values and capability flags | `src/animModel.ts` |
| Pitch/roll/heading/alpha/beta/FPM/Mach maths (browser-free) | `src/attitudeMath.ts` |
| Pure sling scope model: heading rotation, view scaling, range rings, clearance tiers, primary target (browser-free) | `src/slingModel.ts` |
| Ring buffer + interpolation between 20 Hz samples, stale/held rules | `src/streamBuffer.ts` |
| Pure action/capability/state gating and rate limiting | `src/controlGating.ts` |
| Browser-free VS/G load-factor derivation over the state history | `src/derivatives.ts` |
| App-owned control-tile icon paths (rendered via the host `Icon` `path` prop) | `src/vehicleIcons.ts` |
| Control panel: identity, capability-gated switch grid, instruments, crew (the section title carries the "filled / total" seat count from `capabilities.seats`, shown only when that field is a number), HUD link | `src/VehiclePanel.tsx` |
| HUD panel: interests, fullscreen, stale banner (closing is the host tab chrome's job; the panel renders no close button) | `src/HudPanel.tsx` |
| Canvas host: DPR sizing, rAF loop, resize observer, visibility pause | `src/HudCanvas.tsx` |
| Pure `HudFrame` builder from interpolated state + options | `src/hudViewModel.ts` |
| Canvas drawing: horizon, ladders, tapes, boxes, FPM | `src/hudRenderer.ts` |
| Sling scope canvas: host mirroring `HudCanvas` (DPR sizing, rAF, resize, visibility pause) plus the top-down draw (rings, cargo boxes, heli glyph, stale overlay) | `src/SlingScope.tsx` |
| Night/day/high-contrast palettes, reduced-motion rules | `src/hudTheme.ts` |
| Live-suite probe `window.__TACPHONE_VEHICLE_TEST__` (records the newest HUD frame + state sample) | `src/testHook.ts` |
| `t()` wrapper | `src/i18n.ts` |
| Styles for both panels | `src/VehiclePanel.module.scss` |

## Protocol at a glance

Web → game: `GetVehicle`, `Do` (`Engine`, `Gear`, `Light`, `CollisionLight`,
`AutoHover`, `Hook`, `Airdrop`, `ActiveSensors`, `WheelsBrake`), plus the
debug-only `Debug.VehicleInfo`, `Debug.PrepareVehicle`, `Debug.ApplyFlight`,
`Debug.AddCargo` and `Debug.SlingScene`. Game → web: `Vehicle.Anim`
(5 Hz, `anim` interest), `Vehicle.State` (20 Hz, `state` interest),
`Vehicle.Changed`, `Vehicle.Crew`, `Vehicle.Cargo` (event-driven, `cargo`
interest), `Vehicle.Sling` (5 Hz, `sling` interest) and the interest-un-gated
`Vehicle.Airdrop`. Full field tables, rates, triggers and the driver gate:
[`vehicle-sqf.md`](vehicle-sqf.md#requests-and-pushes).

The web module drops an in-flight `GetVehicle` reply once a
`Vehicle.Changed` push (or a newer `GetVehicle` request) arrives — the push
is always newer than the state the game read while the request was queued,
so a stale on-foot reply cannot clobber a fresh in-vehicle state.

## Update delivery

The module coalesces all snapshot changes into one notification per flush:
`scheduleNotify()` uses a 16 ms `setTimeout`, never
`requestAnimationFrame` — rAF is not guaranteed to run in every host
(backgrounded browser tabs pause it), and a paused rAF would strand a
pushed `Vehicle.Changed` on the old seat state while the panel's initial
render (which reads the module's cached snapshot) looks correct. 16 ms
coalesces pushes within one frame, the same rhythm rAF provided.
Notifications run on two channels: `subscribe()` (the inter-app
`onDidChange`) is woken by every change including the 20 Hz
`Vehicle.State` stream, while the control panel uses `subscribePanel()`,
which skips pure state pushes — it displays no 20 Hz field, and the 5 Hz
`Vehicle.Anim` stream it does display still wakes it. The HUD needs no
notification at all; it draws on its own rAF loop.

Both panels pass their notify tick into every module read
(`getSnapshot(tick)`, `isStale(tick)`, `isNoData(tick)`,
`getPendingControls(tick)`): the React Compiler (enabled in every app's Vite
config via `reactCompilerPreset`) memoizes render expressions on the values
it reads, and an argument-less call to a stable module method is cached
forever — the panel then renders its first output (e.g. the on-foot view)
and never updates again, even though the reducer state commits every
notification. The snapshot is immutable for the same reason: every
`Vehicle.Anim`/`State`/`Crew` mutation creates a new object, so the
compiler's identity-based cache invalidates on each push (in-place mutation
of a stable snapshot reference keeps the `buildPanelModel` cache stale).

## Cargo and airdrop

The Cargo section (driver + `hasCargo` only) lists the ACE inventory from the
event-driven `Vehicle.Cargo` push and shows free/total space; each row carries
the item's drop duration in seconds and, on aircraft, an **Airdrop** button.

- **Readiness** comes from the 5 Hz anim pair `canAirdrop`/
  `airdropReason` (`unlevel`/`low` — the same expressions the game
  re-checks on `Do Airdrop`). A blocked button shows a localized hint line
  above the list; the section is read-only on ground vehicles (no button, no
  hint).
- **One drop at a time**: while a drop is in flight the module marks the state
  `inProgress` (idempotent: the in-progress push and the successful reply both
  start it, whichever arrives first), every other drop is blocked web-side,
  and the game rejects it with `airdrop in progress`.
- **Backup cancel**: an in-progress drop the game never confirms with
  `dropped`/`cancelled` is force-cancelled web-side after
  `duration + 5 s` with error `not confirmed` (a toast) so a lost push never
  leaves the buttons locked. `src/airdropState.ts` owns the machine: pure,
  all clocks injected, shared by the module (push application, backup timer),
  the panel (countdown, fill bar, lockout) and the unit tier.
- **Self-heal**: a `Vehicle.Cargo` push that no longer lists the in-progress
  item means the drop happened and its confirmation push was lost — the web
  clears the state. A real vehicle change (or dismount) resets cargo and
  airdrop state; a `GetVehicle` reply or `Vehicle.Changed` push for the same
  vehicle netId keeps both (a reply racing a fresh cargo push must not wipe it).
- **UI**: the in-flight row counts down the duration in the size slot, fills a
  bar over the drop duration (two-phase: `0%` on the first frame, then a
  CSS transition to `100%`), and a cancelled row keeps its state word briefly
  before unlocking. The section collapses (releasing the interest) and the
  panel keeps an immutable snapshot of the last push.

## Sling scope

The Sling scope section (driver + `canSlingLoad`) is a top-down cargo scope
fed by the 5 Hz `Vehicle.Sling` push, held through the `sling` interest
while the section is on screen. It is not always available: it is the
readout of sling hooking mode, a web-side switch behind the Hook tile
(`hookMode` panel state — the tile itself sends no `Do Hook`): enabling
the mode opens the scope with or without cargo in range, so the pilot can
fly towards the cargo and line it up; a dismount or a vehicle change
resets the mode. A full-width button under the readout is the actual
attach/release (`Do Hook` via `onToggle('Hook')`): "Attach cargo" is
enabled only while a pickable (`canLoad`) target is in the sample, so it
lights up as the cargo comes into range, and "Release cargo" appears once
the game confirms the attach — the label follows the anim sample's
`slingLoaded`, and the button is disabled while a Hook request is pending.
Turning the tile off with cargo attached sends the release, so mode-off is
the one-way door out.

- **Canvas**: `SlingScope.tsx` draws the world frame (X = east, Y = north)
  rotated by the heli heading so its forward points up; the view is
  true-scale for the selected range (20 m, 40 m or 50 m view radius — the
  20 m close-up spreads crowded targets so their labels stay legible),
  with rings every 5 m / 10 m. The centre carries the accent-toned hook
  reach circle at true scale (the sample's `hookReachM` — the game-side
  `SLING_ATTACH_2D`; `HOOK_REACH_M` when the sample omits it) — the cargo
  inside it is what the hook can grab, so it scales with the view like
  the rings — and the heli glyph in
  a neutral tone, so the fixed-size glyph never reads as the reach
  indicator. Each
  cargo footprint is drawn rotated to the target's own heading (the box's
  length axis is its nose-to-tail direction), so the boxes match the real
  orientation of the objects below; the clearance label floors at 0 m
  (a cargo roof poking above the belly reads as level with the hook, not
  "below"). The
  range toggle is transient React state — it is not a persisted option and
  has no service API. The canvas follows the active page palette
  (`theme.palette()`), not the HUD's fixed modes.
- **Scope discipline**: the game caps the scan at 50 m 3D distance from the
  helicopter — the scope is an aiming aid for the hook, not a wide-area
  radar of what flies below — and excludes animals (`Land_Creatures`, such
  as snakes, which the engine counts as vehicles). Each target's `name` is
  the class's `displayName`, or a readable name derived from the config
  name when the class has none (`B_Quadbike_01_F` → `Quadbike 01`) — the
  scope never shows a netId or the raw class name.
- **Model**: `slingModel.ts` (unit tier) owns the rotation convention (the
  view heading AND the per-target footprint rotation — target heading minus
  view heading, normalized to (−180, 180] degrees), the px-per-metre
  mapping, the range rings, the clearance tiers
  (`ok` > 10 m, `warn` 3..10 m, `danger` < 3 m, `no` when
  `canLoad !== true`) and the hook pick (nearest `canLoad`, non-attached —
  in lockstep with the game's `fnc_doSlingLoad` scan, which shares
  `fnc_scanSlingTargets` with the payload, so the scope shows exactly what
  the Hook will pick). The game's `canLoad` already carries the pilot-hook
  reach gate (5 m 2D / the cargo top at most 10 m below the helicopter
  POSITION, with a `SLING_ATTACH_ABOVE` (5 m) tolerance above it, matching
  the engine's own verdict, e.g. a car parked under a grounded helicopter),
  so the web
  applies no range logic of its own: cargo beyond the hook's reach arrives
  with `canLoad: false` and is drawn de-emphasized, never as the hook pick.
- **Staleness**: the module's own 1 s clock (a silence in the 5 Hz stream)
  marks the scope stale; the canvas draws the frozen last sample dimmed with
  a warn-bordered "stale" box. The readout line shows the hook pick's name
  and clearance (localized, `%1` filled in the web side).

## Inter-app service

`vehicle` v2 (`src/api.ts`): `getSnapshot()`, `getCapabilities()`,
`getCargo()` (the latest `Vehicle.Cargo` payload), `setControl(action, state)`,
`airdropCargo(itemId)` (the `Do` `Airdrop` request, gated like the panel's
button), `openHud()`, `onDidChange(listener)`. Registered by a mounted panel,
released on unmount. v2 added `getCargo`/`airdropCargo` as a pure extension;
no in-repo consumer pinned v1.

## Options

Registered in `init()`: `hudTheme` (select `night`/`day`/`highContrast`,
default `night`), `hudSize` (select `compact`/`normal`/`large`, default
`normal`), `updateRate` (select `full`/`eco`, default `full`; eco drops the
20 Hz interest and runs the HUD from `anim` at 5 Hz), `attitudeStyle` (select
`classic`/`rotorcraft`/`digitblock`, default `classic`; the two line styles
draw the horizon + 5 deg ladder with a boresight reticle instead of the roll
scale over a see-through field (`digitblock` adds a translucent sky/ground
wash so the horizon reads by colour, `rotorcraft` stays fully see-through),
`digitblock` additionally swaps the box column for big speed/altitude digit
blocks), `rollVector` (boolean, default
`false`; the line-and-dot bank cue, any style), `skyFade` (boolean, default
`true`; whole-screen fade towards the horizon, any style), `showPitchLadder`
(boolean, default `true`), `reducedMotion` (boolean, default `false`; snaps to
the newest sample instead of interpolating), `showRawValues` (boolean, default
`false`).

The web renders at 60 fps interpolating between the 20 Hz samples
(`streamBuffer`, playhead at `t − 100 ms`, clamped to at most 100 ms past the
newest sample — nothing is extrapolated); sample age > 500 ms is `stale`,
> 2 s is `noData` (the renderer freezes the last attitude with a badge
instead of showing a false horizon).

Attitude: the visual vectors are the sole source (both payloads send
`vectorDir`/`vectorUp`; eco runs the same maths from the 5 Hz anim payload, so
the update-rate option can never move the horizon). Roll is positive for a
right bank; the canvas rotates the horizon by `−roll`. The interpolated sample
must carry every vector field (`vectorUp`, `velocity` included) from the
nearer sample, otherwise roll reads 0 and AOA null as soon as the buffer holds
two samples. AOA prefers the vehicle's `aoa` animation source (state payload
only; radians in the payload, degrees in the frame) and falls back to the
derived value: the world velocity's elevation minus the nose's elevation, null
below 3 m/s (in eco mode the derived value runs on the anim payload's
`vectorDir`/`velocity`). The baro/radar
altitude boxes show whole metres (the `altBaro`/`altRadar` animation source
phases are metres, not gauge fractions). Those sources are engine-provided at
runtime (no vehicle class defines them in config — verified live against
`posATL`), so both payload builders read them unconditionally
(TacControl-style); there is no capability flag and no computed fallback.
Vertical speed and the G load factor
are not in the payload on most vehicles: `derivatives.ts` derives VS from the
world-space `velocity[2]` history (never from `posATL` — terrain slope must not
read as climb) and G from the vehicle-frame vertical velocity, both null until
~0.25 s of history, and the renderer shows `--` until then.

## Tests

- **Unit tier** (game-free, `npm run test:unit -- --only attitude-math,hud-geometry,stream-buffer,control-gating,hud-view-model,derivatives,airdrop-state,sling-model,anim-model`):
  attitude maths (including vector pitch/roll/AOA), HUD geometry, stream
  buffering, control gating, HUD view model, VS/G derivatives, the airdrop
  state machine (start/terminal transitions, the `duration + 5 s` backup
  deadline, terminal stability, self-heal, countdown/percent maths), the
  sling scope model (the heading rotation convention with a worked example,
  the 20/40/50 m view scaling, the hook-reach circle, range rings,
  clearance tier boundaries, the hook-pick rule and footprint clamping) and
  the anim payload mapping (instrument visibility, switch-state mapping
  including the WheelsBrake regression, damage chips).
- **Live suite** (`npm run test:vehicle`, included in `test:all`):
  `GetVehicle` on foot and as driver, the `Vehicle.Changed` push the real
  action boarding must deliver (driver / non-driver passenger / dismount),
  non-driver `Do` rejection, engine toggle reflected in the next
  `Vehicle.Anim`, interest acquire/release producing/stopping the ~5 Hz
  stream, `Debug.VehicleInfo`, and the cargo pair: `vehicle-cargo-list`
  (the interest activation snapshot, then `Debug.AddCargo` loading a crate
  that the next `Vehicle.Cargo` push must carry with `id`/`name`/`size`) and
  `vehicle-airdrop-gate` (`Do Airdrop` rejected `not high enough` on the
  ground; after a `Debug.ApplyFlight` teleport pinned by the `Debug.HoverLock`
  hover lock it starts with the `inProgress` push, a concurrent drop is
  rejected `airdrop in progress`, the drop confirms `dropped` and leaves the
  cargo list, and a dismount mid-second-drop cancels it (`vehicle changed`,
  never `dropped`, the item stays in the list; parks the aircraft on the
  ground on exit). Both cargo scenarios release and then re-acquire the
  interest before their first snapshot wait (`reacquireCargoInterest`): the
  panel already holds it — the cargo section is expanded by default for the
  driver of a cargo vehicle — and `fnc_interestSet` makes a duplicate set a
  silent no-op that fires neither the transition nor the per-client event, so
  a plain acquire produces no push at all. The cargo push is also
  **driver-only** (`fnc_pushCargo` exits when the player is on foot or a
  passenger, like the anim payload), so a scenario that dismounts must seat
  the player again before re-acquiring: an activation while on foot pushes
  nothing and the wait can only time out (2026-12-17: that is what the
  airdrop's item-kept check hit after its `moveOut` cancel leg — it now
  re-seats through `remountDriver` and re-pins the airframe, because the
  hover lock ends with the dismount and a falling heli wrecks before it
  lands). `vehicle-sling-scope` (debug
  builds) holds the
  sling-capable Exile at 60 m with `Debug.ApplyFlight`, pinned for the whole
  scenario by the debug-only `Debug.HoverLock` (position, zero velocity,
  level attitude): no engine start, no free-fall race, and the
  `Debug.SlingScene` offsets stay exact, so no leg re-lifts. It spawns a
  QUAD 12 m behind / 20 m
  below with the debug-only
  `Debug.SlingScene` (a quad, not the standard crate, because the crate
  fails the Exile's `canSlingLoad` in the test mission), checks the `sling`
  interest streams `Vehicle.Sling` at ~5 Hz with the quad's finite
  `relX`/`relY`/`clearance`, positive `width`/`length` and the quad's
  `netId` listed, then pins the hook reach gate: the 12 m quad reports
  `canLoad: false` and `Do Hook` refuses it (`no cargo in range`); a
  re-spawn 3 m behind / 6 m below (within the 5 m 2D and 10 m
  height gates) flips `canLoad: true` and `Do Hook` attaches exactly it
  (stream confirms `attached`), and a release detaches it. The locked heli
  holds its exact position
  while the quad falls away, so the in-reach `canLoad` window is the fall
  from ~4 m clearance past the 10 m height gate (~1.1 s). The gate compares
  the cargo's **top** with the heli's **belly**, and a quad's origin sits at
  its wheels, so the offset has to leave room for both: the old `-12` put the
  quad's top exactly on the 10 m line and the window collapsed to
  milliseconds — the scope streamed one `canLoad: true` sample while `Do
  Hook`, a round trip later, always answered `no cargo in range`
  (2026-12-17). The scope watch and the `Do Hook` are started together
  instead of awaiting a hookable sample first, and the spawn+Hook pair is
  retried up to three times, so the round trip no longer eats the window
  (awaiting the sample first failed the scenario on a loaded machine). A final leg
  proves the scope discipline: a crate spawned 63 m 3D away
  (beyond the 50 m scan cap) and a snake ~15 m below (an engine "vehicle",
  `keep`-appended next to the crate) must both stay out of the streamed
  payload while the stream keeps running. Releases the hover lock, parks
  the aircraft on the ground and clears all scene cargo on exit. Stops
  after release (at most one
  in-flight push).
- **UI suite** (`npm run test:vehicle-ui`, included in `test:all`):
  control panel, HUD canvas, resize, stale banner, capability tiles, and the
  Light/Engine switch tiles flipping the in-game state (confirmed by the 5 Hz
  anim sample, which is SQF's read of the real vehicle).
  `vehicle-compact-layout` narrows the viewport to the small HUD phone frame
  width and checks the compact layout (the identity header is gone, the tiles
  are icon-only with the display name nowhere in the panel), then widens the
  viewport again and checks the header and the labelled tiles return.
  `vehicle-cargo-section`
  fills the Cargo section from the pushed inventory (row + `3s` drop duration +
  Airdrop button), verifies the held interest through the game's debug
  `Debug.GetInterests` view (DOM-only with a note on release builds), and
  toggles it through the section collapse; `vehicle-airdrop-readiness`
  checks the disabled button plus the too-low hint on the ground, then the
  enabled button after a debug teleport to altitude (also parks the aircraft
  on the ground on exit). The Air HUD reads its
  canvas through the `window.__TACPHONE_VEHICLE_TEST__` probe (the newest
  frame the draw loop built) and moves the scene with the debug-only
  `Debug.ApplyFlight` request: `vehicle-airplane-aoa` (an airplane teleported
  into the sky, levelled, then `setVelocityModelSpace`; the derived AOA must
  reach ~atan(15/50) deg), `vehicle-air-hud-attitude` (a helicopter
  teleported 10 km up — the baro box must follow — then pitch 30° and a right
  bank 45° via `setVectorDirAndUp`) and `vehicle-air-hud-fpm` (a levelled
  `B_Plane_Fighter_01_Stealth_F` — verified present in the test mission, with
  a class assert to catch a config fallback — `setPosASL` to 10000 m ASL with
  a forward+down
  `setVelocity`; the FPM — ring with the left, top and right dashes — must
  point at the impact point, below the waterline at the flight-path angle, on
  the centre line). The scenario gives the fixed-wing boarding a 4 s settle
  after `Debug.PrepareVehicle`, and after each `Debug.ApplyFlight` teleport it
  reads the altitude AND the nose levelness back from the SQF side a second
  later (retrying up to three times with extra settle): teleporting a fighter
  while the player is still mid-boarding snaps it back to the ground before a
  frame is drawn, so the seat must be stable first. Altitude is asserted on
  `posATL`, not the `AltBaro`
  gauge (the cockpit barometer needle lags far behind a teleport). All three
  air scenarios park their vehicle at ground level
  on exit (best effort) with the velocity zeroed in the same request — the
  scene still carries its fall or flight speed, and a 1 m park with that
  left over smashes the rotor or nose into the ground — so the next
  scenario's dismount never drops the player from the sky. The suite starts with a best-effort scene
  reset (`Debug.PrepareVehicle` with the `onfoot` seat leaves the player on
  the ground next to a fresh helicopter), and `vehicle-capability-absent`
  prepares its own driver scene, so every scenario starts from a
  deterministic state. Both skip cleanly on release builds.
- **`npm run test:vehicle-interactive`** is the opt-in in-game tier: it needs
  both an opt-in environment variable and `--opt-in`, plus a human in a
  helicopter (start the engine, hover, check horizon and heading). It prints
  what the human must do, checks only DOM-visible values, and is never part of
  `test:all` or any default listing.

The design and open questions live in the archived plan
[`plans/completed/PLAN_VEHICLE_AIRHUD.md`](../plans/completed/PLAN_VEHICLE_AIRHUD.md).

## Styling

- `VehiclePanel.module.scss` is token-only; it must not reference the deleted
  landing-page vars (`--bg`, `--text`, `--accent`) or declare its own palette.
- The control panel uses the kit geometry: sand icon plate, square switch
  tiles, `StatusBadge`-style state words (`ACTIVE`, `PENDING`,
  `UNAVAILABLE`), a flat amber fuel bar and dotted instrument/crew rules.
- **Compact layout** (small HUD phone frame): the panel observes its own
  width (`ResizeObserver` on the root) and below `COMPACT_WIDTH` (480 px —
  the 461 px HUD frame leaves less of panel width) it switches to the
  compact layout: the identity header (picture, display name, class, Open
  HUD button) is dropped, the "Controls" section title is dropped, and the
  switch grid becomes fixed 34 px columns of icon-only tiles (one icon per
  action, app-owned paths in `src/vehicleIcons.ts` rendered through the
  host `Icon` `path` prop — `engine`, `gear`, `light`, `beacon`, `hover`,
  `hook`, `sensor`, `brake` — the icon's `title` carries the localized label;
  the state word and hook note have no room and are not drawn, the active
  state stays on the tile). The Open HUD button re-appears
  in the tile row as an icon (`gps`), and the sling scope canvas caps at
  148 px instead of 240 px, so the scope keeps its space on the small
  frame. The full layout returns when the panel widens again.
- The HUD canvas keeps its three functional modes and draw loop.
  `hudTheme.ts` takes neutral chrome from
  `window.TacPhone.theme.paletteOf('night'|'day')`, caches each mode once and
  never allocates per frame. Sky/ground attitude art and the `highContrast`
  mode stay app-owned and allowlisted.
- The HUD is a `float` panel and must stay legible over the Map at 280 px and
  full width. Keep every test hook (`ACE_TacPhone_Vehicle_Hud`, the `vehicle`
  service, interests).
