#!/usr/bin/env node
/**
 * Game-free unit tests for the TacPhone Radio web app.
 *
 * Usage (from `websource`; no game, web host or browser needed):
 *
 *   node ACE_TacPhone_Radio/test/run-unit-tests.mjs
 *   node ACE_TacPhone_Radio/test/run-unit-tests.mjs --only ptt-machine --verbose
 *   node ACE_TacPhone_Radio/test/run-unit-tests.mjs --list
 *
 * The runner bundles each `test/unit/*.unit.mjs` in memory with Vite and runs
 * its `run()` export; see `ACE_TacPhone_Main/test/lib/ts-module.mjs`. Only
 * browser-free modules may be imported; `main.tsx` and the React components
 * are intentionally out of reach here.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runUnitSuite } from '../../ACE_TacPhone_Main/test/lib/unit-runner.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MODULES = [
    {
        name: 'frequency',
        description: 'frequency parse/format, channel clamp and nearestChannel',
        file: path.join(APP_ROOT, 'test/unit/frequency.unit.mjs'),
    },
    {
        name: 'radio-id',
        description: 'radio id decode/encode round-trip and rejections',
        file: path.join(APP_ROOT, 'test/unit/radio-id.unit.mjs'),
    },
    {
        name: 'ptt-machine',
        description: 'PTT state machine (injected clock, emitted effects)',
        file: path.join(APP_ROOT, 'test/unit/ptt-machine.unit.mjs'),
    },
    {
        name: 'radio-state',
        description: 'snapshot reducer, transmit application and visibility',
        file: path.join(APP_ROOT, 'test/unit/radio-state.unit.mjs'),
    },
    {
        name: 'debounce',
        description: 'trailing debounce with an injected scheduler',
        file: path.join(APP_ROOT, 'test/unit/debounce.unit.mjs'),
    },
    {
        name: 'radio-frequency-object',
        description: 'radio.frequency chat object build and validation',
        file: path.join(APP_ROOT, 'test/unit/radio-frequency-object.unit.mjs'),
    },
];

process.exitCode = await runUnitSuite({
    title: 'TacPhone Radio unit tests',
    program: 'node ACE_TacPhone_Radio/test/run-unit-tests.mjs',
    root: APP_ROOT,
    appName: 'ACE_TacPhone_Radio',
    modules: MODULES,
});
