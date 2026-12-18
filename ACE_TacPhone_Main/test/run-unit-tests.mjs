#!/usr/bin/env node
/**
 * Game-free unit tests for the TacPhone host.
 *
 * Usage (from `websource`; no game, web host or browser needed):
 *
 *   node ACE_TacPhone_Main/test/run-unit-tests.mjs
 *   node ACE_TacPhone_Main/test/run-unit-tests.mjs --only relay-manager --verbose
 *   node ACE_TacPhone_Main/test/run-unit-tests.mjs --list
 *
 * The unit tier bundles each `test/unit/*.unit.mjs` (the MODULES list below)
 * in memory with Vite and runs its `run()` export. Every module is
 * browser-free by contract: the app sources it imports must not touch
 * `window`/DOM at import time, and a module must not run assertions at
 * import time.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runUnitSuite } from './lib/unit-runner.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MODULES = [
    {
        name: 'app-options',
        description: 'Options registration, coercion, change events and the layout envelope',
        file: path.join(APP_ROOT, 'test/unit/app-options.unit.mjs'),
    },
    {
        name: 'compression',
        description: 'Gzip round-trip, size sanity and malformed-payload rejection',
        file: path.join(APP_ROOT, 'test/unit/compression.unit.mjs'),
    },
    {
        name: 'game-text',
        description: 'Engine text decoding: UTF-8 byte runs, ASCII passthrough, deep decode',
        file: path.join(APP_ROOT, 'test/unit/game-text.unit.mjs'),
    },
    {
        name: 'internal',
        description: 'withTimeout settle/timeout semantics and game path normalization',
        file: path.join(APP_ROOT, 'test/unit/internal.unit.mjs'),
    },
    {
        name: 'message-router',
        description: 'Command routing, one warn per unsubscribed command',
        file: path.join(APP_ROOT, 'test/unit/message-router.unit.mjs'),
    },
    {
        name: 'notify-request',
        description: 'Notify.Show request mapping for in-game notifications',
        file: path.join(APP_ROOT, 'test/unit/notify-request.unit.mjs'),
    },
    {
        name: 'relay-manager',
        description: 'Hub transport decode, request correlation, broadcast and interests',
        file: path.join(APP_ROOT, 'test/unit/relay-manager.unit.mjs'),
    },
    {
        name: 'sha256',
        description: 'SHA-256 fixed vectors plus cross-check against Node crypto',
        file: path.join(APP_ROOT, 'test/unit/sha256.unit.mjs'),
    },
];

process.exitCode = await runUnitSuite({
    title: 'TacPhone host unit tests',
    program: 'node ACE_TacPhone_Main/test/run-unit-tests.mjs',
    root: APP_ROOT,
    appName: 'Host',
    modules: MODULES,
});
