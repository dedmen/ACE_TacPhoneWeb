#!/usr/bin/env node
/**
 * Runtime tests for the TacPhone Radio app (ACE_TacPhone_Radio).
 *
 * Usage (from `websource`):
 *
 *   node ACE_TacPhone_Radio/test/run-tests.mjs
 *   node ACE_TacPhone_Radio/test/run-tests.mjs --list
 *   node ACE_TacPhone_Radio/test/run-tests.mjs --scenario radio-protocol
 *   node ACE_TacPhone_Radio/test/run-tests.mjs --scenario radio-ui --headed
 *
 * Two kinds of scenario:
 *   - `node`    talks to the game over the real WebSocket protocol.
 *   - `browser` drives the TacPhone host page with Playwright (installed Chrome
 *               channel). A missing Playwright install or browser is a SKIP.
 *
 * The suite never imports app or SQF source; it drives the game only through
 * the public protocol and the debug hooks, which do mutate the test player's
 * radio state (the write scenarios restore their settings where possible).
 *
 * The opt-in TFAR tier (a human in the game) is a separate runner:
 * `ACE_TacPhone_Radio/test/run-interactive-tests.mjs`.
 */

import { DEFAULT_PAGE_URL, browserChannel } from '../../ACE_TacPhone_Main/test/lib/browser.mjs';
import { DEFAULT_URL, WsClient } from '../../ACE_TacPhone_Main/test/lib/ws-client.mjs';
import { SkipError } from '../../ACE_TacPhone_Main/test/lib/skip.mjs';
import { ensureLocalCertificate } from '../../ACE_TacPhone_Main/test/lib/certificate.mjs';
import { requireDevServer } from '../../ACE_TacPhone_Main/test/lib/dev-server.mjs';
import {
    armScriptErrorGuard,
    finishScriptErrorGuard,
    openGuardClient,
    reportScriptErrors,
} from '../../ACE_TacPhone_Main/test/lib/script-error-guard.mjs';
import { armPlayerGuard, finishPlayerGuard } from '../../ACE_TacPhone_Main/test/lib/player-guard.mjs';

import * as radioProtocol from './scenarios/radio-protocol.test.mjs';
import * as radioTransmit from './scenarios/radio-transmit.test.mjs';
import * as radioUi from './scenarios/radio-ui.test.mjs';
import * as radioFrequencyShare from './scenarios/radio-frequency-share.test.mjs';

const ALL_SCENARIOS = [
    radioProtocol,
    radioTransmit,
    radioUi,
    radioFrequencyShare,
];

function printHelp() {
    console.log(`TacPhone Radio runtime tests

Usage:
  node ACE_TacPhone_Radio/test/run-tests.mjs [options]

Options:
  --url <url>          Game WebSocket URL (default ${DEFAULT_URL})
  --page-url <url>     Host page URL (default ${DEFAULT_PAGE_URL})
  --timeout <ms>       Per request/reply timeout (default 8000)
  --scenario <name>    Run one or more scenarios (repeat or comma-separate)
  --list               List scenario names and exit
  --headed             Run the browser scenarios with a visible window
  --slow               Slow every Playwright action and show the browser (700 ms default)
  --slow-ms <ms>       Slow-motion delay in milliseconds; implies --slow and --headed
  --no-browser         Run only the Node scenarios
  --no-node            Run only the browser scenarios
  --verbose            Log requests, replies and scenario progress
  --help               Show this help

Prerequisites:
  - Arma 3 is running a MULTIPLAYER mission with the current TacPhone PBO
    loaded: TFAR has no usable radios in singleplayer, and the write/transmit
    checks skip without them.
  - The TacPhone web host is listening on ${DEFAULT_URL}.
  - Browser scenarios: the TacPhone host page is reachable (TACPHONE_TEST_URL
    or --page-url) and Playwright with an installed Chrome channel, or set
    TACPHONE_TEST_BROWSER=firefox after npx playwright install firefox.
  - The Node client exports and trusts the local HTTPS certificate automatically
    and prints its PEM path. Set NODE_EXTRA_CA_CERTS only for manual Node runs;
    never disable certificate verification.
  - The write and transmit checks need TFAR with at least one radio; they stop
    cleanly without it. TFAR only provides usable radios in multiplayer: run a
    multiplayer mission (listen server or JIP), not singleplayer — in SP the
    checks find no radios and skip.
  - radio-frequency-share needs a game built with __A3_DEBUG__; it skips
    cleanly without it.
  - The opt-in TFAR tier is separate: npm run test:radio-interactive.`);
}

