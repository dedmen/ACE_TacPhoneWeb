/**
 * Radio-specific Playwright helpers for the Radio browser tests.
 *
 * The generic host helpers (`launchHostPage`, `openAppThroughChooser`,
 * `activatePanelTab`, `requestApp`) live in the shared harness at
 * `ACE_TacPhone_Main/test/lib/host-page.mjs`; this file only keeps what is
 * about the Radio app: opening the panel, reading its debug state and the
 * radio requests the app itself uses.
 *
 * It does not import app source; every game interaction goes through the
 * real `window.TacPhone.networking` contract.
 */

import { assert } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { launchHostPage, openAppThroughChooser, requestApp } from '../../../ACE_TacPhone_Main/test/lib/host-page.mjs';

export const RADIO_APP = 'ACE_TacPhone_Radio';

/** Localized text of a key, as the host resolves it on the page. */
export function pageT(page, key) {
    return page.evaluate((name) => window.TacPhone.localization.t(name), key);
}

/**
 * Localized text of a key, waited for until the game's table provides it.
 * The host answers an unknown key with the key itself and asks the game for
 * it on demand; base-game keys (like the Messenger tile title) only arrive
 * that way, so a one-shot read can return the key.
 */
export async function waitForPageT(page, key, timeout = 10000) {
    await page.evaluate((name) => window.TacPhone.localization.t(name), key);
    const value = await page.waitForFunction(
        (name) => {
            const text = window.TacPhone.localization.t(name);
            return text === name ? undefined : text;
        },
        key,
        { timeout },
    );
    return value.jsonValue();
}

/** App chooser tile title: the localized `Panel_Title`, resolved on the page. */
export function radioTileTitle(page) {
    return pageT(page, 'STR_ACE_Tacphone_Radio_Panel_Title');
}

/** The panel root with its `data-tfar` / `data-ptt` attributes, or null. */
export function getRootAttributes(page) {
    return page.evaluate(() => {
        const root = document.querySelector('[data-tfar]');
        return root
            ? { tfar: root.getAttribute('data-tfar'), ptt: root.getAttribute('data-ptt') }
            : null;
    });
}

/** Waits until the panel root reports `data-tfar` of `value` (or any value). */
export async function waitForDataTfar(page, value, timeout = 30000) {
    const attributes = await page.waitForFunction(
        (expected) => {
            const root = document.querySelector('[data-tfar]');
            if (!root) {
                return null;
            }

            const actual = root.getAttribute('data-tfar');
            return expected === null || actual === expected ? { tfar: actual, ptt: root.getAttribute('data-ptt') } : null;
        },
        value,
        { timeout },
    );

    return attributes.jsonValue();
}

/** Waits until the panel root reports `data-ptt` of `value` (or any value). */
export async function waitForDataPtt(page, value, timeout = 30000) {
    const attributes = await page.waitForFunction(
        (expected) => {
            const root = document.querySelector('[data-tfar]');
            if (!root) {
                return null;
            }

            const actual = root.getAttribute('data-ptt');
            return expected === null || actual === expected ? { tfar: root.getAttribute('data-tfar'), ptt: actual } : null;
        },
        value,
        { timeout },
    );

    return attributes.jsonValue();
}

/**
 * Closes the flexlayout tab whose title contains `title`. Closing the tab is
 * the only thing that unmounts the panel (the host keeps every open tab
 * mounted), which is what the unmount end path of the PTT machine needs.
 * Returns false when the tab or its close control cannot be found.
 */
export async function closePanelTab(page, title) {
    return page.evaluate((expected) => {
        const tabs = Array.from(document.querySelectorAll('.flexlayout__tab_button'));
        const tab = tabs.find((element) => (element.textContent ?? '').includes(expected));
        if (!tab) {
            return false;
        }

        const close = tab.querySelector('[class*="close"]') ?? tab.querySelector('[title="Close"]');
        if (!close) {
            return false;
        }

        close.click();
        return true;
    }, title);
}

/** Live Radio debug state, or null while no panel is mounted. */
export function getRadioTestState(page) {
    return page.evaluate(() => {
        const hooks = window.__TACPHONE_RADIO_TEST__;
        if (!hooks) {
            return null;
        }

        return { snapshot: hooks.getSnapshot(), ptt: hooks.getPttState() };
    });
}

/** Drives the PTT machine of the mounted panel. */
export function radioSendKey(page, event) {
    return page.evaluate((key) => window.__TACPHONE_RADIO_TEST__?.sendKey(key), event);
}

/** Sends one Radio app request from the page. */
export function requestRadio(page, command, payload = {}) {
    return requestApp(page, RADIO_APP, command, payload);
}

/**
 * Wraps `networking.Request` to record the radio requests the page sends.
 * Returns the restore function (call it during cleanup).
 */
export async function captureRequests(page) {
    // The app name is an argument: the evaluated function runs in the page
    // scope and cannot see Node-scope imports.
    await page.evaluate((app) => {
        const networking = window.TacPhone.networking;
        const hadOwn = Object.prototype.hasOwnProperty.call(networking, 'Request');
        const original = networking.Request;

        window.__tacphoneRadioRequests = [];
        window.__tacphoneRadioRestoreRequests = () => {
            if (hadOwn) {
                networking.Request = original;
            } else {
                delete networking.Request;
            }
        };

        networking.Request = function requestWithCapture(request) {
            if (request && request.a === app) {
                window.__tacphoneRadioRequests.push({ c: request.c, ...request });
            }

            return original.call(this, request);
        };
    }, RADIO_APP);
}

/** The radio requests captured since {@link captureRequests}, by command. */
export async function getCapturedRequests(page, command) {
    const all = await page.evaluate(() => window.__tacphoneRadioRequests ?? []);
    return command === undefined ? all : all.filter((entry) => entry.c === command);
}

export async function restoreRequests(page) {
    await page.evaluate(() => window.__tacphoneRadioRestoreRequests?.()).catch(() => {});
}

/**
 * Launches the host and opens the Radio panel through the app chooser.
 * @param {{ pageUrl: string, headed?: boolean, slowMo?: number, viewport?: { width: number, height: number }, log?: (message: string) => void, waitForTfar?: string | null }} options
 */
export async function openRadioPage({
    pageUrl,
    headed = false,
    slowMo = 0,
    viewport = { width: 1280, height: 900 },
    log = undefined,
    waitForTfar = null,
}) {
    const host = await launchHostPage({ pageUrl, headed, slowMo, viewport });
    const { browser, page } = host;

    try {
        const tileTitle = await radioTileTitle(page);
        await openAppThroughChooser(page, RADIO_APP, { tileTitle });
        await waitForDataTfar(page, waitForTfar);

        const attributes = await getRootAttributes(page);
        assert(attributes, 'The radio panel root is missing after opening');
        log?.(`Radio panel opened; data-tfar="${attributes.tfar}"`);

        const gameInfo = await page.evaluate(() => window.TacPhone.gameInfo.whenReady());

        return { ...host, gameInfo };
    } catch (error) {
        await browser.close().catch(() => {});
        throw error;
    }
}
