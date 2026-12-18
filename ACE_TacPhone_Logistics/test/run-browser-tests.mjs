#!/usr/bin/env node
/**
 * Playwright UI tests for the TacPhone Logistics app (ACE_TacPhone_Logistics).
 *
 * Usage (from `websource`; NO game, NO web host needed):
 *
 *   node ACE_TacPhone_Logistics/test/run-browser-tests.mjs
 *   node ACE_TacPhone_Logistics/test/run-browser-tests.mjs --list
 *   node ACE_TacPhone_Logistics/test/run-browser-tests.mjs --scenario role-control-sends-setrole
 *   node ACE_TacPhone_Logistics/test/run-browser-tests.mjs --headed --slow
 *
 * Unlike the Messenger/Vehicle/Map browser suites, this one renders the app
 * from a stubbed game (plan section 11 "UI"): an ephemeral Vite dev server
 * (OS-assigned port, shut down in a finally block) serves a test page that
 * installs a deterministic `window.TacPhone` stub, imports the app's real
 * `src/main.tsx` source, and mounts the panel component. Pushes are injected
 * through the app's exported `OnMessageFromGame`; every `networking.Request`
 * the app sends is recorded for assertions.
 *
 *   - role-control-sends-setrole    the role segmented control flips and sends
 *                                   a SetRole request with the new role
 *   - queue-rows-and-badges         queue rows render with state badges and
 *                                   the "Mine" badge for the local uid
 *   - filter-switching              All/Open/Done switching, cancelled under Done
 *   - dialog-send-disabled          send is disabled without a description
 *                                   and/or without a picked location
 *   - dialog-location-pick          the location field is filled from a stubbed
 *                                   pickPosition (marker and position kinds)
 *   - cancel-button-visibility      requester and worker only, hidden on closed
 *                                   requests and for others in player role
 *   - state-control-worker-only     the progress-state control is worker-only
 *   - local-time-rendering          a fixed UTC epoch-seconds string renders as
 *                                   the viewer-local time (Intl-checked)
 *   - detail-back-navigation        the detail back button returns to the queue
 *   - toast-on-own-state-change     a state-change push for an own request
 *                                   toasts; other players' changes do not
 *   - disconnected-reconnect        disconnect shows the banner and blocks new
 *                                   requests; reconnect re-syncs
 *   - player-id-late                the Mine chip and worker role appear when
 *                                   the player uid arrives after mount
 *   - real-identity-shape           ownership matches the player UID, never the
 *                                   session-local player id
 *   - role-changed-reconciles-role  a repeated Role.Changed for the local uid
 *                                   still reconciles the local role
 *   - error-banner                  an Error push shows the dismissible error
 *                                   banner with the localized message; an
 *                                   unmapped string shows the generic text
 *   - open-chat-denied              a denied messenger join shows the
 *                                   JoinDenied alert and skips openRoom
 *   - map-missing-pick              a missing Map app shows the MapMissing
 *                                   alert in the dialog
 *   - send-timeout                  a send without a matching upsert shows
 *                                   the "No response yet" alert after the
 *                                   timeout
 *   - duplicate-description-reject  a rejected create shows the server
 *                                   message in the dialog and only its sent
 *                                   token closes it
 *   - late-upsert-after-timeout     a create upsert after the 10 s timeout
 *                                   still closes the dialog as success
 *                                   (fake clock, no real 10 s wait)
 *   - escape-while-sending          Escape is ignored while a send is in
 *                                   flight; the token-matching upsert closes
 *   - map-focus-reject              a rejecting Map focusMarker does not
 *                                   surface an unhandled page error
 *   - error-banner-in-detail        an Error push shows the dismissible
 *                                   banner in the detail view too
 *   - command-failed-banner         a transport-rejected CancelRequest shows
 *                                   the generic "Could not reach the game"
 *                                   banner
 *   - inputs-disabled-while-sending the dialog inputs are frozen while a
 *                                   send is in flight
 *   - dialog-focus-trap             Tab stays inside the modal sheet and the
 *                                   opener re-gains focus on close
 *   - worker-own-request-no-toast   a worker is not toasted about their own
 *                                   new request
 *   - dialog-server-error-claim     the dialog keeps its claimed error text
 *                                   when a later module error or the blank
 *                                   clear arrives
 *
 * A missing Playwright install, browser channel or vite install is a SKIP,
 * not a failure.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchBrowser } from '../../ACE_TacPhone_Main/test/lib/browser.mjs';
import { requireDevServer } from '../../ACE_TacPhone_Main/test/lib/dev-server.mjs';
import { SkipError } from '../../ACE_TacPhone_Main/test/lib/skip.mjs';

import roleControlSendsSetrole from './scenarios/role-control-sends-setrole.test.mjs';
import queueRowsAndBadges from './scenarios/queue-rows-and-badges.test.mjs';
import filterSwitching from './scenarios/filter-switching.test.mjs';
import dialogSendDisabled from './scenarios/dialog-send-disabled.test.mjs';
import dialogLocationPick from './scenarios/dialog-location-pick.test.mjs';
import cancelButtonVisibility from './scenarios/cancel-button-visibility.test.mjs';
import stateControlWorkerOnly from './scenarios/state-control-worker-only.test.mjs';
import localTimeRendering from './scenarios/local-time-rendering.test.mjs';
import detailBackNavigation from './scenarios/detail-back-navigation.test.mjs';
import toastOnOwnStateChange from './scenarios/toast-on-own-state-change.test.mjs';
import disconnectedReconnect from './scenarios/disconnected-reconnect.test.mjs';
import playerIdLate from './scenarios/player-id-late.test.mjs';
import realIdentityShape from './scenarios/real-identity-shape.test.mjs';
import roleChangedReconcilesRole from './scenarios/role-changed-reconciles-role.test.mjs';
import errorBanner from './scenarios/error-banner.test.mjs';
import openChatDenied from './scenarios/open-chat-denied.test.mjs';
import mapMissingPick from './scenarios/map-missing-pick.test.mjs';
import sendTimeout from './scenarios/send-timeout.test.mjs';
import duplicateDescriptionReject from './scenarios/duplicate-description-reject.test.mjs';
import lateUpsertAfterTimeout from './scenarios/late-upsert-after-timeout.test.mjs';
import escapeWhileSending from './scenarios/escape-while-sending.test.mjs';
import mapFocusReject from './scenarios/map-focus-reject.test.mjs';
import errorBannerInDetail from './scenarios/error-banner-in-detail.test.mjs';
import commandFailedBanner from './scenarios/command-failed-banner.test.mjs';
import inputsDisabledWhileSending from './scenarios/inputs-disabled-while-sending.test.mjs';
import dialogFocusTrap from './scenarios/dialog-focus-trap.test.mjs';
import workerOwnRequestNoToast from './scenarios/worker-own-request-no-toast.test.mjs';
import dialogServerErrorClaim from './scenarios/dialog-server-error-claim.test.mjs';

const ALL_SCENARIOS = [
    roleControlSendsSetrole,
    queueRowsAndBadges,
    filterSwitching,
    dialogSendDisabled,
    dialogLocationPick,
    cancelButtonVisibility,
    stateControlWorkerOnly,
    localTimeRendering,
    detailBackNavigation,
    toastOnOwnStateChange,
    disconnectedReconnect,
    playerIdLate,
    realIdentityShape,
    roleChangedReconcilesRole,
    errorBanner,
    openChatDenied,
    mapMissingPick,
    sendTimeout,
    duplicateDescriptionReject,
    lateUpsertAfterTimeout,
    escapeWhileSending,
    mapFocusReject,
    errorBannerInDetail,
    commandFailedBanner,
    inputsDisabledWhileSending,
    dialogFocusTrap,
    workerOwnRequestNoToast,
    dialogServerErrorClaim,
];

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEBSOURCE_ROOT = path.resolve(APP_ROOT, '..');
const PAGE_URL = '/test/ui.html';

function printHelp() {
    console.log(`TacPhone Logistics Playwright tests (stubbed game: no Arma, no web host)

Usage:
  node ACE_TacPhone_Logistics/test/run-browser-tests.mjs [options]

Options:
  --scenario <name>    Run one or more scenarios (repeat or comma-separate); see --list
  --list               List scenarios and exit
  --headed             Run the browser with a visible window
  --slow               Slow every Playwright action and show the browser (700 ms default)
  --slow-ms <ms>       Slow-motion delay in milliseconds; implies --headed
  --no-browser         Skip the browser scenarios
  --verbose            Log scenario progress
  --help               Show this help

Prerequisites:
  - vite and @vitejs/plugin-react from the workspace (npm install in websource).
  - Playwright with the installed Chrome channel (no browser download); a
    missing install or channel skips the suite.`);
}

function parseArgs(argv) {
    const options = {
        headed: false,
        slow: 0,
        scenarios: [],
        list: false,
        verbose: false,
        noBrowser: false,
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
        } else if (argument === '--no-browser') {
            options.noBrowser = true;
        } else if (argument === '--slow') {
            options.slow = 700;
        } else if (argument === '--slow-ms') {
            options.slow = Number(nextValue());
        } else if (argument.startsWith('--slow=')) {
            options.slow = Number(argument.slice('--slow='.length));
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

    if (!Number.isFinite(options.slow) || options.slow < 0) {
        throw new Error('--slow-ms must be zero or a positive number of milliseconds');
    }

    if (options.slow > 0) {
        // A human is watching: never hide the browser in slow mode.
        options.headed = true;
    }

    return options;
}

function indent(text, prefix = '  ') {
    return String(text).split('\n').map((line) => `${prefix}${line}`).join('\n');
}

/**
 * Starts the ephemeral Vite dev server for the stub page. Port 0 lets the OS
 * assign a free port, so a running dev server can never collide; the caller
 * must `server.close()` in a finally block.
 */
