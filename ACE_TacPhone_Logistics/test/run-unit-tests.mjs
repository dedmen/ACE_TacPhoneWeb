#!/usr/bin/env node
/**
 * Game-free unit tests for the TacPhone Logistics web app.
 *
 * Usage (from `websource`; no game, web host or browser needed):
 *
 *   node ACE_TacPhone_Logistics/test/run-unit-tests.mjs
 *   node ACE_TacPhone_Logistics/test/run-unit-tests.mjs --only request-model --verbose
 *   node ACE_TacPhone_Logistics/test/run-unit-tests.mjs --list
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
        name: 'request-model',
        description: 'queue sort/filter, excerpt, epoch-string time formatting, CreateRequest validation',
        file: path.join(APP_ROOT, 'test/unit/request-model.unit.mjs'),
    },
    {
        name: 'logistics-module',
        description: 'stop() clears the mission-scoped state and the next start() re-syncs (L-8)',
        file: path.join(APP_ROOT, 'test/unit/logistics-module.unit.mjs'),
    },
];

process.exitCode = await runUnitSuite({
    title: 'TacPhone Logistics unit tests',
    program: 'node ACE_TacPhone_Logistics/test/run-unit-tests.mjs',
    root: APP_ROOT,
    appName: 'ACE_TacPhone_Logistics',
    modules: MODULES,
});
