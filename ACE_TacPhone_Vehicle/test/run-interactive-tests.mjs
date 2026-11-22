#!/usr/bin/env node
/**
 * Opt-in interactive Air HUD test runner.
 *
 * The Air HUD cannot be assumed in CI, so the in-flight behaviour is a
 * separate, explicitly opt-in suite that is **never** part of `test:all`,
 * `test:unit` or any default listing. Both an environment variable and an
 * explicit flag are required:
 *
 *   $env:TACPHONE_VEHICLE_INTERACTIVE = '1'
 *   npm run test:vehicle-interactive -- --opt-in
 *
 * Without both the runner prints the instructions and exits 0, so a generic
 * invocation can never block on a human.
 *
 * What the human must do (printed at run time): get into a helicopter as
 * pilot, start the engine, then fly along as the checks happen:
 *   1. the HUD receives the live 20 Hz state stream,
 *   2. the heading follows the human turning the nose (>= 15 deg),
 *   3. the altitude and speed values are visible,
 *   4. the hover condition is observed (airborne below 3 m/s).
 *
 * Only DOM-visible values (data attributes, falling back to the public
 * `vehicle` inter-app service) are read; the canvas is never inspected
 * pixel-wise. The browser is always visible; `--slow` / `--slow-ms` work
 * like in the other suites.
 */

import { createInterface } from 'node:readline/promises';

import { DEFAULT_PAGE_URL, browserChannel } from '../../ACE_TacPhone_Main/test/lib/browser.mjs';
import { assert, equal } from '../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { SkipError, skip } from '../../ACE_TacPhone_Main/test/lib/skip.mjs';
import { launchHostPage, openAppThroughChooser } from '../../ACE_TacPhone_Main/test/lib/host-page.mjs';
import {
    armScriptErrorGuard,
    finishScriptErrorGuard,
    openGuardClient,
    reportScriptErrors,
} from '../../ACE_TacPhone_Main/test/lib/script-error-guard.mjs';
import { armPlayerGuard, finishPlayerGuard } from '../../ACE_TacPhone_Main/test/lib/player-guard.mjs';

const VEHICLE_APP = 'ACE_TacPhone_Vehicle';
const VEHICLE_HUD_PANEL_ID = 'ACE_TacPhone_Vehicle_Hud';
const TILE_TITLE = 'Vehicle';

const ALL_SCENARIOS = [{
    name: 'vehicle-interactive',
    kind: 'interactive',
    description: 'Human in a helicopter: live stream, turning heading, altitude/speed values, hover condition',
}];
/** Environment variable that opts in; the `--opt-in` flag must be passed as well. */
const OPT_IN_ENV = 'TACPHONE_VEHICLE_INTERACTIVE';

/** Generous human-paced budgets. */
const STREAM_WAIT_MS = 120000;
const TURN_WAIT_MS = 60000;
const HOVER_WAIT_MS = 30000;
const POLL_MS = 500;
/** The heading must move by this much (wrap-aware) to count as a turn. */
const MIN_TURN_DEG = 15;
/** The hover condition: airborne below this speed (m/s). */
const HOVER_SPEED_MS = 3;

function printHelp() {
    console.log(`TacPhone Vehicle interactive Air HUD tests (opt-in)

Usage:
  node ACE_TacPhone_Vehicle/test/run-interactive-tests.mjs [options]

Options:
  --opt-in             Confirm that a human is watching the game
  --page-url <url>     Host page URL (default ${DEFAULT_PAGE_URL})
  --slow               Slow every Playwright action (700 ms default)
  --slow-ms <ms>       Slow-motion delay in milliseconds
  --list               List scenario names and exit (no opt-in needed)
  --verbose            Log scenario progress
  --help               Show this help

Opt-in:
  BOTH are required: $env:${OPT_IN_ENV} = '1' and --opt-in.
  This suite is not part of 'npm run test:all' or 'npm run test:unit'.

Prerequisites:
  - Arma 3 is running a mission with a helicopter and the current TacPhone
    PBO loaded, with the web host up.
  - The TacPhone host page is reachable (TACPHONE_TEST_URL or --page-url).
  - Playwright with an installed Chrome channel.
  - A human who can fly the helicopter: pilot seat, engine start, hover, turn.`);
}

