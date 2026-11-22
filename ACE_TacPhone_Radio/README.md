# ACE TacPhone Radio

The Radio app for ACE TacPhone: control the TFAR radios on your character from
the phone — channels, frequencies, volume, stereo and speakers — plus
push-to-talk from the panel and frequency sharing with Messenger.

## Features

- Lists every equipped TFAR radio (SR handhelds and LR backpacks) grouped by
  band, with the game's own display names and an `SR`/`LR` badge.
- Eight channel chips per radio with main/alt markers, a main/alt mode toggle,
  and a frequency field per tuned channel (debounced 300 ms, validated in the
  field — a rejected value stays visible until the next state push).
- Volume slider, main and alt stereo, and an external-speakers toggle per radio.
- Push-to-talk: a hold button (pointer capture, 64×64 minimum) and a separate
  latch/stop button, with a sticky transmit indicator that shows
  transmitting, latched, releasing, in-game and remote states separately.
- Every safety path ends the transmission: pointer cancel, a hidden tab,
  `pagehide`, a dropped connection, closing the panel or a render error. The
  game-side watchdog is the backstop.
- `radio.frequency` Messenger objects: share a frequency from a radio card and
  open the shared card to apply it — a dialog picks the radio and channel and
  shows the channel's current frequency before the write.
- The `radio` inter-app service, used by Messenger to tune radios.

## Usage

Open **Radios** from the app chooser. Without TFAR (or without a usable radio)
the panel shows the matching empty state instead of controls.

- **Select** a radio by tapping its header; the first visible radio is selected
  on open.
- **Channel**: tap a chip to write it. The Main/Alt toggle switches whether a
  chip click (and the frequency field) targets the main or the alt channel.
- **Frequency**: type into the frequency field; the write goes out 300 ms after
  you stop typing. The field follows the game's contract — one decimal place,
  inside the radio's band (SR 30–512 MHz, LR 30–87 MHz) — and a value outside
  it is marked in the field and never written; the next state push restores
  the truth.
- **Talk**: press and hold the big button to transmit; release to stop. The
  small button latches the transmitter and becomes **Stop**. The sticky banner
  shows the state; `Releasing` means the end is in flight, so a dropped socket
  is visible rather than silently idle.
- **Share**: the **Share frequency** button on a radio card offers the current
  main-channel frequency to Messenger (when Messenger is installed).

## Options

Open the host **Options** panel (app chooser → Options → Radios).

| Option | Default | Effect |
| --- | --- | --- |
| Show radios | Both | List filter: both, SR only or LR only |
| Layout | Normal | Compact gives denser cards for a small phone |
| Push rate | 250 ms | Requested state push floor (100–2000 ms) |
| Allow remote transmit | on | Non-local clients may key the player's radio |
| Notify remote transmit | on | In-game banner when a remote client transmits |

## TFAR requirement

The app needs the TFAR add-on to show radios. Its `CfgPatches` entry requires
`tfar_core` with `skipWhenMissingDependencies`, so without TFAR the game
skips the app silently and it does not appear in the phone's chooser. With
no usable radio equipped, the panel shows the "no radios" empty state. A
transmission started from the panel is always ended again by a
safety path above, and the game-side watchdog force-ends anything that outlives
its 6 s keepalive window.

## Styling

`src/RadioStyles.module.scss` is token-only, with no light slate, white cards or
blue accent. Transmit state is functional (`--tp-danger` transmitting,
`--tp-warn` latched), and the localized state word is always visible. The PTT
keeps its `touch-action: none`, hold/latch semantics and ARIA names. See
[`../AGENTS/style.md`](../AGENTS/style.md) and
[`../AGENTS/radio.md`](../AGENTS/radio.md) ("Styling").

## Development

The app runs inside the host dev server, not its own `index.html`:

```powershell
npm install
npm run dev
```

