#!/usr/bin/env node
/**
 * Opt-in interactive Radio test runner.
 *
 * TFAR cannot be assumed in CI, so the TFAR-dependent behaviour is a separate,
 * explicitly opt-in suite that is **never** part of `test:all`, `test:radio`
 * or any default listing. Both an environment variable and an explicit flag
 * are required:
 *
 *   $env:TACPHONE_RADIO_INTERACTIVE = '1'
 *   npm run test:radio-interactive -- --opt-in
 *
 * Without both the runner prints the instructions and exits 2, so a generic
 * invocation can never block on a human.
 *
 * What the human must do (printed at run time): put a TFAR SR handheld and an
 * LR backpack on, set the SR radio to channel 3, note the frequency, then
 * confirm the checks as they happen:
 *   1. the panel lists both radios (SR and LR),
 *   2. a `SetChannel` from the web changes the in-game radio,
 *   3. a `Transmit` from the panel is audible on the second radio,
 *   4. closing the panel stops the transmission (the game watchdog is the
 *      backstop; the budget is the 6 s SQF keepalive timeout).
 *
 * The browser is always visible (`--headed` is implied); `--slow` /
 * `--slow-ms` work like in the other suites.
 */

import { createInterface } from 'node:readline/promises';

import { DEFAULT_PAGE_URL, browserChannel } from '../../ACE_TacPhone_Main/test/lib/browser.mjs';
import { requireDevServer } from '../../ACE_TacPhone_Main/test/lib/dev-server.mjs';
import { assert, equal } from '../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { SkipError } from '../../ACE_TacPhone_Main/test/lib/skip.mjs';
import {
    armScriptErrorGuard,
    finishScriptErrorGuard,
    openGuardClient,
    reportScriptErrors,
} from '../../ACE_TacPhone_Main/test/lib/script-error-guard.mjs';
import { armPlayerGuard, finishPlayerGuard } from '../../ACE_TacPhone_Main/test/lib/player-guard.mjs';
import {
    closePanelTab,
    getRadioTestState,
    openRadioPage,
    radioSendKey,
    radioTileTitle,
    waitForDataPtt,
} from './lib/radio-page.mjs';

const ALL_SCENARIOS = [{
    name: 'radio-interactive',
    kind: 'interactive',
    description: 'Human in the game: both radios listed, web SetChannel in game, audible transmit, close stops it',
}];
/** Environment variable that opts in; the `--opt-in` flag must be passed as well. */
const OPT_IN_ENV = 'TACPHONE_RADIO_INTERACTIVE';

function printHelp() {
    console.log(`TacPhone Radio interactive TFAR tests (opt-in)

Usage:
  node ACE_TacPhone_Radio/test/run-interactive-tests.mjs [options]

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
  This suite is not part of 'npm run test:radio' or 'npm run test:all'.

Prerequisites:
  - Arma 3 is running with the current TacPhone PBO loaded, TFAR installed
    and the web host up.
  - The TacPhone host page is reachable (TACPHONE_TEST_URL or --page-url).
  - Playwright with an installed Chrome channel.
  - A human who can equip radios and listen to a second radio in game.`);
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
    console.log('TacPhone Radio interactive TFAR tests');
    console.log('');
    console.log('This suite needs a human in the game and is opt-in only:');
    console.log('  1. Start Arma 3 with TFAR, the current TacPhone PBO and the web host.');
    console.log('  2. Put a TFAR SR handheld and an LR backpack on.');
    console.log('  3. Set the SR radio to channel 3 and note its frequency.');
    console.log('  4. Keep a second radio (or a teammate) ready to listen.');
    console.log('');
    console.log('Then run (both the variable and the flag are required):');
    console.log(`  $env:${OPT_IN_ENV} = '1'; npm run test:radio-interactive -- --opt-in`);
    console.log('');
    console.log('SKIP radio-interactive: opt-in required');
}

/** Asks the human a yes/no question; ENTER counts as yes. */
async function askYesNo(question, input, output) {
    output.write(`${question} [ENTER = yes] `);
    const answer = (await input.question('')).trim().toLowerCase();
    return answer === '' || answer === 'y' || answer === 'yes';
}

