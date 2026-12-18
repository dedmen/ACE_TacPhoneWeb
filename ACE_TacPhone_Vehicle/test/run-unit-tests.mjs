#!/usr/bin/env node
/**
 * Game-free unit tests for the TacPhone Vehicle (Air HUD) web app.
 *
 * Usage (from `websource`; no game, web host or browser needed):
 *
 *   node ACE_TacPhone_Vehicle/test/run-unit-tests.mjs
 *   node ACE_TacPhone_Vehicle/test/run-unit-tests.mjs --only stream-buffer --verbose
 *   node ACE_TacPhone_Vehicle/test/run-unit-tests.mjs --fail-fast
 *   node ACE_TacPhone_Vehicle/test/run-unit-tests.mjs --list
 *
 * The runner bundles each `test/unit/*.unit.mjs` in memory with Vite and runs
 * its `run()` export; see `ACE_TacPhone_Main/test/lib/ts-module.mjs`. Only
 * browser-free modules may be imported; `VehicleModule.ts` is not one (it
 * touches `window` in its methods and pulls in the app contract).
 *
 * Argument parsing (including `--fail-fast`), Vite bundling and the PASS/FAIL
 * output are owned by the shared `runUnitSuite`.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runUnitSuite } from '../../ACE_TacPhone_Main/test/lib/unit-runner.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const TITLE = 'TacPhone Vehicle unit tests';
const PROGRAM = 'node ACE_TacPhone_Vehicle/test/run-unit-tests.mjs';

const MODULES = [
    {
        name: 'airdrop-state',
        description: 'start/terminal transitions, backup deadline, self-heal, countdown maths',
        file: path.join(APP_ROOT, 'test/unit/airdrop-state.unit.mjs'),
    },
    {
        name: 'attitude-math',
        description: 'pitch/roll/heading wraps, alpha/beta guards, Mach clamp, FPM, lerpAngle',
        file: path.join(APP_ROOT, 'test/unit/attitude-math.unit.mjs'),
    },
    {
        name: 'hud-geometry',
        description: 'pitch ladder ticks, roll scale rotation, heading tape labels, FPM offset consistency',
        file: path.join(APP_ROOT, 'test/unit/hud-geometry.unit.mjs'),
    },
    {
        name: 'stream-buffer',
        description: 'sample interpolation, angle wrap, playhead clamp, eviction, stale/noData thresholds',
        file: path.join(APP_ROOT, 'test/unit/stream-buffer.unit.mjs'),
    },
    {
        name: 'sling-model',
        description: 'rotation convention, clearance tiers, hook-pick selection, view scaling, rings',
        file: path.join(APP_ROOT, 'test/unit/sling-model.unit.mjs'),
    },
    {
        name: 'control-gating',
        description: 'capability table, vehicle mismatch, repeat suppression, rate limit, check() purity',
        file: path.join(APP_ROOT, 'test/unit/control-gating.unit.mjs'),
    },
    {
        name: 'hud-view-model',
        description: 'frame building with missing fields, fallbacks, conversions, flags and damage chips',
        file: path.join(APP_ROOT, 'test/unit/hud-view-model.unit.mjs'),
    },
    {
        name: 'derivatives',
        description: 'vertical speed and load factor from the state history',
        file: path.join(APP_ROOT, 'test/unit/derivatives.unit.mjs'),
    },
    {
        name: 'anim-model',
        description: 'buildPanelModel: instrument visibility, switch-state mapping (WheelsBrake regression), damage chips',
        file: path.join(APP_ROOT, 'test/unit/anim-model.unit.mjs'),
    },
];

process.exitCode = await runUnitSuite({
    title: TITLE,
    program: PROGRAM,
    root: APP_ROOT,
    appName: 'ACE_TacPhone_Vehicle',
    modules: MODULES,
});
