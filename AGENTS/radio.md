# Radio app (`ACE_TacPhone_Radio`)

Read this only for the Radio app (TFAR SR/LR remote control). The shared app
contract/packaging is in [`apps.md`](apps.md); the request protocol and
interests in [`sqf.md`](sqf.md). UI text uses
`window.TacPhone.localization.t()` with the `Radio` container of the add-on
stringtable; see [`localization.md`](localization.md). The full reference is
[`ACE_TacPhone_Radio/README.md`](../ACE_TacPhone_Radio/README.md).

One panel (`ACE_TacPhone_Radio`), one interest
(`ACE_TacPhone_Radio.radios`), one page-local service (`radio`, v2). TFAR is
a hard dependency: the app's `CfgPatches` entry (`ace_tacphone_radio`)
requires `tfar_core` with `skipWhenMissingDependencies`, so without TFAR the
engine skips the whole app config and the panel does not exist. When the
code runs, TFAR is present, and there is no capability detection or
`noTfar` error path anywhere in the app.

## File map

Web (`ACE_TacPhone_Radio/`):

| Area | Files |
| --- | --- |
| Entry, `init()`, `GetTacPhoneApps()`, `OnMessageFromGame` | `src/main.tsx` |
| Inter-app contract (source of `dist/ace_tacphone_radio.d.ts`) | `src/api.ts` |
| Protocol payload types, `RADIO_INTEREST`, command names | `src/RadioTypes.ts` |
| Frequency parse/validate/format (one decimal, per-kind bands), channel clamp, `nearestChannel`, `initialTuneChannel` | `src/Frequency.ts` |
| Radio id encode/decode, `isLrId` (unit-tested module, test-only) | `test/unit/RadioId.ts` |
| Snapshot validation and reducer (`applySnapshot`, `applyTransmit`, `visibleRadios`) | `src/RadioState.ts` |
| PTT state machine (injected clock; emits effects, never touches the network) | `src/PttMachine.ts` |
| Trailing debounce (300 ms frequency typing) | `src/DebouncedWrite.ts` |
| Option schema factory, `readRadioSettings()` | `src/RadioOptions.ts` |
| `t()` wrapper + `RADIO_BASE_GAME_STRINGS` | `src/i18n.ts` |
| `radio.frequency` chat object: build, validate, describe | `src/RadioFrequencyObject.ts` |
| Messenger share + renderer registration | `src/MessagingBridge.ts` |
| Panel: interest, snapshot request, service, command routing (a `Radio.Transmit` stop push for the machine's own token nacks the PTT machine) | `src/RadioApp.tsx` |
| SR/LR sections and empty states | `src/RadioList.tsx` |
| One radio card (debounced volume writes, like the frequency field) | `src/RadioCard.tsx` |
| Channel strip + debounced frequency field | `src/ChannelStrip.tsx` |
| Hold/latch/stop control (pointer capture, every release path) | `src/PttButton.tsx` |
| Sticky large TX banner | `src/TransmitIndicator.tsx` |
| Tune dialog: radio + channel choice, shows the channel's current frequency | `src/TuneDialog.tsx` |
| Styles | `src/RadioStyles.module.scss` |
| `window.__TACPHONE_RADIO_TEST__` (dev/debug only) | `src/RadioTestHooks.ts` |

Game (`../../apps/radio/functions`):

| File | Role |
| --- | --- |
| `fnc_processBrowserRequest.sqf` | Command dispatch (`_request`, `_clientId`). |
| `fnc_srRadioClasses.sqf` | Class names of the player's SW radios: normalizes the inventory objects this TFAR build returns from `TFAR_fnc_radiosList` (the TFAR SW API wants class strings). Every SR consumer goes through it. |
| `fnc_getRadioIds.sqf`, `fnc_getRadioById.sqf`, `fnc_encodeRadioId.sqf` | Stable id ↔ TFAR handle: SR is the class string, LR is `<netId> <qualifier>` (an id containing a space is LR). The id is captured at enumeration because the LR object can become `objNull`. `encodeRadioId` also normalizes a bare inventory object (as fired by TFAR in tangent events) to its class name. |
| `fnc_assembleRadioState.sqf`, `fnc_assembleAllRadios.sqf` | One radio → `RadioDevice`; full snapshot with `revision`. |
| `fnc_commitRevision.sqf` | Synchronously bumps `GVAR(revision)`; called by every radio-state change (writes, TFAR events, death, vehicle) before the snapshot is assembled, so a write's reply already carries the new revision. |
| `fnc_pushRadioState.sqf` | Coalesced `Radio.State` to the interest clients; broadcasts the current revision, never bumps it. |
| `fnc_setChannel.sqf` / `fnc_setFrequency.sqf` / `fnc_setVolume.sqf` / `fnc_setStereo.sqf` / `fnc_setSpeakers.sqf` | One validated write each; the reply carries the fresh snapshot. |
| `fnc_transmit.sqf`, `fnc_stopTransmit.sqf` | Start/end transmit; every safety path ends through `fnc_stopTransmit`. |
| `fnc_txWatchdog.sqf` | PFH while transmitting: keepalive timeout, death, radio loss, interest loss. |
| `fnc_onTfarTangent.sqf`, `fnc_onTfarRadioEvent.sqf` | `TFAR_event_OnTangent` → in-game PTT mirror (self-tangent guard); TFAR events → coalesced push. |
| `fnc_onInterestChanged.sqf` | Interest branch; installs/removes TFAR handlers, stops transmit on release. |
| `fnc_onPlayerKilled.sqf`, `fnc_onPlayerRespawned.sqf`, `fnc_onEnded.sqf`, `fnc_onVehicleChanged.sqf` | Safety paths that end transmit and push; `fnc_onPlayerRespawned` ends the transmission but deliberately does not re-arm the `GetInMan`/`GetOutMan` pair (the engine transfers them on respawn). |
| `fnc_debugRadioState.sqf` | `__A3_DEBUG__` only; radio ids, active transmit, and the channel-base probe. |

## Requests and pushes

Web → game (all through `window.TacPhone.networking.Request`, `a:
"ACE_TacPhone_Radio"`). The web validates before sending — including the
frequency (one decimal, inside the radio's band); SQF re-checks only the
channel range and writes the frequency string straight through.
Every write reply carries the fresh snapshot.

| `c` | Payload | Reply |
| --- | --- | --- |
| `GetState` | `pushMs?` (clamped 100..2000), `allowRemoteTransmit`, `notifyRemoteTransmit` | `{ ok, ready, radios, tx, revision, pushMs, keepaliveSec }` |
| `SetChannel` | `radioId, main, channel 1..<channels>` | `{ ok, radios, revision }` |
| `SetFrequency` | `radioId, channel 1..<channels>, frequency` (string, one decimal) | `{ ok, radios, revision }` |
| `SetVolume` | `radioId, volume 0..10` | `{ ok, radios, revision }` |
| `SetStereo` | `radioId, main, mode 0..2` (centre/left/right) | `{ ok, radios, revision }` |
| `SetSpeakers` | `radioId, enabled` | `{ ok, radios, revision }` |
| `Transmit` | `radioId, channel 1..<channels>, additional, active, token` | `{ ok, radioId, channel, token, error? }` |
| `StopTransmit` | `token?` (empty token forces) | `{ ok, stopped }` |

Every `RadioDevice` in `radios` carries `channels` (how many protocol channels
the device has; SQF validates writes against `RADIO_CHANNEL_COUNT`, currently
8, and the web renders as many channel chips as the device reports).
`keepaliveSec` in the `GetState` reply and the `Radio.State` push is the
SQF-side transmit keepalive timeout in seconds (`TX_KEEPALIVE_TIMEOUT`); the
web PTT machine adopts it as its in-transmission release/keepalive timeout
(the exported `KEEPALIVE_TIMEOUT_MS` stays the cold-start fallback before the
first snapshot arrives).

Tuning a frequency is a plain `SetFrequency` write (the tune dialog picks
radio + channel and shows the channel's current frequency before applying).

Error codes (constant strings, translated on the web): `radioGone`,
`unable`, `inGameTransmit`, `forbidden`, `notHoldingInterest`,
`badChannel`.

Game → web:

| `c` | When |
| --- | --- |
| `Radio.State` | Snapshot: interest activation, any TFAR event, any applied write, watchdog change. Coalesced to `max(pushMs)` across the currently interested clients (each value is that client's requested floor; the slowest floor wins, and floors left by clients that departed while others remain are ignored). Also carries `keepaliveSec`. |
| `Radio.Transmit` | Every transmit transition, immediately, never coalesced. `source` is `web` (the in-game page), `remote` (a non-`local` client) or `game` (a real handset). Start and stop frames both carry the session `token` (the stop's token identifies which session ended on a same-radio re-key). |
| `Radio.ExternalTransmit` | A non-`local` client started transmitting (`radioId`, `channel`, `clientId`, the start `token`). Target lists no longer exist, so the frame reaches every peer of the phone; each page filters it on its **own** `notifyRemoteTransmit` setting and skips it when the token is that page's own PTT session. |

The interest is `ACE_TacPhone_Radio.radios` (reference-counted by
`interests.acquire`). There is deliberately no second transmit interest: a
`Radio.Transmit` frame is three fields on the same event stream, and the rule
**transmit requires the radios interest** is what makes interest release a
valid stop signal.

**Enforcement.** The hub stays app-agnostic (no per-app policy in the host),
but it tags every forwarded request with the originating page, and the SQF
dispatch layer resolves that tag into `_clientId` — so SQF **can** tell
clients apart: per-client options and push floors (`GetState`), per-client
interest checks, per-client remote-transmit policy. The only radio interest
check in the stack is in `fnc_transmit` (Transmit requires the radios
interest held by the requesting client), because interest release is the
transmit stop signal.

## TFAR dependency

TFAR is a hard `requiredAddons` dependency (`tfar_core`,
`skipWhenMissingDependencies`): when this code runs, every `TFAR_fnc_*`
exists, so there is no capability detection, no `isNil` guard on TFAR calls,
and no `tfar`/`noTfar` in the protocol. `ready` in the snapshot simply
reports whether the player holds at least one usable radio.

## SQF control-flow rule

`exitWith` is a binary command that exits the **innermost code scope**. The
bare top-level form `if (c) exitWith { v };` returns `v` from the `call`, but
the same statement nested inside a `then` block only exits that block — the
value is dropped and execution continues after the `if`. This silently broke
every LR radio lookup (`fnc_getRadioById` returned `nil` for the found radio,
so all LR writes/transmits nacked `radioGone` while the radio stayed listed).
Every early return in the radio functions is either a top-level bare form or
an explicit final expression (`fnc_getRadioById` accumulates in `_handle` and
returns it; `fnc_transmit` hoists its `_active`-only guards above the
`if (_active) then` block). Never put a success-path `exitWith` inside a
`then` block. Related: a bare `exitWith { ... }` without a left-hand `if` is
a syntax error; the SQF eval tool (`tacphone-eval.mjs`, skill
`tacphone-sqf-eval`) surfaces explicit errors for failing compiles and
runtime errors alike, so a broken probe no longer surfaces as a mysterious
`nil` result.

## TFAR calls and channel bases

SR radios are passed as the class string, LR as `[object, qualifier]`; only
the verified `TFAR_fnc_*` names are used (copied from TacControl).

**Handle types.** This TFAR build returns inventory **objects** from
`TFAR_fnc_radiosList` (classic TFAR returned class strings), while every SW
API — and our stable SR ids — want the class string. `fnc_srRadioClasses`
is the single normalization point for all SR consumers; `fnc_encodeRadioId`
does the same for a bare object handle arriving in `TFAR_event_OnTangent`.

**Frequency type and contract.** TFAR stores channel frequencies as
**strings**; the game dialog only displays them as numbers, so a `Number` in
the slot breaks it (`ctrlSetText` type error, no frequency shown). Writes
stringify before `TFAR_fnc_setChannelFrequency`; numeric comparisons of read
values go through `parseNumber` (a slot may still hold a number from TFAR's
own UI). TFAR stores **one decimal only** (`TFAR_FREQ_ROUND_POWER 10`) and
only accepts per-kind bands — **SR 30..512, LR (ASIP) 30..87 MHz** (TFAR
`defines.hpp`, no per-radio config override). Both sides enforce it: the web
input pattern is one decimal inside the radio's band (`frequencyRange` /
`frequencyInRange` in `src/Frequency.ts`, mirrored by `formatFrequency`'s
collapsed-zero display), and `fnc_setFrequency` writes the string straight
through — TFAR rounds to one decimal on store, and the web never sends an
out-of-band value.

**Handle call convention.** SQF `params` destructures an array `_this`, so a
function that receives a radio handle must take it **wrapped**
(`[_radio] call …`, as every other handler does). `fnc_assembleRadioState`
is the one exception: it is called with the bare handle
(`_x call …`) and therefore reads `_this` directly — an LR handle arrives
as the `[object, qualifier]` array itself. TFAR's own getters accept both
shapes (`_this`-based for LR, `params` for SR), so the unwrapped
`_radio call _get…` form is correct once the handle is the real handle.

| Purpose | Call |
| --- | --- |
| List | `call FUNC(srRadioClasses)` (never `TFAR_fnc_radiosList` raw), `player call TFAR_fnc_LRRadiosList` |
| Channels (alt `-1` = none) | `getSwChannel` / `getLrChannel`, `getAdditionalSwChannel` / `getAdditionalLrChannel` |
| Stereo | `getSwStereo` / `getLrStereo`, `getAdditionalSwStereo` / `getAdditionalLrStereo` |
| Volume, speakers | `getSwVolume` / `getLrVolume`, `getSwSpeakers` / `getLrSpeakers` |
| Read/write frequency | `[radio, channel 1..8] call TFAR_fnc_getChannelFrequency` (string, compare via `parseNumber`) / `TFAR_fnc_setChannelFrequency` (frequency must be a **string**) |
| Set channel/stereo/volume | `setSwChannel` / `setLrChannel` (+ `setAdditional…`), `setSwStereo` / `setLrStereo`, `setSwVolume` / `setLrVolume` |
| Set speakers | `setSwSpeakers` / `setLrSpeakers` is a **toggle** and takes no value: read first, toggle only when different |
| Ability gate | `TFAR_fnc_isAbleToUseRadio`, `TFAR_fnc_unableToUseHint` |
| Transmit | `[radio, channel, frequency, additional] call TFAR_fnc_doSRTransmit` / `doLRTransmit`, `…End` to stop |

**Channel-base normalization is the critical invariant.** TFAR's getters are
0-based (alt = `-1`), and TacControl is inconsistent about the base of the
setters, so all conversions live in one place (the SQF write/stop functions);
no UI may depend on the internal base:

| Boundary | Base |
| --- | --- |
| `get*Channel` → protocol | `+ 1` (TFAR `-1`/`0` → protocol `0`/`1`) |
| protocol → `set*Channel` | `- 1` |
| protocol → `get/setChannelFrequency` | as-is (1..8) |
| protocol → `do*Transmit` | `- 1` |
| `TFAR_event_OnTangent` `_isAdditional` | no conversion |

Re-verify on every TFAR major version: `Radio.Debug.State` returns a live
`channelBaseProbe`.

## Snapshot assembly and push coalescing

- One `getChannelFrequency` per channel: 8 reads per radio per snapshot, read
  per radio only, **no caching** — a stale cache that survives a TFAR-side
  change is a worse bug than 8 cheap calls (the transmit frequency is
  re-read immediately before `do*Transmit` for the same reason).
- `displayName` comes from the config (`CfgWeapons` for SR, `configOf` for
  LR), falls back to the id, and is game-supplied: never translated. The id
  is stable for the radio's lifetime, so the config read is cached per id in
  `GVAR(displayNames)` (built lazily, dropped on interest deactivation) and
  stays out of the snapshot hot path. An LR entry must be
  `[object, string-qualifier]`; anything else (including an `objNull`
  object) is dropped from the list, not reported — a bare object would
  misroute into TFAR's LR settings path and break its `setVariable`.
- `GVAR(pushQueued)` guards a single deferred push
  (`CBA_fnc_execNextFrame`, or `CBA_fnc_waitAndExecute` when the client
  `pushMs` floor is larger than one frame). `fnc_pushRadioState` early-outs on
  `getInterestClients` returning `[]` **before** assembling, and sends
  `Radio.State` with the current `GVAR(revision)` to exactly those clients.
  The revision itself is bumped synchronously by the state change that queued
  the push (`fnc_commitRevision`), so a write's reply already carries the new
  value; an interest change pushes the current state without bumping.
  `TFAR_event_OnFrequencyChanged` fires per 0.1 slider step, so it only sets
  the push flag — it never assembles.

## Transmit safety

A transmission must never get stuck. `GVAR(tx)` is `nil` or a hashmap
`[radio, channel, additional, token, client, source, since, seen]`:

- **Single transmitter**: any other active transmission is force-ended first
  (reason `switched`) before a new one starts.
- **Interest**: `fnc_transmit` requires the radios interest to be held by the
  requesting client (`notHoldingInterest`); releasing the interest force-ends
  the transmit. This is the only radio interest check in the stack.
- **Tokens**: `active: true` is both start **and** keepalive; it refreshes
  `seen` only when the token matches. `active: false` ends on token match, or
  unconditionally with an empty token. A switched-out web page reacts to the
  stop push that carries **its own** token: the panel dispatches `nack` to
  its PTT machine (`src/RadioApp.tsx`), so a replaced owner stops keepaliving
  instead of flipping the transmission back on every keepalive.
- **Keepalive**: no `active: true` for `TX_KEEPALIVE_TIMEOUT` (6 s) ⇒ the
  watchdog ends it (`stale`).
- **Watchdog**: `fnc_txWatchdog` runs every `TX_WATCHDOG_INTERVAL` (0.5 s)
  **only while `GVAR(tx)` is set** (started by `fnc_transmit`, removed by
  `fnc_stopTransmit`), so an idle app costs nothing. It checks, in order:
  `isNull player` first (TFAR's LR list recurses infinitely otherwise), death,
  stale keepalive, radio id gone (`radioGone`), interest released
  (`noInterest`). The radio check compares against a kit enumeration cached
  in `GVAR(radioIdsCache)` for `RADIO_IDS_CACHE_TTL` (2 s) instead of
  re-listing TFAR radios every tick. Like every other safety path, an
  ended-by-watchdog transmission commits a revision and queues a state push
  (without it, a `radioGone` drop that no TFAR event reports left the web
  radio list stale).
- **Every end path** goes through `fnc_stopTransmit _reason`: web
  `StopTransmit` (unmount, tab switch, page hide, socket loss, app error
  boundary), interest release (`interest`), keepalive timeout (`stale`),
  death (`dead`), respawn (`respawn`), vehicle change (`vehicle`), radio
  removal (`radioGone`), mission end (`ended`), in-game PTT release
  (`tangentEnd`).
- **Unit EHs and respawn**: `GetInMan`/`GetOutMan` are **persistent on respawn**
  when assigned where the unit was local — the engine transfers them to the
  respawned unit (same for `SeatSwitchedMan`), so an app must NOT re-arm them in
  its `EntityRespawned` handler: a second install fires every vehicle change
  twice. `GVAR(vehicleEhUnit)` only guards the deferred postInit install against
  running twice. This is the rule for every TacPhone app that installs
  unit-level handlers (the vehicle app and the GPS install follow it).
- **Self-tangent guard**: a programmatic `do*Transmit`/`do*TransmitEnd`
  fires `TFAR_event_OnTangent` for the player's own unit a few frames later.
  `fnc_transmit`/`fnc_stopTransmit` park the expected self-event in
  `GVAR(ownTangent)` as `[radioId, start, expiry]`; `fnc_onTfarTangent`
  consumes the matching event within `SELF_TANGENT_WINDOW` (5 s) — otherwise
  it would race the web push with a tokenless `source: "game"` frame and set
  `GVAR(inGameTx)` for our own key press. A bare window is not enough in
  either direction: too short, a late frame hitch slips the self-event past
  it and the next keepalive nacks `inGameTransmit`; too long, a real
  in-game PTT release inside the window is consumed by the parked
  self-release and `GVAR(inGameTx)` wedges (every web Transmit then fails
  `inGameTransmit`). So 5 s, plus: a **real key press** on the radio retires
  a parked self-release — the release that follows the press is the
  player's own and must mirror normally (a delayed self-release that then
  lands mirrors against the real press and clears `GVAR(inGameTx)`
  correctly).
- Writes never trust the caller for the radio: the id is re-resolved from the
  player's current inventory every time, so a stale or fabricated id fails
  with `radioGone` instead of touching somebody else's radio. A non-string
  `radioId` from a remote client fails the same way (`fnc_getRadioById`
  rejects non-strings up front): without the guard, `" " in _radioId` is a
  runtime error for numbers and the requester got a raw SQF error instead of
  the structured reply.
- Push targets are always `getInterestClients(INTEREST_RADIOS)`, never `"*"`.
- `allowRemoteTransmit` (default on, read by SQF through `GetState`) gates
  non-`"local"` transmitters (`forbidden`); a remote start also raises
  `Radio.ExternalTransmit` (tokenled), which every page filters on its own
  `notifyRemoteTransmit` and skips when the token is its own PTT session.

## Options

Registered in `init()`; `src/RadioOptions.ts` reads and refreshes them.

| Key | Type | Default | Effect |
| --- | --- | --- | --- |
| `showRadios` | select `both`/`sr`/`lr` | `both` | List filter |
| `layout` | select `normal`/`compact` | `normal` | Denser cards for a small phone |
| `pushMs` | number 100..2000, step 100 | `250` | Requested state push floor |
| `allowRemoteTransmit` | boolean | `true` | Non-`local` clients may transmit |
| `notifyRemoteTransmit` | boolean | `true` | In-game banner for a remote transmit |

`allowRemoteTransmit` and `notifyRemoteTransmit` are the two SQF-read options:
SQF cannot read host options, so `GetState` sends both and SQF stores them in
`GVAR(options)` for that client.

## Messenger integration

`radio.frequency` (v1) is produced **and** rendered by the Radio app;
Messenger stays generic. `src/MessagingBridge.ts` (structural copy of the
Messenger contract, same as `ACE_TacPhone_Map/src/MessagingBridge.ts`)
registers the renderer while a panel is mounted — refcounted, following
`interApp.onDidChange` so a Messenger panel that mounts later still gets it.
`activate()` resolves the `radio` service and calls
`RadioApi.tuneTo({ frequency })` **without a channel**, which opens the
panel's tune dialog (`src/TuneDialog.tsx`): the receiver picks the radio and
the channel (preselected by `initialTuneChannel`: a channel already carrying
the frequency within `1e-3`, else the radio's main channel) and sees the
channel's current frequency before applying. Apply writes `SetFrequency` for
the picked channel; cancel resolves `false`. A programmatic `tuneTo` with an
explicit `channel` writes that channel directly without the dialog. Sharing is
a button on the frequency row; there is no automatic share.

## Tests

- **Unit tier** (game-free, `npm run test:unit -- --only radio`):
  `frequency`, `radio-id`, `ptt-machine`, `radio-state`, `debounce`,
  `radio-frequency-object`.
- **Live suite** (`npm run test:radio`, included in `test:all`):
  `radio-protocol`, `radio-transmit`, `radio-ui` (Playwright),
  `radio-frequency-share` (skips when Messenger is not loaded). Needs a
  **multiplayer** game: TFAR has no usable radios in singleplayer, and the
  write/transmit checks skip without them. A human in game can change the
  loadout while the suite runs (e.g. exiting a vehicle drops its radio);
  `radio-transmit` re-checks the state on a `radioGone` second latch and
  skips the owner-replacement checks for a radio that is genuinely gone,
  but still fails when the radio is still listed.
- **`npm run test:radio-interactive`** is the opt-in TFAR tier: it needs both
  `TACPHONE_RADIO_INTERACTIVE=1` and `--opt-in`, plus a human with a TFAR SR
  and LR radio equipped. It prints what the human must do and is never part of
  `test:all`, `test:radio` or any default listing.

## Styling

- `RadioStyles.module.scss` is token-only: no light slate, white cards or blue
  accent. Channel chips, the frequency input and the tune sheet use
  `--tp-inset`/`--tp-line`/`--tp-accent` and 2 px radii.
- Transmit state is functional: `--tp-danger` while transmitting,
  `--tp-warn` while latched, neutral while releasing/unavailable. Always keep
  the localized state word visible; the dot/colour is secondary.
- The PTT keeps `touch-action: none`, hold/latch semantics and its ARIA names.
  Do not add glow or pulsing.
- The shared-frequency chat object's preview colour comes from
  `theme.palette().accent` (it is data for the Messenger card), not a literal.
