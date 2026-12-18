#!/usr/bin/env node
/**
 * Live protocol test suite for the TacPhone Logistics app.
 *
 * Usage (from `websource`, with Arma and the TacPhone web host running):
 *
 *   node ACE_TacPhone_Logistics/test/run-tests.mjs
 *   node ACE_TacPhone_Logistics/test/run-tests.mjs --url wss://localhost:8001/ws
 *   node ACE_TacPhone_Logistics/test/run-tests.mjs --scenario create-request
 *   node ACE_TacPhone_Logistics/test/run-tests.mjs --list
 *
 * The suite talks to the game over the real WebSocket protocol. It does not
 * import app source or patch the game; it is safe to store and rerun.
 *
 * The suite needs EXCLUSIVE access to the shared game's mission state: the
 * setup Debug.Reset wipes the mission-wide queue, role map, id counter and
 * request rooms, and scenarios (initial-state, debug-reset,
 * closed-history-prune) assert that pristine state. Do not run it in
 * parallel with another session or suite driving the same game.
 *
 * Setup (before any scenario): connect, Hello for the identity, acquire the
 * ACE_TacPhone_Logistics.requests interest, then probe Debug.Reset, which
 * doubles as the initial queue reset. A rejected probe (non-debug build or
 * debug mode disabled) fails the suite with an actionable message, like the
 * Messenger suite's __A3_DEBUG__ probe.
 *
 * Adjustments versus plan section 11 — the protocol/debug surface does not
 * provide the exact capability, so the closest verifiable variant is used:
 *
 * - 11.6 "existing: true for the creator": JoinRoom is relayed, so the
 *   server's existing-participant result never reaches the page. The variant
 *   (second-client-join) asserts the chat-state sync includes the room and
 *   the main client receives no Room.Upsert re-broadcast (the
 *   existing-participant branch does not broadcast).
 * - 11.8 "a player-role non-requester gets 'not your request'" and "a worker
 *   can cancel a foreign request": with one real player every request's
 *   requester is the local player and Debug.CreateTestRequest has no uid
 *   override, so neither is reachable. The variant (cancel-request) covers
 *   the worker branch of the owner_or_worker requirement (a worker cancels an
 *   open request); the player-role rejection of the same gating family is
 *   the "workers only" check in set-state.
 */

import {
    DEFAULT_URL,
    WsClient,
    openClient,
} from '../../ACE_TacPhone_Main/test/lib/ws-client.mjs';
import { runSuite } from '../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { ensureLocalCertificate } from '../../ACE_TacPhone_Main/test/lib/certificate.mjs';
import { requireDevServer } from '../../ACE_TacPhone_Main/test/lib/dev-server.mjs';
import {
    armScriptErrorGuard,
    finishScriptErrorGuard,
    reportScriptErrors,
} from '../../ACE_TacPhone_Main/test/lib/script-error-guard.mjs';
import { armPlayerGuard, finishPlayerGuard } from '../../ACE_TacPhone_Main/test/lib/player-guard.mjs';
import { FakePlayers } from '../../MessagingApp/test/lib/fake-players.mjs';
import {
    APP_NAME,
    INTEREST,
    MESSAGING_APP,
    MessagingClientView,
    debugReset,
    setInterest,
} from './lib/logistics-commands.mjs';

import * as initialState from './scenarios/initial-state.test.mjs';
import * as createRequest from './scenarios/create-request.test.mjs';
import * as requestRoom from './scenarios/request-room.test.mjs';
import * as fakeWorkerRoom from './scenarios/fake-worker-room.test.mjs';
import * as setState from './scenarios/set-state.test.mjs';
import * as secondClientJoin from './scenarios/second-client-join.test.mjs';
import * as debugResetScenario from './scenarios/debug-reset.test.mjs';
import * as cancelRequest from './scenarios/cancel-request.test.mjs';
import * as workerRejoin from './scenarios/worker-rejoin.test.mjs';
import * as setroleUnchangedNoop from './scenarios/setrole-unchanged-noop.test.mjs';
import * as stateSnapshotTargeting from './scenarios/state-snapshot-targeting.test.mjs';
import * as closedHistoryPrune from './scenarios/closed-history-prune.test.mjs';
import * as setStateUnchangedNoop from './scenarios/set-state-unchanged-noop.test.mjs';
import * as malformedCreateRequest from './scenarios/malformed-create-request.test.mjs';
import * as createdSanitize from './scenarios/created-sanitize.test.mjs';
import * as malformedRequestId from './scenarios/malformed-request-id.test.mjs';

