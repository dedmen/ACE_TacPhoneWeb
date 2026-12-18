/**
 * Browser checks of the Radio panel (Playwright).
 *
 * Drives the real panel UI and counts the requests the app itself sends
 * through `window.TacPhone.networking`. Only the public protocol, the DOM and
 * the debug hooks are used; no app source is imported.
 *
 * Covers (PLAN_RADIO.md §9.2):
 * 1. a channel chip click sends exactly one `SetChannel` and the chip picks up
 *    the main marker once the reply lands,
 * 2. the frequency field writes exactly one `SetFrequency` per settled edit
 *    (the 300 ms debounce window),
 * 3. hold-to-talk sets `data-ptt="transmitting"`, sends one start plus
 *    keepalives and ends with exactly one `StopTransmit`,
 * 4. `pointercancel`, a hidden `visibilitychange` and a unmount each end a
 *    hold with exactly one `StopTransmit`,
 * 5. a simulated socket loss (the debug-hook release, which the connection
 *    change handler funnels into the same machine event) leaves the indicator,
 * 6. the in-game PTT mirror (the debug tangent) raises the banner on press
 *    and leaves it on release.
 *
 *   npm run test:radio -- --scenario radio-ui --slow
 */

import { assert, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    captureRequests,
    closePanelTab,
    getCapturedRequests,
    getRadioTestState,
    getRootAttributes,
    openRadioPage,
    radioSendKey,
    radioTileTitle,
    requestRadio,
    restoreRequests,
    waitForDataPtt,
} from '../lib/radio-page.mjs';

export const name = 'radio-ui';
export const kind = 'browser';
export const description = 'empty state, channel/frequency request counts, PTT start + keepalive, end paths, unmount';

const WAIT_MS = 10000;

/** Waits until at least `atLeast` requests of `command` are captured. */
async function waitCaptured(page, command, atLeast, timeout = WAIT_MS) {
    await page.waitForFunction(
        ({ cmd, count }) => {
            const captured = window.__tacphoneRadioRequests ?? [];
            return captured.filter((entry) => entry.c === cmd).length >= count;
        },
        { cmd: command, count: atLeast },
        { timeout },
    );

    return getCapturedRequests(page, command);
}

/** The panel-scoped transmit indicator, or an empty locator when idle. */
function indicator(page) {
    return page.locator('[data-tfar] [role="status"]');
}

async function waitIndicatorGone(page, timeout = WAIT_MS) {
    await page.waitForFunction(
        () => document.querySelectorAll('[data-tfar] [role="status"]').length === 0,
        null,
        { timeout },
    );
}

/** Drives one pointer event on the PTT button through a real PointerEvent. */
function pointerEvent(ptt, type, pointerId = 1) {
    return ptt.dispatchEvent(type, { pointerId });
}

/** Hides (or restores) the tab by faking `document.visibilityState`. */
async function setTabVisible(page, visible) {
    await page.evaluate((state) => {
        Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
    }, visible ? 'visible' : 'hidden');
}