function parseArgs(argv) {
    const options = {
        pageUrl: process.env.TACPHONE_TEST_URL || DEFAULT_PAGE_URL,
        slow: 0,
        verbose: false,
        optIn: false,
        list: false,
        help: false,
    };

    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];

        const nextValue = () => {
            index += 1;
            if (index >= argv.length) {
                throw new Error(`Missing value after ${argument}`);
            }
            return argv[index];
        };

        if (argument === '--help' || argument === '-h') {
            options.help = true;
        } else if (argument === '--list') {
            options.list = true;
        } else if (argument === '--opt-in') {
            options.optIn = true;
        } else if (argument === '--verbose') {
            options.verbose = true;
        } else if (argument === '--slow') {
            options.slow = 700;
        } else if (argument === '--slow-ms') {
            options.slow = Number(nextValue());
        } else if (argument.startsWith('--slow=')) {
            options.slow = Number(argument.slice('--slow='.length));
        } else if (argument === '--headed') {
            // Implied: the human must see the phone.
        } else if (argument === '--page-url') {
            options.pageUrl = nextValue();
        } else if (argument.startsWith('--page-url=')) {
            options.pageUrl = argument.slice('--page-url='.length);
        } else {
            throw new Error(`Unknown argument: ${argument}`);
        }
    }

    if (!Number.isFinite(options.slow) || options.slow < 0) {
        throw new Error('--slow-ms must be zero or a positive number of milliseconds');
    }

    return options;
}

/** True when the human opted in through the environment AND the flag. */
function hasOptIn(options) {
    const value = String(process.env[OPT_IN_ENV] ?? '').trim();
    return options.optIn && value === '1';
}

function printOptInHelp() {
    console.log('TacPhone Vehicle interactive Air HUD tests');
    console.log('');
    console.log('This suite needs a human in the game and is opt-in only:');
    console.log('  1. Start Arma 3 with a helicopter, the current TacPhone PBO and the web host.');
    console.log('  2. Get into the helicopter as pilot and start the engine.');
    console.log('  3. Keep the browser window in front of you; you will be asked to');
    console.log('     turn the nose and to hover while the checks run.');
    console.log('');
    console.log('Then run (both the variable and the flag are required):');
    console.log(`  $env:${OPT_IN_ENV} = '1'; npm run test:vehicle-interactive -- --opt-in`);
    console.log('');
    console.log('SKIP vehicle-interactive: opt-in required');
}