const ALL_SCENARIOS = [
    initialState,
    createRequest,
    requestRoom,
    fakeWorkerRoom,
    setState,
    secondClientJoin,
    debugResetScenario,
    cancelRequest,
    workerRejoin,
    setroleUnchangedNoop,
    stateSnapshotTargeting,
    closedHistoryPrune,
    setStateUnchangedNoop,
    malformedCreateRequest,
    createdSanitize,
    malformedRequestId,
];

function printHelp() {
    console.log(`TacPhone Logistics live test suite

Usage:
  node ACE_TacPhone_Logistics/test/run-tests.mjs [options]

Options:
  --url <url>          WebSocket URL (default ${DEFAULT_URL})
  --timeout <ms>       Per request/push timeout (default 8000)
  --scenario <name>    Run one or more scenarios (repeat or comma-separate)
  --list               List scenario names and exit
  --verbose            Log requests, replies and pushes
  --help               Show this help

The game must run a __A3_DEBUG__ build with the TacPhone web host on port
8001, the "Allow debug mode" mission setting (ace_tacphone_allowDebug) and
the Messenger app present (every request creates a "Logistics <id>" room).
The runner exports and trusts the local HTTPS certificate automatically and
prints its PEM path; set NODE_EXTRA_CA_CERTS only for manual Node runs.`);
}

function parseArgs(argv) {
    const options = {
        url: DEFAULT_URL,
        timeout: 8000,
        scenarios: [],
        list: false,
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

        if (argument === '--url') {
            options.url = nextValue();
            continue;
        }

        if (argument.startsWith('--url=')) {
            options.url = argument.slice('--url='.length);
            continue;
        }

        if (argument === '--timeout') {
            options.timeout = Number(nextValue());
            continue;
        }

        if (argument.startsWith('--timeout=')) {
            options.timeout = Number(argument.slice('--timeout='.length));
            continue;
        }

        if (argument === '--scenario' || argument === '--only') {
            options.scenarios.push(...nextValue().split(',').map(value => value.trim()));
            continue;
        }

        if (argument.startsWith('--scenario=')) {
            options.scenarios.push(
                ...argument
                    .slice('--scenario='.length)
                    .split(',')
                    .map(value => value.trim()),
            );
            continue;
        }

        throw new Error(`Unknown argument: ${argument}`);
    }

    if (!Number.isFinite(options.timeout) || options.timeout <= 0) {
        throw new Error('--timeout must be a positive number of milliseconds');
    }

    return options;
}

function selectScenarios(requested) {
    if (requested.length === 0) {
        return ALL_SCENARIOS;
    }

    const selected = [];

    for (const name of requested) {
        const match = ALL_SCENARIOS.find(
            scenario =>
                scenario.name === name ||
                `${scenario.name}.test.mjs` === name ||
                scenario.name.replaceAll('-', '') === name.replaceAll('-', ''),
        );

        if (!match) {
            throw new Error(
                `Unknown scenario "${name}". Available: ` +
                    ALL_SCENARIOS.map(scenario => scenario.name).join(', '),
            );
        }

        if (!selected.includes(match)) {
            selected.push(match);
        }
    }

    return selected;
}

function printConnectionHelp(url, error) {
    console.error(`\nCould not connect to ${url}:`);
    console.error(
        (error?.message || String(error))
            .split('\n')
            .map(line => `  ${line}`)
            .join('\n'),
    );
    console.error(`
Prerequisites:
  - Arma 3 is running a mission with the TacPhone add-on loaded.
  - The TacPhone web host is listening on port 8001.
  - The game add-on was built with __A3_DEBUG__ and the "Allow debug mode"
    mission setting is enabled (the Debug.* Logistics commands are gated by
    ace_tacphone_allowDebug).
  - The Messenger app is present: every request creates a "Logistics <id>" room.
  - The runner exports and trusts the local HTTPS certificate automatically and
    prints its PEM path. If you run Node manually, point NODE_EXTRA_CA_CERTS at
    that path; do not disable certificate verification.
  - Use a current Node release: the suite sends the WebSocket Origin header through
    Node's built-in WebSocket init object.`);
}