function parseArgs(argv) {
    const options = {
        url: DEFAULT_URL,
        pageUrl: process.env.TACPHONE_TEST_URL || DEFAULT_PAGE_URL,
        timeout: 8000,
        scenarios: [],
        list: false,
        headed: false,
        slow: 0,
        noBrowser: false,
        noNode: false,
        verbose: false,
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
        } else if (argument === '--verbose') {
            options.verbose = true;
        } else if (argument === '--headed') {
            options.headed = true;
        } else if (argument === '--slow') {
            options.slow = 700;
        } else if (argument === '--slow-ms') {
            options.slow = Number(nextValue());
        } else if (argument.startsWith('--slow=')) {
            options.slow = Number(argument.slice('--slow='.length));
        } else if (argument === '--no-browser') {
            options.noBrowser = true;
        } else if (argument === '--no-node') {
            options.noNode = true;
        } else if (argument === '--url') {
            options.url = nextValue();
        } else if (argument.startsWith('--url=')) {
            options.url = argument.slice('--url='.length);
        } else if (argument === '--page-url') {
            options.pageUrl = nextValue();
        } else if (argument.startsWith('--page-url=')) {
            options.pageUrl = argument.slice('--page-url='.length);
        } else if (argument === '--timeout') {
            options.timeout = Number(nextValue());
        } else if (argument.startsWith('--timeout=')) {
            options.timeout = Number(argument.slice('--timeout='.length));
        } else if (argument === '--scenario' || argument === '--only') {
            options.scenarios.push(...nextValue().split(',').map((value) => value.trim()));
        } else if (argument.startsWith('--scenario=')) {
            options.scenarios.push(
                ...argument.slice('--scenario='.length).split(',').map((value) => value.trim()),
            );
        } else {
            throw new Error(`Unknown argument: ${argument}`);
        }
    }

    if (!Number.isFinite(options.timeout) || options.timeout <= 0) {
        throw new Error('--timeout must be a positive number of milliseconds');
    }

    if (!Number.isFinite(options.slow) || options.slow < 0) {
        throw new Error('--slow-ms must be zero or a positive number of milliseconds');
    }

    if (options.slow > 0) {
        // A human is watching: never hide the browser in slow mode.
        options.headed = true;
    }

    return options;
}

function selectScenarios(requested) {
    if (requested.length === 0) {
        return ALL_SCENARIOS;
    }

    const selected = [];

    for (const requestedName of requested) {
        const match = ALL_SCENARIOS.find(
            (scenario) =>
                scenario.name === requestedName ||
                `${scenario.name}.test.mjs` === requestedName ||
                scenario.name.replaceAll('-', '') === requestedName.replaceAll('-', ''),
        );

        if (!match) {
            throw new Error(
                `Unknown scenario "${requestedName}". Available: ` +
                    ALL_SCENARIOS.map((scenario) => scenario.name).join(', '),
            );
        }

        if (!selected.includes(match)) {
            selected.push(match);
        }
    }

    return selected;
}

function indent(text, prefix = '  ') {
    return String(text).split('\n').map((line) => `${prefix}${line}`).join('\n');
}

