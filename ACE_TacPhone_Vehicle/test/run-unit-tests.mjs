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
 * The shared `runUnitSuite` keeps going after a failed module; `--fail-fast`
 * is this runner's extension and stops at the first failure.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SkipError } from '../../ACE_TacPhone_Main/test/lib/skip.mjs';
import { loadAppModule } from '../../ACE_TacPhone_Main/test/lib/ts-module.mjs';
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
        description: 'pitch ladder ticks, roll pointer angle, heading tape labels, FPM offset consistency',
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
];

function indent(text, prefix = '  ') {
    return String(text).split('\n').map((line) => `${prefix}${line}`).join('\n');
}

function selectModules(requested) {
    if (requested.length === 0) {
        return MODULES;
    }

    const selected = [];

    for (const name of requested) {
        const match = MODULES.find(
            (module) =>
                module.name === name
                || `${module.name}.unit.mjs` === name
                || module.name.replaceAll('-', '') === name.replaceAll('-', ''),
        );

        if (!match) {
            throw new Error(
                `Unknown unit module "${name}". Available: ${MODULES.map((module) => module.name).join(', ')}`,
            );
        }

        if (!selected.includes(match)) {
            selected.push(match);
        }
    }

    return selected;
}

function printHelp() {
    console.log(`${PROGRAM} [options]

Options:
  --only <name>     Run only these modules (repeat or comma-separate):
                    ${MODULES.map((module) => module.name).join(', ')}
  --list            List the unit modules and exit
  --verbose         Log bundling progress and failure stacks
  --fail-fast       Stop at the first failed module (the default keeps going)
  --help            Show this help

The unit tier needs no game, no web host and no browser: only Node and the
workspace dependencies (Vite bundles the TypeScript sources in memory).`);
}

/**
 * The fail-fast variant of the suite: same output as `runUnitSuite`, but it
 * stops at the first non-SKIP failure and reports immediately.
 * @param {string[]} argv
 * @returns {Promise<number>} Process exit code.
 */
async function runFailFast(argv) {
    const options = { only: [], list: false, verbose: false, help: false };

    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];

        const nextValue = () => {
            index += 1;
            if (index >= argv.length) {
                throw new Error(`Missing value after ${argument}`);
            }
            return argv[index];
        };

        if (argument === '--fail-fast') {
            continue;
        }
        if (argument === '--help' || argument === '-h') {
            options.help = true;
            continue;
        }
        if (argument === '--list') {
            options.list = true;
            continue;
        }
        if (argument === '--verbose') {
            options.verbose = true;
            continue;
        }
        if (argument === '--only' || argument === '--scenario') {
            options.only.push(...nextValue().split(',').map((value) => value.trim()).filter(Boolean));
            continue;
        }
        if (argument.startsWith('--only=')) {
            options.only.push(
                ...argument.slice('--only='.length).split(',').map((value) => value.trim()).filter(Boolean),
            );
            continue;
        }

        throw new Error(`Unknown argument: ${argument}\n\n${PROGRAM} --help`);
    }

    if (options.help) {
        printHelp();
        return 0;
    }

    if (options.list) {
        for (const module of MODULES) {
            console.log(`${module.name.padEnd(20)} ${module.description ?? ''}`.trimEnd());
        }
        return 0;
    }

    let selected;

    try {
        selected = selectModules(options.only);
    } catch (error) {
        console.error(error.message);
        return 2;
    }

    const startedAt = Date.now();
    console.log(`${TITLE} --fail-fast (Node ${process.version})`);
    console.log(`${selected.length} unit module${selected.length === 1 ? '' : 's'} queued.\n`);

    const context = { root: APP_ROOT, appName: 'ACE_TacPhone_Vehicle', loadAppModule };
    let passed = 0;
    let skipped = 0;

    for (const module of selected) {
        const moduleStartedAt = Date.now();
        const entry = path.resolve(module.file);

        try {
            if (options.verbose) {
                console.log(`  bundling ${entry}`);
            }

            const loaded = await loadAppModule(entry, { root: APP_ROOT });

            if (typeof loaded.run !== 'function') {
                throw new Error(
                    `${module.name}: a unit module must export an async run(context) function.`,
                );
            }

            await loaded.run(context);
            passed += 1;
            console.log(`PASS ${module.name} (${Date.now() - moduleStartedAt} ms)`);
        } catch (error) {
            if (error instanceof SkipError) {
                skipped += 1;
                console.log(`SKIP ${module.name}: ${error.message}`);
                continue;
            }

            console.log(`FAIL ${module.name} (${Date.now() - moduleStartedAt} ms)`);
            console.error(indent(options.verbose ? error?.stack : error?.message, '  '));
            console.log(
                `\n${passed} passed, 1 failed, ${skipped} skipped, `
                + `${selected.length} total (${Date.now() - startedAt} ms) - fail-fast: stopping`,
            );
            console.log('Failed unit modules:');
            console.log(`  - ${module.name}`);
            return 1;
        }
    }

    console.log(
        `\n${passed} passed, 0 failed, ${skipped} skipped, `
        + `${selected.length} total (${Date.now() - startedAt} ms)`,
    );
    return 0;
}

const argv = process.argv.slice(2);

if (argv.includes('--fail-fast')) {
    process.exitCode = await runFailFast(argv);
} else {
    process.exitCode = await runUnitSuite({
        title: TITLE,
        program: PROGRAM,
        root: APP_ROOT,
        appName: 'ACE_TacPhone_Vehicle',
        modules: MODULES,
    });
}