function printSetupFailure(error) {
    console.error(`\nSuite setup failed:`);
    console.error(
        (error?.message || String(error))
            .split('\n')
            .map(line => `  ${line}`)
            .join('\n'),
    );
    console.error(`
Prerequisites:
  - Arma 3 is running a mission with the TacPhone add-on loaded and a player
    in it (the suite needs the local player identity from Hello).
  - The game add-on was built with __A3_DEBUG__ and the "Allow debug mode"
    mission setting is enabled; the setup probe is a Debug.Reset.
  - The Messenger app is present: every request creates a "Logistics <id>" room.
  - The runner exports and trusts the local HTTPS certificate automatically and
    prints its PEM path; set NODE_EXTRA_CA_CERTS only for manual Node runs.`);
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
            console.log(`${scenario.name.padEnd(24)} ${scenario.description || ''}`);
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

    console.log(`TacPhone Logistics live tests (Node ${process.version})`);
    console.log(`Target: ${options.url}`);

    const client = new WsClient(options.url, {
        app: APP_NAME,
        name: 'main',
        connectTimeout: options.timeout,
        requestTimeout: options.timeout,
        pushTimeout: options.timeout,
        debug: options.verbose,
    });

    let fake;
    let connected = false;
    let interestHeld = false;
    let scriptErrorGuard;
    let playerGuard;

    try {
        await client.open();
        connected = true;

        scriptErrorGuard = await armScriptErrorGuard(client, { timeout: options.timeout });
        if (!scriptErrorGuard.armed) {
            console.log(`Script error guard: not armed (${scriptErrorGuard.reason})`);
        }

        playerGuard = await armPlayerGuard(client, { timeout: options.timeout });
        if (!playerGuard.armed) {
            console.log(`Player guard: not armed (${playerGuard.reason})`);
        }

        const hello = await client.request(
            'Hello',
            { visible: true },
            { app: MESSAGING_APP, timeout: options.timeout },
        );

        if (!hello?.ok || !hello.self?.uid) {
            throw new Error(`Hello did not return a usable identity: ${JSON.stringify(hello)}`);
        }

        const self = hello.self;

        const acquired = await setInterest(client, true);
        if (acquired?.ok !== true) {
            throw new Error(`Could not acquire ${INTEREST}: ${JSON.stringify(acquired)}`);
        }
        interestHeld = true;

        // Fail before any scenario if the game is not a debug build with
        // allowDebug; the probe doubles as the initial queue reset.
        await debugReset(client, options.timeout);

        fake = new FakePlayers(new MessagingClientView(client), { timeout: options.timeout });

        const context = {
            client,
            fake,
            self,
            url: options.url,
            options,
            log: options.verbose
                ? (message) => console.log(`  . ${message}`)
                : undefined,
            openClient: overrides =>
                openClient(options.url, {
                    app: MESSAGING_APP,
                    name: 'secondary',
                    connectTimeout: options.timeout,
                    requestTimeout: options.timeout,
                    pushTimeout: options.timeout,
                    debug: options.verbose,
                    ...overrides,
                }),
        };

        const result = await runSuite(scenarios, context, {
            title: `Logistics live scenarios against ${options.url}`,
        });

        process.exitCode = result.failed > 0 ? 1 : 0;
    } catch (error) {
        if (!connected) {
            printConnectionHelp(options.url, error);
        } else {
            printSetupFailure(error);
        }

        process.exitCode = 1;
    } finally {
        const guardResult = await finishScriptErrorGuard(scriptErrorGuard, { timeout: 5000 });
        await finishPlayerGuard(playerGuard, { timeout: 5000 });

        // Best-effort cleanup: leave the queue empty, the fake players gone
        // and the interest released. Cleanup must not hide the real result.
        // Awaited so the mission server processes the reset (snapshot, blank
        // banner-clear Error and room cleanup) before the client closes; the
        // await resolves on the relay ack, and the reset's pushes leave to
        // the in-game page over its own connection.
        if (connected) {
            await client.request('Debug.Reset', {}, { timeout: 3000 }).catch(() => {});
        }

        if (fake) {
            try {
                await fake.reset();
            } catch {
                // Cleanup must not hide the real result.
            }
        }

        if (interestHeld) {
            await setInterest(client, false).catch(() => {});
        }

        await client.close().catch(() => {});

        if (guardResult?.errors?.length) {
            reportScriptErrors(guardResult.errors);
            process.exitCode = 1;
        }
    }
}

await requireDevServer();
await ensureLocalCertificate();
await main();