function indent(text, prefix = '  ') {
    return String(text).split('\n').map((line) => `${prefix}${line}`).join('\n');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wrap-aware distance between two headings in degrees. */
function headingDelta(left, right) {
    return Math.abs(((right - left + 540) % 360) - 180);
}

/**
 * Reads one HUD sample from the page: DOM data attributes first, then the
 * public `vehicle` inter-app service. Never touches the canvas.
 */
async function readHudValues(page) {
    return page.evaluate(() => {
        const pick = (selector) => {
            const element = document.querySelector(selector);
            if (!element) {
                return '';
            }
            return String(element.getAttribute('data-value') ?? element.textContent ?? '').trim();
        };

        const api = window.TacPhone?.interApp?.list?.('vehicle')?.[0]?.api;
        const snapshot = api?.getSnapshot?.();
        const state = snapshot?.state;

        let speedMs = null;

        if (Array.isArray(state?.velocityMS)) {
            const magnitude = Math.hypot(state.velocityMS[0], state.velocityMS[1], state.velocityMS[2]);
            if (Number.isFinite(magnitude)) {
                speedMs = magnitude;
            }
        }

        return {
            inVehicle: snapshot?.inVehicle === true,
            heading: pick('[data-hud-heading]'),
            altitude: pick('[data-hud-altitude]'),
            speed: pick('[data-hud-speed]'),
            dir: typeof state?.dir === 'number' ? state.dir : null,
            onGround: typeof state?.onGround === 'boolean' ? state.onGround : null,
            altBaro: typeof state?.altBaro === 'number' ? state.altBaro : null,
            speedMs,
        };
    });
}

/** Opens the Air HUD panel: the panel's "Open HUD" button, else the API. */
async function openHudPanel(page) {
    const button = page.getByRole('button', { name: 'Open HUD' });

    if (await button.count() > 0) {
        await button.first().click();
        return;
    }

    await page.evaluate(
        (id) => window.TacPhone.panels.open(id, { placement: 'float' }),
        VEHICLE_HUD_PANEL_ID,
    );
}

async function runInteractive({ pageUrl, slow, log }) {
    const input = createInterface({ input: process.stdin });
    const output = process.stdout;

    try {
        output.write('\nBefore starting: the player must be able to get into a helicopter as pilot.');
        output.write('\nPress ENTER when the setup is done...');
        await input.question('');

        let launched;

        try {
            launched = await launchHostPage({
                pageUrl,
                headed: true,
                slowMo: slow,
            });
        } catch (error) {
            skip(`could not open the host page at ${pageUrl}: ${error?.message || error}`);
        }

        const { browser, page, consoleErrors } = launched;

        try {
            await openAppThroughChooser(page, VEHICLE_APP, { tileTitle: TILE_TITLE });
            await openHudPanel(page);
            log?.('The Vehicle panel and the Air HUD are open');

            // ---- check 1: the live 20 Hz state stream arrives ------------
            const streamReady = await page
                .waitForFunction(
                    () => {
                        const snapshot = window.TacPhone?.interApp?.list?.('vehicle')?.[0]?.api?.getSnapshot?.();
                        return Boolean(snapshot?.inVehicle && snapshot?.state);
                    },
                    null,
                    { timeout: STREAM_WAIT_MS, polling: POLL_MS },
                )
                .then(() => true)
                .catch(() => false);

            if (!streamReady) {
                const onFoot = await page.evaluate(() => {
                    const snapshot = window.TacPhone?.interApp?.list?.('vehicle')?.[0]?.api?.getSnapshot?.();
                    return snapshot ? snapshot.inVehicle !== true : true;
                }).catch(() => true);

                skip(onFoot
                    ? 'the player never got into a vehicle; the interactive check needs a helicopter as pilot'
                    : 'no Vehicle.State stream arrived within 120 s; the interactive check needs a live stream');
            }

            log?.('The HUD is fed by the live 20 Hz state stream');

            // ---- check 2: the heading follows a human turn ---------------
            const baseline = await readHudValues(page);

            if (baseline.dir === null) {
                throw new Error('the state stream carries no heading (dir); the HUD cannot track a turn');
            }

            output.write(`\nCheck: heading is ${baseline.dir.toFixed(0)} deg. Turn the nose slowly left and right...`);
            const turnDeadline = Date.now() + TURN_WAIT_MS;
            let turned = false;

            while (Date.now() < turnDeadline && !turned) {
                await sleep(POLL_MS);
                const current = await readHudValues(page);

                if (current.dir !== null && headingDelta(baseline.dir, current.dir) >= MIN_TURN_DEG) {
                    turned = true;
                    log?.(`Heading moved from ${baseline.dir.toFixed(0)} to ${current.dir.toFixed(0)} deg`);
                }
            }

            assert(turned, `the heading did not move by ${MIN_TURN_DEG} deg within ${TURN_WAIT_MS} ms (keep turning the nose)`);

            // ---- check 3: altitude and speed values are visible ----------
            const values = await readHudValues(page);
            const headingValue = values.heading || (values.dir !== null ? String(values.dir) : '');
            const altitudeValue = values.altitude || (values.altBaro !== null ? String(values.altBaro) : '');
            const speedValue = values.speed || (values.speedMs !== null ? values.speedMs.toFixed(1) : '');

            assert(headingValue !== '', 'the HUD shows no heading value (no DOM data attribute and no service dir)');
            assert(altitudeValue !== '', 'the HUD shows no altitude value (no DOM data attribute and no service altBaro)');
            assert(speedValue !== '', 'the HUD shows no speed value (no DOM data attribute and no service velocityMS)');
            log?.(`Visible values - heading ${headingValue}, altitude ${altitudeValue}, speed ${speedValue}`);

            // ---- check 4: the hover condition is observed ----------------
            output.write('\nCheck: lift off and hover when you can...');
            const hoverDeadline = Date.now() + HOVER_WAIT_MS;
            let hovering = false;

            while (Date.now() < hoverDeadline && !hovering) {
                await sleep(POLL_MS);
                const current = await readHudValues(page);
                hovering = current.onGround === false && current.speedMs !== null && current.speedMs < HOVER_SPEED_MS;
            }

            assert(
                hovering,
                `the hover condition (airborne below ${HOVER_SPEED_MS} m/s) was not observed within ${HOVER_WAIT_MS} ms`,
            );
            log?.('The hover condition was observed');

            equal(
                consoleErrors.length,
                0,
                `the page raised uncaught errors: ${consoleErrors.join(' | ')}`,
            );
        } finally {
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    } finally {
        input.close();
    }
}

async function main() {
    let options;

    try {
        options = parseArgs(process.argv.slice(2));
    } catch (error) {
        console.error(error.message);
        printHelp();
        process.exitCode = 2;
        return;
    }

    if (options.help) {
        printHelp();
        return;
    }

    if (options.list) {
        for (const scenario of ALL_SCENARIOS) {
            console.log(`${scenario.name.padEnd(22)} ${scenario.kind.padEnd(12)} ${scenario.description || ''}`);
        }
        return;
    }

    if (!hasOptIn(options)) {
        printHelp();
        printOptInHelp();
        process.exitCode = 0;
        return;
    }

    console.log(`TacPhone Vehicle interactive Air HUD tests (Node ${process.version})`);
    console.log(`Page: ${options.pageUrl} (browser channel: ${browserChannel()}, visible window)`);

    if (options.slow > 0) {
        console.log(`Slow mode: ${options.slow} ms per Playwright action`);
    }

    const log = options.verbose ? (message) => console.log(`  . ${message}`) : undefined;

    const guardClient = await openGuardClient();
    const scriptErrorGuard = guardClient
        ? await armScriptErrorGuard(guardClient)
        : null;
    if (scriptErrorGuard && !scriptErrorGuard.armed) {
        console.log(`Script error guard: not armed (${scriptErrorGuard.reason})`);
    }
    const playerGuard = guardClient
        ? await armPlayerGuard(guardClient)
        : null;
    if (playerGuard && !playerGuard.armed) {
        console.log(`Player guard: not armed (${playerGuard.reason})`);
    }

    try {
        await runInteractive({ pageUrl: options.pageUrl, slow: options.slow, log });
        console.log('\nPASS vehicle-interactive');
    } catch (error) {
        if (error instanceof SkipError) {
            console.log(`SKIP vehicle-interactive: ${error.message}`);
        } else {
            console.error('\nFAIL vehicle-interactive:');
            console.error(indent(error?.stack || String(error)));
            process.exitCode = 1;
        }
    } finally {
        const guardResult = await finishScriptErrorGuard(scriptErrorGuard, { timeout: 5000 });
        await finishPlayerGuard(playerGuard, { timeout: 5000 });
        await guardClient?.close().catch(() => {});

        if (guardResult?.errors?.length) {
            reportScriptErrors(guardResult.errors);
            process.exitCode = 1;
        }
    }
}

await main();