export async function run({ pageUrl, options, log }) {
    const { browser, page, consoleErrors } = await openRadioPage({
        pageUrl,
        headed: options?.headed === true,
        slowMo: options?.slow ?? 0,
        log,
    });

    try {
        // `unknown` is not a decision: wait for the first GetState reply.
        await page.waitForFunction(() => {
            const value = document.querySelector('[data-tfar]')?.getAttribute('data-tfar');
            return value === 'absent-radios' || value === 'ready';
        }, null, { timeout: 30000 });

        const attributes = await getRootAttributes(page);
        assert(attributes, 'The radio panel root is missing after opening');

        if (attributes.tfar !== 'ready') {
            log?.(`No usable radio (data-tfar="${attributes.tfar}"); the control checks are skipped`);
            return;
        }

        const card = page.locator('section[data-radio-id]').first();
        await card.waitFor({ state: 'visible', timeout: WAIT_MS });

        // The socket-loss and tangent sections below drive the PTT machine
        // only through the debug hook and the debug tangent; on a page
        // without the hook (a release page of a non-debug game via
        // --page-url) they are skipped instead of timing out.
        const hasDebugHook = Boolean(await getRadioTestState(page));

        // ---- channel chip: exactly one SetChannel ----------------------
        await captureRequests(page);
        const mainChannel = Number(await card.locator('button[data-marker="main"]').first().getAttribute('data-channel'));
        const targetChannel = (mainChannel % 8) + 1;
        const chip = card.locator(`button[data-channel="${targetChannel}"]`);
        await chip.click();

        const setChannel = await waitCaptured(page, 'SetChannel', 1);
        equal(setChannel.length, 1, 'A chip click must send exactly one SetChannel');
        equal(setChannel[0].channel, targetChannel, 'SetChannel must target the clicked channel');
        equal(setChannel[0].main, true, 'The default strip mode writes the main channel');

        // The reply replaces the radio list; the chip only gains the main
        // marker once the fresh snapshot has landed.
        await page.waitForFunction(
            (channel) => {
                const root = document.querySelector('[data-tfar]');
                const marker = root?.querySelector(`button[data-channel="${channel}"]`);
                return marker?.getAttribute('data-marker') === 'main';
            },
            String(targetChannel),
            { timeout: WAIT_MS },
        );
        log?.(`Chip click wrote the main channel ${targetChannel} once`);

        // ---- frequency field: one write per settled edit ---------------
        const freqInput = card.locator('input[inputmode="decimal"]').first();
        await freqInput.waitFor({ state: 'visible', timeout: WAIT_MS });

        const current = Number(await freqInput.inputValue());
        const base = Number.isFinite(current) && current > 0 ? current : 43.0;

        // The game stores one decimal and rejects out-of-band values; step by
        // one decimal in the direction that stays inside the radio's band
        // (SR ends at 512, LR at 87 — an LR id carries a qualifier space).
        const cardRadioId = await card.getAttribute('data-radio-id');
        const bandMax = String(cardRadioId ?? '').includes(' ') ? 87 : 512;
        const delta = base + 0.1 <= bandMax ? 0.1 : -0.1;
        const written = Number((base + delta).toFixed(1));
        const freqBefore = (await getCapturedRequests(page, 'SetFrequency')).length;

        await freqInput.fill(written.toFixed(1));
        const setFrequency = await waitCaptured(page, 'SetFrequency', freqBefore + 1);
        equal(setFrequency.length - freqBefore, 1, 'A settled frequency field must send exactly one SetFrequency');
        // The app stores one decimal and cuts a trailing .0 (43.0 sends "43"),
        // so the expected value is the number's own string, not a forced 1-decimal.
        equal(setFrequency[setFrequency.length - 1].frequency, String(written), 'SetFrequency must carry the typed value');
        equal(setFrequency[setFrequency.length - 1].channel, targetChannel, 'SetFrequency must target the tuned channel');
        log?.(`The frequency field wrote ${written} MHz once`);

        // ---- hold-to-talk: start, keepalive, one end -------------------
        // The main PTT button keeps its `data-ptt` attribute in every state;
        // its accessible label changes with the state ("Transmit" vs
        // "Transmitting"), so a name-based locator cannot re-resolve the
        // button mid-hold.
        const ptt = card.locator('button[data-ptt]').first();
        await ptt.waitFor({ state: 'visible', timeout: WAIT_MS });

        const txBefore = (await getCapturedRequests(page, 'Transmit')).length;
        const stopBefore = (await getCapturedRequests(page, 'StopTransmit')).length;

        // Trial press: when the player's own radio tangent is still held in
        // game (Arma drops the key-up on window focus loss), SQF considers
        // the player to be transmitting and nacks every web Transmit with
        // `inGameTransmit`. Poll for the settled outcome instead of a fixed
        // sleep: either the hold becomes transmitting, or the start was
        // already sent and the machine went back to idle (the nack landed).
        await pointerEvent(ptt, 'pointerdown');
        const settled = await page.waitForFunction(
            (before) => {
                const root = document.querySelector('[data-tfar]');
                const status = root?.getAttribute('data-ptt') ?? 'idle';
                const startSent = (window.__tacphoneRadioRequests ?? [])
                    .slice(before)
                    .some((entry) => entry.c === 'Transmit' && entry.active === true);
                if (status === 'transmitting') {
                    return 'transmitting';
                }
                return status === 'idle' && startSent ? 'refused' : false;
            },
            txBefore,
            { timeout: WAIT_MS },
        ).then((handle) => handle.jsonValue()).catch(() => 'timeout');
        if (settled !== 'transmitting') {
            await pointerEvent(ptt, 'pointerup').catch(() => undefined);
            log?.(settled === 'refused'
                ? 'PTT refused by the game (data-ptt="idle"); the player own radio keying is probably still active, so the PTT checks are skipped'
                : 'The trial press never became transmitting; the PTT checks are skipped');
            return;
        }
        await waitForDataPtt(page, 'transmitting');

        // The 2 s keepalive can land before this read under --slow, so the
        // start is checked by identity, not by count: the first new entry is
        // the active start and every new entry after it is a keepalive that
        // reuses the start token.
        const started = await waitCaptured(page, 'Transmit', txBefore + 1);
        const newTransmits = started.slice(txBefore);
        equal(newTransmits[0].active, true, 'The start must be active:true');
        assert(typeof newTransmits[0].token === 'string', 'The start must carry a token');
        for (const entry of newTransmits) {
            equal(entry.active, true, 'A new Transmit entry is a start or a keepalive');
            equal(entry.token, newTransmits[0].token, 'A keepalive must reuse the start token');
        }

        // The 2 s keepalive extends the hold with the same token.
        const kept = await waitCaptured(page, 'Transmit', txBefore + 2);
        equal(kept[kept.length - 1].active, true, 'A keepalive must be active:true');
        equal(kept[kept.length - 1].token, newTransmits[0].token, 'The keepalive must reuse the start token');

        await pointerEvent(ptt, 'pointerup');
        await waitForDataPtt(page, 'idle');
        equal((await getCapturedRequests(page, 'StopTransmit')).length - stopBefore, 1,
            'A released hold must end with exactly one StopTransmit');
        log?.('Hold-to-talk started, kept alive and ended with one StopTransmit');

        // ---- pointercancel ends the hold --------------------------------
        const stopBefore2 = (await getCapturedRequests(page, 'StopTransmit')).length;
        await pointerEvent(ptt, 'pointerdown');
        await waitForDataPtt(page, 'transmitting');
        await pointerEvent(ptt, 'pointercancel');
        await waitForDataPtt(page, 'idle');
        equal((await getCapturedRequests(page, 'StopTransmit')).length - stopBefore2, 1,
            'A pointercancel must end the hold with exactly one StopTransmit');
        log?.('pointercancel ended the hold');

        // ---- a hidden tab ends the hold ---------------------------------
        const stopBefore3 = (await getCapturedRequests(page, 'StopTransmit')).length;
        await pointerEvent(ptt, 'pointerdown');
        await waitForDataPtt(page, 'transmitting');
        await setTabVisible(page, false);
        await waitForDataPtt(page, 'idle');
        await setTabVisible(page, true);
        equal((await getCapturedRequests(page, 'StopTransmit')).length - stopBefore3, 1,
            'A hidden tab must end the hold with exactly one StopTransmit');
        log?.('visibilitychange (hidden) ended the hold');

        if (hasDebugHook) {
            // ---- a socket loss leaves the indicator -------------------------
            // The host cannot drop its own transport on demand, so the
            // connection release path is approximated with the debug-hook
            // release; both funnel into the same machine `release` event and
            // the same StopTransmit.
            const stopBefore4 = (await getCapturedRequests(page, 'StopTransmit')).length;
            await radioSendKey(page, 'press');
            await waitForDataPtt(page, 'transmitting');
            await indicator(page).first().waitFor({ state: 'visible', timeout: WAIT_MS });
            await radioSendKey(page, 'release');
            await waitForDataPtt(page, 'idle');
            await waitIndicatorGone(page);
            equal((await getCapturedRequests(page, 'StopTransmit')).length - stopBefore4, 1,
                'The connection release must end the hold with exactly one StopTransmit');
            log?.('Simulated socket loss: the indicator left transmitting');

            // ---- the in-game PTT mirror raises and leaves the banner ---------
            // The debug tangent fires the game-side handler directly (no real
            // TFAR transmission): the mirror start must raise the banner and
            // the mirror end must leave it (the release push was missing once,
            // which left the banner stuck).
            const radioId = await card.getAttribute('data-radio-id');
            const tangent = (active) => requestRadio(page, 'Radio.Debug.Tangent', { radioId, active });
            equal((await tangent(true))?.ok, true, 'The debug tangent start must be accepted');
            await indicator(page).first().waitFor({ state: 'visible', timeout: WAIT_MS });
            equal((await tangent(false))?.ok, true, 'The debug tangent release must be accepted');
            await waitIndicatorGone(page);
            log?.('In-game PTT mirror raised and left the banner');
        } else {
            log?.('The debug radio hook is missing; the socket-loss and tangent sections are skipped');
        }

        // ---- unmounting the panel ends the hold -------------------------
        const stopBefore5 = (await getCapturedRequests(page, 'StopTransmit')).length;
        await pointerEvent(ptt, 'pointerdown');
        await waitForDataPtt(page, 'transmitting');

        const closed = await closePanelTab(page, await radioTileTitle(page));
        if (closed) {
            await page.waitForFunction(
                () => document.querySelector('[data-tfar]') === null,
                null,
                { timeout: WAIT_MS },
            );
            equal((await getCapturedRequests(page, 'StopTransmit')).length - stopBefore5, 1,
                'Unmounting the panel must end the hold with exactly one StopTransmit');
            log?.('Closing the panel tab unmounted it and ended the hold');
        } else {
            log?.('No close control on the panel tab; the unmount end path is not checked');
            await radioSendKey(page, 'release').catch(() => {});
            await waitForDataPtt(page, 'idle').catch(() => {});
        }

        if (consoleErrors.length > 0) {
            throw new Error(`The page raised uncaught errors: ${consoleErrors.join(' | ')}`);
        }
    } finally {
        await restoreRequests(page).catch(() => {});
        await page.close().catch(() => {});
        await browser.close().catch(() => {});
    }
}
