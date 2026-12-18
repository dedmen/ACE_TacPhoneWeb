---
name: TacPhone SQF Eval
description: Run, probe, or validate SQF against the live TacPhone game. Use whenever asked to execute, evaluate, or test SQF code in the running game, to check whether a SQF snippet is valid, or to read a live game value through a probe. Lints the snippet with the HEMTT language server, preprocesses it, and sends it through the in-game SQF eval bridge over the LAN web host.
---

# TacPhone SQF Eval

`tacphone-eval.mjs` (in this directory's parent, `addons/tacphone/websource/`)
is the **only** sanctioned way to run debug SQF in the live game. It writes the
snippet to a git-ignored scratch file in `addons/tacphone/dev/`, lints it
against the full ACE3 HEMTT workspace, preprocesses it (macro-expanded,
comment-free), sanity-checks it for the in-game `compile`, and sends it
base64-encoded to the game over the LAN web host (`wss://localhost:8001/ws`)
— the in-game handler decodes it, so quotes and backslashes survive the JSON
pipe. It prints the in-game result. Never hand-craft websocket frames for the
game-side eval bridge (the handler block in `fnc_processBrowserRequest.sqf`)
— go through this tool so the code is validated before it reaches the game.

Lint runs through a persistent daemon (one HEMTT language server, reused
across runs): it starts on demand, idles out after 30 minutes, and logs to
`tools/temp/tacphone-eval-daemon.log`. The first run after a daemon (re)start
is slower while HEMTT's project scan warms up; subsequent runs take seconds.
`--foreground` forces a one-shot session. The daemon keeps **incremental
state** across runs: if an expansion looks stale or wrong while the file on
disk is correct (verified against the repo), the session has stale
in-memory state — kill the daemon (pid in
`tools/temp/tacphone-eval-daemon.json`) and clear that state file so the next
run starts a fresh HEMTT session.

## Prerequisites

- Arma 3 is running with `-debug`, the TacPhone debug LAN web host is serving
  on port 8001, and the "Allow debug mode" setting is on (server-controlled).
  Without all three, exit code 5 / "debug mode is disabled" is what you get.
- The HEMTT language server binary `tools/bin/hls-windows-x64-1.23.1.exe`
  (repo root) exists. If it does not, download it once:

  ```powershell
  Invoke-WebRequest 'https://github.com/BrettMayson/HEMTT/releases/download/v1.23.1/hls-windows-x64' -OutFile tools\bin\hls-windows-x64-1.23.1.exe
  ```

## Usage

Run from `addons/tacphone/websource/` (PowerShell):

```powershell
node tacphone-eval.mjs probe.sqf
node tacphone-eval.mjs -e "private _x = getPos player; _x"
Get-Content probe.sqf | node tacphone-eval.mjs
```

Flags:

| Flag | Meaning |
| --- | --- |
| `--no-eval` | stop after lint + preprocess and print the processed code (no game needed) |
| `--lint-only` | stop after lint |
| `--force` | send to the game even if lint or the sanity check found problems |
| `--url <wss>` | web host URL (default `wss://localhost:8001/ws`) |
| `--timeout <ms>` | in-game reply timeout (default 30000) |
| `--keep` | keep the scratch file in `addons/tacphone/dev/` |
| `--foreground` | one-shot lint session instead of the persistent daemon |
| `--verbose` | log the LSP message flow and the `text` fallback of the result |

## Exit codes (script on these)

| Code | Meaning |
| --- | --- |
| 0 | ok — stdout holds the in-game result |
| 1 | usage or internal error |
| 2 | lint errors — fix the snippet (or `--force`) |
| 3 | bridge violation (string in identifier position) — fix the source (or `--force`) |
| 4 | the game ran the probe and it **failed** (compile or runtime) — see below |
| 5 | web host unreachable / debug mode disabled |

## Reading a failure

- **Exit 4** (`eval: in-game error: <text>`): the snippet reached the game and
  failed there. Two shapes:
  - *Compile failure* — the engine's `compile` rejected it. The text is the
    engine's own verdict verbatim (e.g. `Missing ;`,
    `else: Type if, expected code`), or `compile failed (syntax error,
    unknown command or comment)` when the engine reported no text.
  - *Runtime failure* — it compiled but the engine aborted it mid-execution
    (e.g. `3 elements provided, 100 expected` from `_arr select 99`). The
    text is the engine error verbatim.
  In both cases fix the probe and re-run. A probe whose final statement is a
  variable assignment ends without a value and reports as "probe exited
  without a value (its final statement is an assignment; ...)": the engine
  cannot read back the result of a called code block that ends in an
  assignment (it aborts the frame with a `GIAS/GIAR ... stack size
  violation`). End such a probe with the value expression you want back. A
  valueless `exitWith` instead comes back as a `null` result.
- **Exit 4** (`the in-game eval script died before replying`): the bridge
  itself failed — the probe's outer script died before it could reply, so the
  tool got the sent code back as a script-args array. This is not an error in
  your snippet; the in-game bridge needs a rebuild/restart.
- **Exit 2**: the HEMTT linter found real problems (unknown command, syntax
  error, `not_private`, banned commands, …). The diagnostic list is printed
  with line:col. Fix them; `--force` is for knowingly-broken probes only.
- **Exit 5**: check that the game is up with the web host and debug mode is
  enabled before touching the code.

## Authoring probes

- The **last expression is the result** — end the snippet with the value you
  want back (`_x`, not `hint _x`). Numbers, strings, booleans, arrays and
  configs come back as JSON; **objects come back as `null` in `result`**
  (the `str`-based `text` fallback is visible with `--verbose`) — have the
  probe `toString`/`str` an object before returning it.
- Early `if (...) exitWith { value }` guards work: when taken, the guard's
  value comes back as the result.
- `sleep` is allowed (the probe runs in a spawned script); a blocking loop
  without `sleep` freezes the host machine.
- Ending a snippet with a bare array literal (e.g. `[_a, _b]`) trips hls with
  `SPE2 "SQF Syntax could not be parsed"` — a parser false positive (HEMTTT's
  build parser accepts it and so does the game). `--force` is the sanctioned
  workaround; alternatively assign the array to a variable and return it.
- Quotes and backslashes now survive the transport (the code travels
  base64-encoded), **but** HEMTT cannot preprocess a backslash (token error,
  lint exit 2), so keep the source backslash-free anyway — build one with
  `tostring [92]` if a string literal needs it.
- Comments are fine in the input: HEMTT preprocessing strips them before the
  code reaches the runtime `compile` in the game.
- A string where an identifier belongs is rejected before send (exit 3):
  `private "_x";` does not compile in the game — write `private _x;`.
- Includes resolve relative to `addons/tacphone/dev/` (e.g.
  `#include "..\script_component.hpp"`) or as PBO paths
  (`#include "\z\ace\addons\tacphone\script_component.hpp"`).
- Do not `#define __A3_DEBUG__` — it is a reserved built-in; the preprocessor
  runs with the project's HEMTT configuration.
- Keep probes short and read-only where possible; they run on the machine
  hosting the web host (single player: the player's machine).