Open the printed URL (normally `http://localhost:5173`) and pick **Radios** in
the app chooser. Keep Arma running with TFAR and TacPhone open so the page
connects to the game. The host discovers this folder as `ACE_TacPhone_Radio`
through `package.json`; see [`AGENTS/dev.md`](../AGENTS/dev.md) for other
discovery options.

## Build

```powershell
npm run build:debug    # default for development
npm run build          # release, only when explicitly requested
```

The build emits `dist/ace_tacphone_radio.js` and the generated
`dist/ace_tacphone_radio.d.ts` service types. The root build scripts copy the
bundle into `addons/tacphone/apps/radio/data/`. Packaging rules are in
[`AGENTS/apps.md`](../AGENTS/apps.md).

## Inter-app service

Each mounted Radio panel provides the `radio` service (version `2`):

| Method | Meaning |
| --- | --- |
| `getState()` | The latest snapshot, or `undefined` before the first `Radio.State` arrived. |
| `isTransmitting()` | True while the local player's radio transmits. |
| `tuneTo({ frequency, radioId?, channel? })` | Apply a frequency to a radio (the given one, else the selected one, else the first SR, else the first). With an explicit `channel` (1..8) it writes that channel directly; without one the panel opens a channel-selection dialog — the receiver picks the radio and channel and sees the channel's current frequency before the write. Resolves `false` on `radioGone` or when the user cancels, and shows one notification on success. |

The panel also registers the `radio.frequency` chat-object renderer while
mounted, so Messenger cards for shared frequencies render their preview and
route their click through `tuneTo` (dialog path). Types are exported by the
generated `dist/ace_tacphone_radio.d.ts`.

## Localization

UI text is read with `window.TacPhone.localization.t()` and lives in the `Radio`
container of `addons/tacphone/stringtable.xml`. Option labels are built when
the app registers them, not at module scope. Frequencies, channel numbers, the
`SR`/`LR` badges and the transmit indicator are literals. See
[`AGENTS/localization.md`](../AGENTS/localization.md).

## Tests

```powershell
npm run test:radio                       # protocol + transmit + browser scenarios
npm run test:radio -- --scenario radio-protocol
npm run test:radio -- --scenario radio-ui --slow
npm run test:unit -- --only radio        # browser-free unit tier
npm run test:all                         # host, Messenger, Map and Radio suites
```

The suite needs Arma, the TacPhone web host and Playwright with an installed
Chrome channel. The write and transmit checks need TFAR with at least one
radio and stop cleanly without it; `radio-frequency-share` needs a
`__A3_DEBUG__` game and skips cleanly without it. TFAR only provides usable
radios in multiplayer — run a multiplayer mission (listen server or JIP), not
singleplayer, or the radio checks have nothing to write.

The TFAR behaviour that needs a human is a separate opt-in tier that is never
part of `test:all`:

```powershell
$env:TACPHONE_RADIO_INTERACTIVE = '1'
npm run test:radio-interactive -- --opt-in
```

Both the environment variable and `--opt-in` are required; it prints what the
human has to do (SR handheld + LR backpack, SR on channel 3) and confirms the
checks: both radios listed, a web `SetChannel` visible in game, an audible
transmit on a second radio, and the transmission stopping when the panel
closes.

## Limitations

- No receive indication: GT/intercom RX state has no verified TFAR getter, so
  the panel shows transmit only.
- Radios cannot be renamed: the display name is the game's config value, shown
  as sent; a per-radio user label would need a storage home.
- The channel frequencies the app can tune are whatever TFAR exposes for the
  equipped radios; out-of-band frequencies are rejected by the game and the
  next state push restores the field.

## Related documentation

- [`AGENTS/radio.md`](../AGENTS/radio.md) — internals, protocol, TFAR calls and tests.
- [`AGENTS/apps.md`](../AGENTS/apps.md) — app contract and packaging.
- [`AGENTS/messaging.md`](../AGENTS/messaging.md) — Messenger objects.
- [`packages/tacphone-api/README.md`](../packages/tacphone-api/README.md) — shared API types.