function indent(text, prefix = '  ') {
    return String(text).split('\n').map((line) => `${prefix}${line}`).join('\n');
}

async function runInteractive({ pageUrl, slow, log }) {
    const input = createInterface({ input: process.stdin });
    const output = process.stdout;

    try {
        output.write('\nBefore starting: the SR radio must be on channel 3, the LR backpack equipped.\n');
        output.write('Press ENTER when the setup is done...');
        await input.question('');

        const { browser, page, consoleErrors } = await openRadioPage({
            pageUrl,
            headed: true,
            slowMo: slow,
            log,
        });

        try {
            const attributes = await waitForDataPtt(page, null, 30000);
            equal(attributes.tfar, 'ready', 'The panel needs a usable TFAR radio');
            log?.('The panel is ready with TFAR');

            // ---- check 1: the panel lists both radios -------------------
            const kinds = await page.evaluate(() =>
                Array.from(document.querySelectorAll('section[data-radio-id]'))
                    .map((section) => section.querySelector('.badge')?.textContent?.trim() ?? ''),
            );
            assert(kinds.includes('SR'), `The panel must list an SR radio (saw: ${kinds.join(', ')})`);
            assert(kinds.includes('LR'), `The panel must list an LR radio (saw: ${kinds.join(', ')})`);
            log?.('Check 1 passed: the panel lists the SR handheld and the LR backpack');

            const srState = (await getRadioTestState(page))?.snapshot;
            const srRadio = srState?.radios?.find((radio) => radio.kind === 'sr');
            assert(srRadio, 'The panel snapshot has no SR radio');
            assert(srRadio.mainChannel === 3,
                `The SR radio should be on channel 3 before the test (it is on ${srRadio.mainChannel})`);

            // ---- check 2: a web SetChannel changes the in-game radio ----
            const srCard = page.locator('section[data-radio-id]').filter({ has: page.locator('text=SR') }).first();
            const chip = srCard.locator('button[data-channel="2"]');
            await chip.click();
            await page.waitForFunction(() => {
                const marker = document.querySelector('[data-radio-id] button[data-channel="2"]');
                return marker?.getAttribute('data-marker') === 'main';
            }, null, { timeout: 15000 });
            log?.('The web panel wrote channel 2 to the SR radio');

            const channelSeen = await askYesNo(
                'Check 2: does the in-game SR radio now show channel 2?',
                input, output,
            );
            assert(channelSeen, 'The in-game SR radio did not follow the web SetChannel');
            log?.('Check 2 passed: the in-game radio followed the web write');

            // ---- check 3: a web transmit is audible on the second radio --
            await radioSendKey(page, 'latch');
            await waitForDataPtt(page, 'latched');
            log?.('The panel latched a transmission on the SR radio');

            const audible = await askYesNo(
                'Check 3: is the transmission audible on the second radio (or does the LR show it)?',
                input, output,
            );

            // ---- check 4: closing the panel stops the transmission ------
            const closed = await closePanelTab(page, await radioTileTitle(page));
            equal(closed, true, 'The panel tab could not be closed');
            await page.waitForFunction(
                () => document.querySelector('[data-tfar]') === null,
                null,
                { timeout: 15000 },
            );
            log?.('The panel tab was closed and the panel unmounted');

            const stopped = await askYesNo(
                'Check 4: did the transmission stop when the panel closed?',
                input, output,
            );
            assert(audible, 'The web transmission was not audible on the second radio');
            assert(stopped, 'The transmission did not stop when the panel closed (watchdog budget: 6 s)');
            log?.('Checks 3 and 4 passed: audible transmit, stopped by the close');

            if (consoleErrors.length > 0) {
                throw new Error(`The page raised uncaught errors: ${consoleErrors.join(' | ')}`);
            }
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
        printOptInHelp();
        process.exitCode = 2;
        return;
    }

    await requireDevServer();

    console.log(`TacPhone Radio interactive TFAR tests (Node ${process.version})`);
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
        console.log('\nPASS radio-interactive');
    } catch (error) {
        if (error instanceof SkipError) {
            console.log(`SKIP radio-interactive: ${error.message}`);
        } else {
            console.error('\nFAIL radio-interactive:');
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
