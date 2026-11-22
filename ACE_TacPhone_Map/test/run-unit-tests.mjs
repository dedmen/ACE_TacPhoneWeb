#!/usr/bin/env node
/**
 * Game-free unit tests for the TacPhone Map (GPS) web app.
 *
 * Usage (from `websource`; no game, web host or browser needed):
 *
 *   node ACE_TacPhone_Map/test/run-unit-tests.mjs
 *   node ACE_TacPhone_Map/test/run-unit-tests.mjs --only gps-advisor --verbose
 *   node ACE_TacPhone_Map/test/run-unit-tests.mjs --list
 *
 * The runner bundles each `test/unit/*.unit.mjs` in memory with Vite and runs
 * its `run()` export; see `ACE_TacPhone_Main/test/lib/ts-module.mjs`. Only
 * browser-free modules may be imported: `GpsModule.ts` is intentionally not
 * importable here (OpenLayers + DOM), and `gps-payload` asserts that.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runUnitSuite } from '../../ACE_TacPhone_Main/test/lib/unit-runner.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MODULES = [
    {
        name: 'gps-speed',
        description: 'legSpeed speed model: maxSpeed caps, climb, water, surfaces',
        file: path.join(APP_ROOT, 'test/unit/gps-speed.unit.mjs'),
    },
    {
        name: 'gps-splice',
        description: 'Route geometry/splice helpers and the shared route codec',
        file: path.join(APP_ROOT, 'test/unit/gps-splice.unit.mjs'),
    },
    {
        name: 'gps-advisor',
        description: 'Transport-mode advisor state machine (injected clock)',
        file: path.join(APP_ROOT, 'test/unit/gps-advisor.unit.mjs'),
    },
    {
        name: 'gps-payload',
        description: 'map.gps_route payload contract and the unit-loader guard',
        file: path.join(APP_ROOT, 'test/unit/gps-payload.unit.mjs'),
    },
    {
        name: 'position-chat-object',
        description: 'map.position payload contract: kind, reader, card text',
        file: path.join(APP_ROOT, 'test/unit/position-chat-object.unit.mjs'),
    },
    {
        name: 'gps-routing',
        description: 'route metrics, turn instructions, deviation and vehicle-change parsing',
        file: path.join(APP_ROOT, 'test/unit/gps-routing.unit.mjs'),
    },
    {
        name: 'road-network',
        description: 'road graph: A* level-speed heuristic, DDA crossing splits, node queries',
        file: path.join(APP_ROOT, 'test/unit/road-network.unit.mjs'),
    },
    {
        name: 'gps-water-corridor',
        description: 'water runs, dry endpoints, corridor bounds and detour guard',
        file: path.join(APP_ROOT, 'test/unit/gps-water-corridor.unit.mjs'),
    },
    {
        name: 'gps-coverage',
        description: 'debouncer clock, formatters, height sampling, segment snap, limit paths',
        file: path.join(APP_ROOT, 'test/unit/gps-coverage.unit.mjs'),
    },
    {
        name: 'gps-leg-info',
        description: 'route-leg hover speed/time and the span to the next waypoint',
        file: path.join(APP_ROOT, 'test/unit/gps-leg-info.unit.mjs'),
    },
    {
        name: 'gps-update-rate-sync',
        description: 'gpsUpdateRate option: validation and SetGpsUpdateRate game sync',
        file: path.join(APP_ROOT, 'test/unit/gps-update-rate-sync.unit.mjs'),
    },
    {
        name: 'terrain-layer-priority',
        description: 'terrain layer rank/LOD planning',
        file: path.join(APP_ROOT, 'test/unit/terrain-layer-priority.unit.mjs'),
    },
    {
        name: 'map-pick',
        description: 'pickPosition() state machine: shared pick, marker gate, cancel, 120 s timeout (injected clock)',
        file: path.join(APP_ROOT, 'test/unit/map-pick.unit.mjs'),
    },
    {
        name: 'measurement-labels',
        description: 'screen-space declutter of persisted measurement labels (greedy, deterministic)',
        file: path.join(APP_ROOT, 'test/unit/measurement-labels.unit.mjs'),
    },
    {
        name: 'marker-import-export',
        description: 'TacControl marker file schema: parse, field mapping, serialize, round trip',
        file: path.join(APP_ROOT, 'test/unit/marker-import-export.unit.mjs'),
    },
    {
        name: 'shape-geometry',
        description: 'shape marker size parsing and rectangle/ellipse geometry with the Arma dir convention',
        file: path.join(APP_ROOT, 'test/unit/shape-geometry.unit.mjs'),
    },
];

process.exitCode = await runUnitSuite({
    title: 'TacPhone Map unit tests',
    program: 'node ACE_TacPhone_Map/test/run-unit-tests.mjs',
    root: APP_ROOT,
    appName: 'ACE_TacPhone_Map',
    modules: MODULES,
});
