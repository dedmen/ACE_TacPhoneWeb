---
name: Arma Launch
description: Start, relaunch, or kill Arma 3 for ACE3 development. Use whenever asked to launch the game, open 3DEN with a mission, run a mission directly in autotest, reuse the last session's command line, or kill a running game. Wraps tools/arma_launch.py, which also waits for the in-game ready report and surfaces RPT failures.
---

# Arma Launch

`tools/arma_launch.py` (repo root, Python 3 stdlib only) is the sanctioned
way to start Arma 3 for ACE3 development. Run it from the repo root, in
PowerShell:

```powershell
python tools\arma_launch.py [flags]
```

## What a default launch does

- Builds the debug command itself (no previous session required):
  `-noPause -filePatching -debug -nosplash -world=empty`, the MP preview
  flag, mods `@cba_a3;@acedev;@wolf_tfar;@ace3debug`, and the default
  mission `tacPhoneTestACE2.Altis` (resolved from the user profile, not
  hardcoded). The mission is the last argument, so Arma skips the menu and
  opens 3DEN with the mission loaded.
- Builds and stages the `@ace3debug` auto-start mod (`extras/autoStart`,
  via hemtt, auto-downloaded to `tools/bin` on demand), which auto-starts
  the mission preview and auto-confirms the MP preview screens. A sync
  failure aborts the launch: the game would then run a stale machine while
  the launcher waits for fresh RPT markers, and every run would time out.
- Tails the new session's RPT (`%LOCALAPPDATA%\Arma 3`) and prints
  milestones: `ready: 3DEN editor loaded`, `ready: multiplayer mission
  loaded`, `ready: multiplayer world entered (unattended pass)`.
- The default is the **unattended multiplayer flow**: exit 0 only once the
  player has actually entered the world (non-MP runs exit 0 at the first
  "mission loaded" marker).
- Exits 1 (and kills the game) when the run reaches the auto-start
  machine's terminal, times out (`--ready-timeout`, default 300 s / 600 s
  with MP), the game quits early, or the RPT reports a missing file — that
  error parks 3DEN behind a modal error dialog, so the launcher reports
  the file, kills the game, and points at the RPT.
- The window stays **visible** by default: a minimized (0×0 client area)
  window can hang the mission preview. `--minimize` backgrounds it at that
  risk.

## Common invocations

| Command | Effect |
| --- | --- |
| `python tools\arma_launch.py` | default mission, MP preview, wait until world entry |
| `python tools\arma_launch.py --mission <name-or-path>` | different mission (bare name resolves against profile folders, `.hemtt/missions`, `extras/`) |
| `python tools\arma_launch.py --last` | reuse the last session's command line from the newest RPT (`--rpt <idx\|name\|path>`, `--drop <flag>`) |
| `python tools\arma_launch.py --kill` | kill a running game first, then launch |
| `python tools\arma_launch.py --autotest --wait` | skip 3DEN, run the mission directly; exit code = pass/fail |
| `python tools\arma_launch.py --no-autostart` | open 3DEN with the mission, but don't auto-start the preview |
| `python tools\arma_launch.py --no-wait` | return right after start, no ready report |
| `python tools\arma_launch.py --dry-run` | print the command line without starting |

Other flags: `--mods A;B;C`, `--extra <flag>` (repeatable),
`--profile <name>`, `--game <exe>` (when no RPT exists to read the
executable from), `--minimize [--minimize-guard <seconds>]`,
`--ready-timeout <seconds>`, `--build` (run `hemtt build` of the repo
first).

## Exit codes

- **0** — mission ready (MP: world entered; otherwise first mission-loaded
  marker), or launched with `--no-wait`.
- **1** — failure: the reason is on stderr, with the RPT path. With
  `--autotest --wait` the code is the game's own (non-zero when the
  mission does not end with `END1`).

## Workflow notes

- `--last` reuses the previous command line, and the MP preview flag
  (`-preprocDefine=CMD__ACE3DEBUG_MP`) is **not** part of it: add `--mp`
  explicitly or you get the *local* preview instead. The local preview never
  shows the host-server dialog, the role screen or the briefing, so anything
  that automates or tests those screens silently does nothing and the run looks
  like it succeeded (`isMultiplayer` and `isMultiplayerSolo` both `false`,
  `players` 1). Use `--last --mp` whenever the role/lobby flow matters.
- After rebuilding (`hemtt build` or `--build`), relaunch with `--kill` so
  the game runs the new code.
- To probe SQF in the now-running game, use the `tacphone-sqf-eval` skill —
  the launcher's job ends at world entry.
- The live test suites (`npm run test:all` etc.) also need the Vite dev
  server: start it first with `npm run dev` from
  `addons/tacphone/websource`. Without it every scenario fails on
  `localhost:5173` (and the in-game page script-errors). Each runner now
  checks `localhost:5173` at the start of the test block and aborts with an
  actionable message instead of running a doomed suite.