function printConnectionHelp(url, error) {
    console.error(`\nCould not connect to ${url}:`);
    console.error(indent(error?.message || String(error)));
    console.error(`
Prerequisites:
  - Arma 3 is running a mission with the current TacPhone PBO loaded.
  - The TacPhone web host is listening on port 8001.
  - The runner exports and trusts the local HTTPS certificate automatically; the
    PEM path is printed at startup (use it for NODE_EXTRA_CA_CERTS on manual runs).`);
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
            console.log(`${scenario.name.padEnd(22)} ${scenario.kind.padEnd(8)} ${scenario.description || ''}`);
        }
        return;
    }

    let scenarios;

    try {
        scenarios = selectScenarios(options.scenarios);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 2;
        return;
    }

    if (options.noBrowser) {
        scenarios = scenarios.filter((scenario) => scenario.kind !== 'browser');
    }
    if (options.noNode) {
        scenarios = scenarios.filter((scenario) => scenario.kind !== 'node');
    }

    console.log(`TacPhone Radio runtime tests (Node ${process.version})`);
    console.log(`Game: ${options.url}`);
    console.log(`Page: ${options.pageUrl} (browser channel: ${browserChannel()})`);

    if (options.slow > 0) {
        console.log(`Slow mode: ${options.slow} ms per Playwright action, browser visible`);
    }

    const log = options.verbose ? (message) => console.log(`  . ${message}`) : undefined;

    let client;
    let connected = false;
    let guardClient = null;
    let scriptErrorGuard;
    let playerGuard;

    try {
        if (scenarios.some((scenario) => scenario.kind === 'node')) {
            client = new WsClient(options.url, {
                // Radio requests use the app name; `main` is only used for probes.
                app: 'ACE_TacPhone_Radio',
                name: 'radio-tests',
                connectTimeout: options.timeout,
                requestTimeout: options.timeout,
                pushTimeout: options.timeout,
                debug: options.verbose,
            });

            await client.open();
            connected = true;

            const info = await client.request('GetGameInfo', {}, { app: 'main', timeout: options.timeout });
            console.log(
                `Game: ${info?.terrainName ?? '?'} / ${info?.missionName ?? '?'} ` +
                    `(version ${info?.gameVersion ?? '?'}, debug ${info?.debug === true})`,
            );
        }

        // The guard rides the suite client, or a dedicated one for
        // browser-only runs where no client was opened.
        guardClient = client ?? await openGuardClient(options.url, { timeout: options.timeout });
        scriptErrorGuard = guardClient
            ? await armScriptErrorGuard(guardClient, { timeout: options.timeout })
            : null;
        if (scriptErrorGuard && !scriptErrorGuard.armed) {
            console.log(`Script error guard: not armed (${scriptErrorGuard.reason})`);
        }
        playerGuard = guardClient
            ? await armPlayerGuard(guardClient, { timeout: options.timeout })
            : null;
        if (playerGuard && !playerGuard.armed) {
            console.log(`Player guard: not armed (${playerGuard.reason})`);
        }

        const results = [];

        for (const scenario of scenarios) {
            const startedAt = Date.now();

            try {
                await scenario.run({
                    client,
                    url: options.url,
                    pageUrl: options.pageUrl,
                    options,
                    log,
                });
                results.push({ name: scenario.name, status: 'pass' });
                console.log(`PASS ${scenario.name} (${Date.now() - startedAt} ms)`);
            } catch (error) {
                if (error instanceof SkipError) {
                    results.push({ name: scenario.name, status: 'skip', error });
                    console.log(`SKIP ${scenario.name}: ${error.message}`);
                } else {
                    results.push({ name: scenario.name, status: 'fail', error });
                    console.log(`FAIL ${scenario.name} (${Date.now() - startedAt} ms)`);
                    console.error(indent(error?.stack || String(error)));
                }
            }
        }

        const passed = results.filter((result) => result.status === 'pass').length;
        const failed = results.filter((result) => result.status === 'fail').length;
        const skipped = results.filter((result) => result.status === 'skip').length;

        console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped, ${results.length} total`);
        process.exitCode = failed > 0 ? 1 : 0;
    } catch (error) {
        if (!connected && error instanceof SkipError) {
            console.log(`SKIP ${error.message}`);
            process.exitCode = 0;
        } else if (!connected) {
            printConnectionHelp(options.url, error);
            process.exitCode = 1;
        } else {
            console.error('\nSuite setup failed:');
            console.error(indent(error?.stack || String(error)));
            process.exitCode = 1;
        }
    } finally {
        const guardResult = await finishScriptErrorGuard(scriptErrorGuard, { timeout: 5000 });
        await finishPlayerGuard(playerGuard, { timeout: 5000 });

        if (guardClient && guardClient !== client) {
            await guardClient.close().catch(() => {});
        }
        await client?.close().catch(() => {});

        if (guardResult?.errors?.length) {
            reportScriptErrors(guardResult.errors);
            process.exitCode = 1;
        }
    }
}

await requireDevServer();
await ensureLocalCertificate();
await main();