async function startTestServer() {
    let createServer;
    let reactPlugin;

    try {
        ({ createServer } = await import('vite'));
        ({ default: reactPlugin } = await import('@vitejs/plugin-react'));
    } catch (error) {
        throw new SkipError(
            'vite and @vitejs/plugin-react must be installed (npm install in websource) ' +
                `to serve the stub page: ${error?.message || String(error)}`,
        );
    }

    const server = await createServer({
        configFile: false,
        root: APP_ROOT,
        logLevel: 'silent',
        // `mpa` (not `custom`): the dev server only serves .html files when
        // the app type is spa/mpa; `custom` 404s every HTML request. MPA
        // serves each page at its own path without an SPA fallback.
        appType: 'mpa',
        server: {
            host: '127.0.0.1',
            port: 0,
            strictPort: true,
            hmr: false,
            watch: null,
            fs: { allow: [WEBSOURCE_ROOT] },
        },
        optimizeDeps: {
            force: true,
            include: ['react', 'react-dom/client', 'react/jsx-runtime'],
        },
        // JSX/TSX transform for the app source; CSS modules work out of the box.
        plugins: [reactPlugin()],
    });

    await server.listen();

    const port = server.httpServer?.address()?.port;
    if (!port) {
        await server.close().catch(() => {});
        throw new Error('The Vite test server did not get a port');
    }

    return { server, pageUrl: `http://localhost:${port}${PAGE_URL}` };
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
            console.log(`${scenario.name.padEnd(28)} ${scenario.description || ''}`);
        }
        return;
    }

    if (options.noBrowser) {
        console.log('SKIP TacPhone Logistics Playwright tests (--no-browser)');
        return;
    }

    let scenarios = ALL_SCENARIOS;

    if (options.scenarios.length > 0) {
        scenarios = ALL_SCENARIOS.filter((scenario) => (
            options.scenarios.some((name) => (
                scenario.name === name ||
                `${scenario.name}.test.mjs` === name ||
                scenario.name.replaceAll('-', '') === name.replaceAll('-', '')
            ))
        ));

        const unknown = options.scenarios.filter(
            (name) => !scenarios.some((scenario) => scenario.name === name),
        );

        if (unknown.length > 0) {
            console.error(`Unknown scenario(s): ${unknown.join(', ')}`);
            console.error(`Available: ${ALL_SCENARIOS.map((scenario) => scenario.name).join(', ')}`);
            process.exitCode = 2;
            return;
        }
    }

    console.log(`TacPhone Logistics Playwright tests (Node ${process.version}, stubbed game)`);

    await requireDevServer();

    if (options.slow > 0) {
        console.log(`Slow mode: ${options.slow} ms per Playwright action, browser visible`);
    }

    // The browser is probed once up front so a missing install/channel skips
    // the whole suite instead of failing it.
    let browser;
    try {
        browser = await launchBrowser({ headed: options.headed === true, slowMo: options.slow });
    } catch (error) {
        if (error instanceof SkipError) {
            console.log(`SKIP TacPhone Logistics Playwright tests: ${error.message}`);
            return;
        }
        throw error;
    }

    let serverHandle;
    let pageUrl;
    let passed = 0;
    let failed = 0;
    let skipped = 0;

    try {
        ({ server: serverHandle, pageUrl } = await startTestServer());
        console.log(`Stub page: ${pageUrl}`);

        const log = options.verbose ? (message) => console.log(`  . ${message}`) : undefined;

        for (const scenario of scenarios) {
            const startedAt = Date.now();

            try {
                await scenario.run({
                    pageUrl,
                    options,
                    log,
                    browser,
                });
                passed += 1;
                console.log(`PASS ${scenario.name} (${Date.now() - startedAt} ms)`);
            } catch (error) {
                if (error instanceof SkipError) {
                    skipped += 1;
                    console.log(`SKIP ${scenario.name}: ${error.message}`);
                } else {
                    failed += 1;
                    console.log(`FAIL ${scenario.name} (${Date.now() - startedAt} ms)`);
                    console.error(indent(error?.stack || String(error)));
                }
            }
        }

        console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped, ${scenarios.length} total`);
        process.exitCode = failed > 0 ? 1 : 0;
    } catch (error) {
        // startTestServer() throws SkipError when vite is missing; report it
        // as a suite-level SKIP like the browser probe, not an uncaught crash.
        if (error instanceof SkipError) {
            console.log(`SKIP TacPhone Logistics Playwright tests: ${error.message}`);
            return;
        }
        throw error;
    } finally {
        await browser.close().catch(() => {});
        if (serverHandle) {
            await serverHandle.close().catch(() => {});
        }
    }
}

await main();
