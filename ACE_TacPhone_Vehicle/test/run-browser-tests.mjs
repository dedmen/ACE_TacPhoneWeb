#!/usr/bin/env node
/**
 * Playwright browser tests for the TacPhone Vehicle app (ACE_TacPhone_Vehicle).
 *
 * Usage (from `websource`, with Arma and the TacPhone web host running):
 *
 *   node ACE_TacPhone_Vehicle/test/run-browser-tests.mjs
 *   node ACE_TacPhone_Vehicle/test/run-browser-tests.mjs --scenario vehicle-hud-resize
 *   node ACE_TacPhone_Vehicle/test/run-browser-tests.mjs --slow
 *
 * The scenarios drive the real host page at `--page-url` (default
 * `http://localhost:5173/`) like the Map and Messenger browser suites. Each
 * scenario opens a fresh page and the Vehicle panel through the app chooser.
 * A failed scenario is retried on a fresh page (`--retries`, default 1): the
 * live game is a flaky target and one cold start is not evidence of a
 * regression; the same failure twice still fails the suite.
 *
 *   - vehicle-panel-title       the panel mounts and shows its "Vehicle" title
 *   - vehicle-hud-canvas        opening the HUD panel renders a canvas
 *   - vehicle-hud-resize        the canvas backing store follows the container
 *                               size (CSS px x devicePixelRatio)
 *   - vehicle-on-foot-or-stale  on foot: the on-foot notice; in a vehicle with
 *                               no live stream: the "No live data" overlay
 *   - vehicle-capability-absent a control whose capability the vehicle lacks
 *                               has no tile in the switch grid
 *   - vehicle-control-toggles   clicking the Light and Engine tiles flips the
 *                               in-game state (confirmed by the 5 Hz anim
 *                               sample) and the tile follows
 *   - vehicle-compact-layout    a narrow viewport (the small HUD phone frame)
 *                               hides the identity header and collapses the
 *                               tiles to icons; widening restores both
 *   - vehicle-cargo-section     On the cargo-capable Exile: Debug.AddCargo
 *                               fills the Cargo section from the pushed
 *                               inventory (row + size + Airdrop button);
 *                               collapsing releases the cargo interest,
 *                               expanding restores the row
 *   - vehicle-airdrop-readiness On the cargo-capable Exile: the Airdrop
 *                               button is disabled with the "Too low to
 *                               airdrop" hint on the ground and enabled after
 *                               a debug teleport to altitude
 *   - vehicle-airplane-aoa      the Air HUD AOA follows a
 *                               setVelocityModelSpace on a teleported airplane
 *   - vehicle-air-hud-attitude  the Air HUD follows a teleported, rotated
 *                               helicopter: 10 km baro altitude, then pitch
 *                               and roll from setVectorDirAndUp (20 Hz
 *                               vectors through the frame probe)
 *   - vehicle-air-hud-fpm       the flight-path marker points at the impact
 *                               point: a levelled airplane setPosASL to a
 *                               known altitude with a forward+down velocity
 *                               shows the FPM below the waterline at the
 *                               flight-path angle, on the centre line
 *
 * The three Air HUD scenarios read the canvas-derived values through the
 * `window.__TACPHONE_VEHICLE_TEST__` probe and need the debug-only
 * `Debug.ApplyFlight` request (release builds skip them cleanly).
 *
 * A missing Playwright install or browser is a SKIP, not a failure. The
 * opt-in Air HUD tier (a human in a helicopter) is a separate runner:
 * `run-interactive-tests.mjs`.
 */

import { DEFAULT_PAGE_URL } from '../../ACE_TacPhone_Main/test/lib/browser.mjs';
import { SkipError, skip } from '../../ACE_TacPhone_Main/test/lib/skip.mjs';
import { ensureLocalCertificate } from '../../ACE_TacPhone_Main/test/lib/certificate.mjs';
import { requireDevServer } from '../../ACE_TacPhone_Main/test/lib/dev-server.mjs';
import { assert } from '../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { launchHostPage, openAppThroughChooser, requestApp } from '../../ACE_TacPhone_Main/test/lib/host-page.mjs';
import {
    armScriptErrorGuard,
    finishScriptErrorGuard,
    openGuardClient,
    reportScriptErrors,
} from '../../ACE_TacPhone_Main/test/lib/script-error-guard.mjs';
import { armPlayerGuard, finishPlayerGuard } from '../../ACE_TacPhone_Main/test/lib/player-guard.mjs';
import { indent, sleep } from './lib/test-utils.mjs';
import { openHudPanel, vehicleT, vehicleTileTitle } from './lib/vehicle-page.mjs';

const VEHICLE_APP = 'ACE_TacPhone_Vehicle';
const CARGO_INTEREST = 'ACE_TacPhone_Vehicle.cargo';
/** Size-1 debug crate: the fast 2.5 s paradrop, shown as a "3s" cargo row. */
const CARGO_TEST_CLASS = 'RoadCone_F';
/** Cargo-capable test helicopter. The default Little Bird has cargo
 *  disabled in ACE's config (`ace_cargo_hasCargo = 0`, space 0); the Exile
 *  carries 8 slots (`Heli_Transport_01_base_F`). */
const CARGO_HELI_CLASS = 'B_Heli_Transport_01_F';

/** Escapes a localized label for use in a RegExp (tile locators). */
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The holders of the cargo interest from the game's debug interest view
 * (`Debug.GetInterests` on the main app). Resolves null when the probe is
 * unavailable (release build or debug disabled), so callers fall back to
 * DOM-only assertions with a log note.
 */
async function cargoInterestHolders(page) {
    const reply = await requestApp(page, 'main', 'Debug.GetInterests').catch(() => null);
    const list = reply?.interests?.[CARGO_INTEREST];
    return Array.isArray(list) ? list : null;
}

/**
 * Polls the debug interest view until `predicate(holders)` holds, or the
 * deadline passes. Resolves null only when the probe itself is unavailable;
 * a timed-out wait resolves the last observed holder list.
 */
async function waitCargoInterestHolders(page, predicate, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    let last = null;

    for (;;) {
        last = await cargoInterestHolders(page);
        if (last !== null && predicate(last)) {
            return last;
        }
        if (Date.now() >= deadline) {
            return last;
        }
        await sleep(500);
    }
}

/**
 * Opens the host page and the Vehicle panel for one scenario. Every scenario
 * gets a fresh page; the caller closes the browser in a finally block.
 */
async function openVehiclePanel({ pageUrl, headed, slowMo, log }) {
    const { browser, page, consoleErrors } = await launchHostPage({ pageUrl, headed, slowMo });

    try {
        await openAppThroughChooser(page, VEHICLE_APP, { tileTitle: await vehicleTileTitle(page) });
        log?.('The Vehicle panel is open');
    } catch (error) {
        await browser.close().catch(() => {});
        throw error;
    }

    return { browser, page, consoleErrors };
}

/**
 * Gets the vehicle snapshot from the page through the public `vehicle`
 * inter-app service, falling back to a direct GetVehicle request.
 * @returns {Promise<object|undefined>}
 */
async function getSnapshotFromPage(page) {
    const fromService = await page.evaluate(() => {
        const api = window.TacPhone?.interApp?.list?.('vehicle')?.[0]?.api;
        return api?.getSnapshot?.() ?? null;
    }).catch(() => null);

    if (fromService) {
        return fromService;
    }

    return requestApp(page, VEHICLE_APP, 'GetVehicle').catch(() => undefined);
}

const vehiclePanelTitle = {
    name: 'vehicle-panel-title',
    kind: 'browser',
    description: 'the panel mounts and shows its localized "Vehicle" title',
    async run({ pageUrl, options, log }) {
        const { browser, page, consoleErrors } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        try {
            const title = await vehicleT(page, 'str_dn_vehicle');
            await page.getByText(title, { exact: true }).first()
                .waitFor({ state: 'visible', timeout: 15000 });
            log?.(`The panel title "${title}" is visible`);

            assert(consoleErrors.length === 0, `the page raised errors: ${consoleErrors.join(' | ')}`);
        } finally {
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

const vehicleHudCanvas = {
    name: 'vehicle-hud-canvas',
    kind: 'browser',
    description: 'opening the HUD panel renders a canvas',
    async run({ pageUrl, options, log }) {
        const { browser, page, consoleErrors } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        try {
            const before = await page.evaluate(() => document.querySelectorAll('canvas').length);
            await openHudPanel(page);

            await page.waitForFunction(
                (count) => document.querySelectorAll('canvas').length > count,
                before,
                { timeout: 15000 },
            );

            const after = await page.evaluate(() => document.querySelectorAll('canvas').length);
            assert(after > before, `opening the HUD must add a canvas (saw ${before} -> ${after})`);
            log?.(`The Air HUD renders on a canvas (${after} canvas(es) in the page)`);

            assert(consoleErrors.length === 0, `the page raised errors: ${consoleErrors.join(' | ')}`);
        } finally {
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

const vehicleHudResize = {
    name: 'vehicle-hud-resize',
    kind: 'browser',
    description: 'the HUD canvas backing store follows the container size (CSS px x DPR)',
    async run({ pageUrl, options, log }) {
        const { browser, page } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        const TARGET = { width: 512, height: 384 };

        try {
            // The host page may hold other canvases (other app tabs); the HUD
            // is the canvas added by opening the panel, i.e. the first one
            // past the pre-open count.
            const before = await page.evaluate(() => document.querySelectorAll('canvas').length);
            await openHudPanel(page);
            await page.waitForFunction(
                (count) => document.querySelectorAll('canvas').length > count,
                before,
                { timeout: 15000 },
            );

            const initial = await page.evaluate((index) => {
                const canvas = document.querySelectorAll('canvas')[index];

                if (!canvas) {
                    return null;
                }

                const rect = canvas.getBoundingClientRect();

                return {
                    width: canvas.width,
                    height: canvas.height,
                    cssWidth: rect.width,
                    cssHeight: rect.height,
                    dpr: window.devicePixelRatio,
                };
            }, before);

            assert(initial, 'the HUD canvas must exist');
            assert(initial.cssWidth > 0 && initial.cssHeight > 0, 'the HUD canvas must have a rendered size');
            assert(
                Math.abs(initial.width - initial.cssWidth * initial.dpr) <= 2,
                `the canvas backing store width (${initial.width}px) must match the CSS size x devicePixelRatio ` +
                    `(${(initial.cssWidth * initial.dpr).toFixed(1)}px)`,
            );
            assert(
                Math.abs(initial.height - initial.cssHeight * initial.dpr) <= 2,
                `the canvas backing store height (${initial.height}px) must match the CSS size x devicePixelRatio ` +
                    `(${(initial.cssHeight * initial.dpr).toFixed(1)}px)`,
            );
            log?.(`Initial HUD canvas ${initial.width}x${initial.height} at ${initial.dpr}x DPR`);

            // Resize the HUD's container to a known size; the resize observer
            // must re-baseline the backing store. The host is a flex item
            // (`flex: 1 1 auto`) in the panel column, so zero grow/shrink first
            // or the explicit height is stretched back to the panel height.
            await page.evaluate(
                ({ width, height, index }) => {
                    const canvas = document.querySelectorAll('canvas')[index];
                    const element = canvas?.parentElement;

                    if (element) {
                        element.style.flexGrow = '0';
                        element.style.flexShrink = '0';
                        element.style.flexBasis = `${height}px`;
                        element.style.width = `${width}px`;
                        element.style.height = `${height}px`;
                    }
                },
                { ...TARGET, index: before },
            );

            await page.waitForFunction(
                ({ width, height, index }) => {
                    const canvas = document.querySelectorAll('canvas')[index];
                    return Boolean(canvas && Math.abs(canvas.width - width) <= 8 && Math.abs(canvas.height - height) <= 8);
                },
                { ...TARGET, index: before },
                { timeout: 10000 },
            );

            const resized = await page.evaluate((index) => {
                const canvas = document.querySelectorAll('canvas')[index];
                return canvas ? { width: canvas.width, height: canvas.height, dpr: window.devicePixelRatio } : null;
            }, before);

            assert(
                resized && Math.abs(resized.width - TARGET.width * resized.dpr) <= 2,
                `after the resize the backing store width must be ~${TARGET.width * (resized?.dpr ?? 1)}px (got ${resized?.width})`,
            );
            assert(
                resized && Math.abs(resized.height - TARGET.height * resized.dpr) <= 2,
                `after the resize the backing store height must be ~${TARGET.height * (resized?.dpr ?? 1)}px (got ${resized?.height})`,
            );
            log?.(`Resized HUD canvas ${resized.width}x${resized.height} for the ${TARGET.width}x${TARGET.height}px container`);
        } finally {
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

const vehicleOnFootOrStale = {
    name: 'vehicle-on-foot-or-stale',
    kind: 'browser',
    description: 'on foot the panel shows the on-foot notice; in a vehicle with no live stream the stale overlay shows',
    async run({ pageUrl, options, log }) {
        const { browser, page } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        try {
            // Prepare its own on-foot scene so the branch it asserts is the
            // one it set up (a concurrent session's prepare can flip the
            // shared player between a read and the DOM wait). Unavailable
            // (release build): fall back to the observed state.
            const prep = await requestApp(page, VEHICLE_APP, 'Debug.PrepareVehicle', { seat: 'onfoot' }).catch(() => null);
            const prepared = prep && prep.ok === true;
            if (!prepared) {
                log?.('Debug.PrepareVehicle unavailable; asserting the observed scene state');
            }

            const snapshot = await getSnapshotFromPage(page);

            if (!snapshot) {
                skip('the game is not reachable from the host page (GetVehicle had no reply)');
            }

            if (prepared || snapshot.inVehicle !== true) {
                const onFootText = await vehicleT(page, 'STR_ACE_Tacphone_Vehicle_OnFoot');
                await page.getByText(onFootText, { exact: true }).first()
                    .waitFor({ state: 'visible', timeout: 10000 });
                log?.('On foot: the panel shows the on-foot notice');
                return;
            }

            // In a vehicle: if the stream never arrives, the panel must show
            // the stale overlay; a live stream means nothing to assert here.
            const sawLiveState = await page
                .waitForFunction(
                    () => {
                        const snapshot = window.TacPhone?.interApp?.list?.('vehicle')?.[0]?.api?.getSnapshot?.();
                        return Boolean(snapshot?.state || snapshot?.anim);
                    },
                    null,
                    { timeout: 3000, polling: 200 },
                )
                .then(() => true)
                .catch(() => false);

            if (sawLiveState) {
                skip('the stream is live; the stale overlay needs an interrupted vehicle stream');
            }

            const staleText = await vehicleT(page, 'STR_ACE_Tacphone_Vehicle_Stale');
            await page.getByText(staleText, { exact: true }).first()
                .waitFor({ state: 'visible', timeout: 10000 });
            log?.('In a vehicle with no stream: the panel shows the stale overlay');
        } finally {
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

const vehicleCapabilityAbsent = {
    name: 'vehicle-capability-absent',
    kind: 'browser',
    description: 'a control the vehicle cannot do has no tile in the switch grid',
    async run({ pageUrl, options, log }) {
        const { browser, page } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        try {
            const reachability = await getSnapshotFromPage(page);

            if (!reachability) {
                skip('the game is not reachable from the host page (GetVehicle had no reply)');
            }

            // The check needs a driver scene: prepare one (the next
            // scenario's PrepareVehicle cleans it up). The ok only arrives
            // once the player is seated as driver.
            const prep = await requestApp(page, VEHICLE_APP, 'Debug.PrepareVehicle', { seat: 'driver' }).catch(() => null);

            if (!prep || prep.ok !== true) {
                skip('Debug.PrepareVehicle is unavailable (release build) or the game refused');
            }
            log?.(`Prepared driver scene: ${prep.class}`);

            // A fresh GetVehicle reads the seated state in game (the
            // panel's cached snapshot may still predate the
            // Vehicle.Changed push).
            const snapshot = await requestApp(page, VEHICLE_APP, 'GetVehicle').catch(() => null);

            if (!snapshot || snapshot.inVehicle !== true || snapshot.isDriver !== true) {
                skip('the driver scene did not produce a driver snapshot');
            }

            // The panel re-renders from the Vehicle.Changed push; wait for
            // the switch grid in the DOM instead of racing the commit. The
            // panel renders its labels upper-cased, so compare lowercase.
            const engineLabel = await vehicleT(page, 'str_credit_fp2engine');

            try {
                await page.waitForFunction(
                    (label) => document.body.innerText.toLowerCase().includes(label.toLowerCase()),
                    engineLabel,
                    { timeout: 15000 },
                );
            } catch {
                const diag = await page.evaluate(() => {
                    const api = window.TacPhone?.interApp?.list?.('vehicle')?.[0]?.api;
                    const s = api?.getSnapshot?.() ?? null;
                    return {
                        appLoaded: Boolean(api),
                        inVehicle: s?.inVehicle ?? null,
                        isDriver: s?.isDriver ?? null,
                        body: document.body.innerText.replace(/\s+/g, ' ').slice(0, 220),
                    };
                });
                throw new Error(`the driver view did not render (appLoaded=${diag.appLoaded}, inVehicle=${diag.inVehicle}, isDriver=${diag.isDriver}); body: ${diag.body}`);
            }

            const capabilities = snapshot.capabilities;

            assert(capabilities, 'the driver snapshot must carry capabilities');

            // The seat total rides along with the capabilities map and the
            // crew header renders "filled / total" from it: the sanitizer
            // must pass `seats` through (dropping it left the header without
            // a count - the regression this asserts).
            assert(
                typeof capabilities.seats === 'number',
                'the driver capabilities must carry the seat total (sanitizer passthrough)',
            );
            if (Array.isArray(snapshot.crew) && snapshot.crew.length > 0) {
                const crewCount = `${snapshot.crew.length} / ${capabilities.seats}`;
                await page.waitForFunction(
                    (text) => document.body.innerText.includes(text),
                    crewCount,
                    { timeout: 5000 },
                );
                log?.(`The crew header carries the seat total (${crewCount})`);
            }

            // Action, capability flag (as exposed by the `vehicle` service
            // snapshot), localized tile label key. The Hook flag is spelled
            // `canSlingLoad` everywhere (types, sanitizer, gate, plan).
            const candidates = [
                ['AutoHover', 'canAutoHover', 'STR_A3_AutoHover1'],
                ['CollisionLight', 'canCollisionLight', 'STR_ACE_Tacphone_Vehicle_CollisionLight'],
                ['ActiveSensors', 'canActiveSensors', 'STR_ACE_Tacphone_Vehicle_ActiveSensors'],
                ['Hook', 'canSlingLoad', 'STR_ACE_Tacphone_Vehicle_Hook'],
                ['WheelsBrake', 'canWheelsBrake', 'STR_ACE_Tacphone_Vehicle_WheelsBrake'],
                ['Gear', 'canGear', 'STR_ACE_Tacphone_Vehicle_Gear'],
            ];
            const absent = candidates.find(([, flag]) => capabilities[flag] !== true);

            if (!absent) {
                skip('every control tile is available on this vehicle; the check needs a missing capability');
            }

            const [action, , labelKey] = absent;
            const label = await vehicleT(page, labelKey);
            // The panel renders its labels upper-cased; compare lowercase.
            const bodyText = await page.evaluate(() => document.body.innerText.toLowerCase());

            assert(
                !bodyText.includes(label.toLowerCase()),
                `the absent "${action}" capability must not render its "${label}" tile (found in the panel text)`,
            );
            assert(
                bodyText.includes(engineLabel.toLowerCase()),
                'the Engine tile must still be rendered (the switch grid loaded)',
            );
            log?.(`Vehicle ${capabilities.class}: the "${label}" tile is correctly absent`);
        } finally {
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

const vehicleControlToggles = {
    name: 'vehicle-control-toggles',
    kind: 'browser',
    description: 'clicking the Light and Engine tiles flips the in-game state (confirmed by the 5 Hz anim sample) and the tile follows',
    async run({ pageUrl, options, log }) {
        const { browser, page, consoleErrors } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        try {
            // Settle before preparing the scene: the panel's own first
            // GetVehicle round-trip (sent at mount) is queued ahead of this
            // request, so by the time this reply arrives the panel's snapshot
            // is stable and the coming Vehicle.Changed push is the last word.
            await requestApp(page, VEHICLE_APP, 'GetVehicle').catch(() => null);
            log?.('Panel snapshot settled before preparing the driver scene');

            // The tiles only work as the driver with a live anim stream: the
            // debug build prepares a driver scene.
            const prep = await requestApp(page, VEHICLE_APP, 'Debug.PrepareVehicle', { seat: 'driver' }).catch(() => null);

            if (!prep || prep.ok !== true) {
                skip('Debug.PrepareVehicle is unavailable (release build) or the game refused');
            }
            log?.(`Prepared driver scene: ${prep.class}`);

            // The tile labels are localized; resolve them in the page so the
            // locators work in any game language (the panel upper-cases via
            // CSS, so match case-insensitively).
            const lightLabel = await vehicleT(page, 'STR_ACE_Tacphone_Vehicle_Light');
            const engineLabel = await vehicleT(page, 'str_credit_fp2engine');
            const lightTile = page.getByRole('button', { name: new RegExp(`^${escapeRegExp(lightLabel)}`, 'i') }).first();
            const engineTile = page.getByRole('button', { name: new RegExp(`^${escapeRegExp(engineLabel)}`, 'i') }).first();

            try {
                await lightTile.waitFor({ state: 'visible', timeout: 15000 });
                await engineTile.waitFor({ state: 'visible', timeout: 15000 });
            } catch (tileError) {
                throw tileError;
            }

            // The tiles render only for the driver and stay disabled until
            // the 5 Hz anim stream is live (not stale).
            await page.waitForFunction(({ lightLabel, engineLabel }) => {
                const enabled = (label) => [...document.querySelectorAll('button')].some(
                    (button) => !button.disabled && (button.textContent ?? '').trim().startsWith(label),
                );
                return enabled(lightLabel) && enabled(engineLabel);
            }, { lightLabel, engineLabel }, { timeout: 30000 });
            log?.('Driver controls are rendered and enabled');

            const readAnim = (key) => page.evaluate(
                (k) => window.TacPhone?.interApp?.list?.('vehicle')?.[0]?.api?.getSnapshot?.()?.anim?.[k] ?? null,
                key,
            );

            const baseline = {
                lightOn: await readAnim('lightOn'),
                engineOn: await readAnim('engineOn'),
            };
            assert(typeof baseline.lightOn === 'boolean', 'the anim stream must report the in-game light state');
            assert(typeof baseline.engineOn === 'boolean', 'the anim stream must report the in-game engine state');
            log?.(`Baseline in-game state: lightOn=${baseline.lightOn}, engineOn=${baseline.engineOn}`);

            // The 5 Hz anim sample is SQF's read of the real vehicle state;
            // the in-game state must match the request before the tile may
            // leave "pending".
            const flip = async (tile, key, label, expected) => {
                await tile.click();
                await page.waitForFunction(
                    (arg) => {
                        const snapshot = window.TacPhone?.interApp?.list?.('vehicle')?.[0]?.api?.getSnapshot?.();
                        return snapshot?.anim?.[arg.key] === arg.expected;
                    },
                    { key, expected },
                    { timeout: 30000 },
                );
                // The tile follows on the next coalesced notify (~16 ms) plus
                // the React commit; wait for the DOM instead of racing it.
                await page.waitForFunction(
                    (arg) => [...document.querySelectorAll('button')].some(
                        (button) => (button.textContent ?? '').trim().startsWith(arg.label)
                            && button.getAttribute('aria-pressed') === String(arg.expected),
                    ),
                    { label, expected },
                    { timeout: 5000 },
                );
                const pressed = await tile.getAttribute('aria-pressed');
                assert(
                    pressed === String(expected),
                    `the ${label} tile must be pressed=${expected} once the in-game ${key}=${expected} is confirmed (got aria-pressed=${pressed})`,
                );
                log?.(`${label}: in-game ${key}=${expected} confirmed by the anim sample; the tile follows`);
            };

            // Light on, then back off.
            await flip(lightTile, 'lightOn', lightLabel, !baseline.lightOn);
            await flip(lightTile, 'lightOn', lightLabel, baseline.lightOn);

            // Engine on, then back off (restores the scene for later suites).
            await flip(engineTile, 'engineOn', engineLabel, !baseline.engineOn);
            await flip(engineTile, 'engineOn', engineLabel, baseline.engineOn);

            assert(consoleErrors.length === 0, `the page raised errors: ${consoleErrors.join(' | ')}`);
        } finally {
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

/**
 * The Vehicle panel's root: the identity header's closest ancestor that
 * holds the switch grid. The flexlayout tab bars carry icon-only toolbar
 * buttons of their own (pinned state, `aria-pressed`), so the label query
 * must be scoped to the panel, not the document.
 */
async function vehiclePanelHandle(page, displayName) {
    return page.evaluateHandle((name) => {
        const header = [...document.querySelectorAll('header')]
            .find((h) => name !== '' && h.textContent.includes(name))
            ?? document.querySelector('header');
        let root = header;
        while (root && root !== document.body && root.querySelectorAll('button[aria-pressed]').length === 0) {
            root = root.parentElement;
        }
        return root && root !== document.body ? root : document.body;
    }, displayName);
}

/**
 * The control tiles are the only `aria-pressed` buttons inside the Vehicle
 * panel while the sling scope is closed: returns their label text (empty
 * for icon-only tiles in the compact layout). The svg is stripped before
 * reading the text: the compact icon carries its label in an SVG <title>
 * (tooltip + accessible name), which would otherwise leak into
 * textContent and read as a label.
 */
async function tileLabels(panelHandle) {
    return panelHandle.evaluate((root) =>
        [...root.querySelectorAll('button[aria-pressed]')].map((b) => {
            const clone = b.cloneNode(true);
            clone.querySelectorAll('svg').forEach((svg) => svg.remove());
            return clone.textContent.trim();
        }));
}

const vehicleCompactLayout = {
    name: 'vehicle-compact-layout',
    kind: 'browser',
    description: 'a narrow viewport (the small HUD phone frame) hides the identity header and collapses the tiles to icons; widening restores them',
    async run({ pageUrl, options, log }) {
        const { browser, page, consoleErrors } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        try {
            const reachability = await getSnapshotFromPage(page);

            if (!reachability) {
                skip('the game is not reachable from the host page (GetVehicle had no reply)');
            }

            // The compact layout only renders the tile row for the driver.
            const prep = await requestApp(page, VEHICLE_APP, 'Debug.PrepareVehicle', { seat: 'driver' }).catch(() => null);

            if (!prep || prep.ok !== true) {
                skip('Debug.PrepareVehicle is unavailable (release build) or the game refused');
            }
            const snapshot = await requestApp(page, VEHICLE_APP, 'GetVehicle').catch(() => null);

            if (!snapshot || snapshot.inVehicle !== true || snapshot.isDriver !== true) {
                skip('the driver scene did not produce a driver snapshot');
            }
            const displayName = snapshot.capabilities?.displayName ?? '';
            assert(displayName !== '', 'the driver snapshot must carry a display name for the header assert');

            // Wide (normal) layout: the header shows the display name and
            // every tile carries its text label.
            await page.waitForFunction(
                (name) => {
                    const header = document.querySelector('header');
                    return Boolean(header && header.textContent.includes(name));
                },
                displayName,
                { timeout: 15000 },
            );
            const panel = await vehiclePanelHandle(page, displayName);
            const wideLabels = await tileLabels(panel);

            assert(wideLabels.length >= 3, `the switch grid must render at least 3 tiles (got ${wideLabels.length})`);
            assert(
                wideLabels.every((label) => label !== ''),
                `every wide tile must carry its text label (got ${JSON.stringify(wideLabels)})`,
            );
            log?.(`Wide layout: header with "${displayName}", ${wideLabels.length} labelled tiles`);

            // Narrow the page to the small HUD phone frame width: the panel
            // drops the header and switches the tiles to icon-only.
            await page.setViewportSize({ width: 460, height: 400 });
            const narrowLabels = await panel.evaluate(
                (root) => new Promise((resolve, reject) => {
                    const started = Date.now();
                    const check = () => {
                        // Strip the svg (its <title> carries the icon-only
                        // label) so the probe sees only real text nodes.
                        const labels = [...root.querySelectorAll('button[aria-pressed]')]
                            .map((b) => {
                                const clone = b.cloneNode(true);
                                clone.querySelectorAll('svg').forEach((svg) => svg.remove());
                                return clone.textContent.trim();
                            });
                        if (root.querySelector('header') === null) {
                            resolve(labels);
                            return;
                        }
                        if (Date.now() - started > 15000) {
                            reject(new Error('the compact panel kept its header'));
                            return;
                        }
                        requestAnimationFrame(check);
                    };
                    check();
                }),
                null,
            );
            assert(
                narrowLabels.length >= 3 && narrowLabels.every((label) => label === ''),
                `the compact panel must render icon-only tiles (got ${JSON.stringify(narrowLabels)})`,
            );
            const narrowBody = await page.evaluate(() => document.body.innerText.toLowerCase());

            assert(
                !narrowBody.includes(displayName.toLowerCase()),
                'the compact panel must not show the display name (the header is gone)',
            );
            log?.(`Compact layout: ${wideLabels.length} icon tiles, no header`);

            // Widen again: the header and the labelled tiles must come back.
            await page.setViewportSize({ width: 1280, height: 900 });
            await page.waitForFunction(
                (name) => {
                    const header = document.querySelector('header');
                    return Boolean(header && header.textContent.includes(name));
                },
                displayName,
                { timeout: 15000 },
            );
            const wideAgain = await tileLabels(panel);

            assert(
                wideAgain.every((label) => label !== ''),
                `after widening the tiles must carry their labels again (got ${JSON.stringify(wideAgain)})`,
            );
            log?.('Widened again: the header and the labelled tiles are back');

            assert(consoleErrors.length === 0, `the page raised errors: ${consoleErrors.join(' | ')}`);
        } finally {
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

/** Waits until the rendered Airdrop button matches the given enabled state. */
async function waitAirdropButton(page, enabled, timeoutMs) {
    const label = await vehicleT(page, 'STR_ACE_Tacphone_Vehicle_Airdrop');

    return page.waitForFunction(
        ({ enabled, label }) => {
            const button = [...document.querySelectorAll('button')].find(
                (b) => (b.textContent ?? '').trim() === label,
            );
            return button !== undefined && button !== null ? !button.disabled === enabled : false;
        },
        { enabled, label },
        { timeout: timeoutMs },
    );
}

const vehicleCargoSection = {
    name: 'vehicle-cargo-section',
    kind: 'browser',
    description: 'On the cargo-capable Exile: Debug.AddCargo fills the Cargo section from the push; collapsing releases the cargo interest, expanding restores the row',
    async run({ pageUrl, options, log }) {
        const { browser, page, consoleErrors } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        try {
            // Settle the panel snapshot, then prepare the driver scene.
            await requestApp(page, VEHICLE_APP, 'GetVehicle').catch(() => null);
            const prep = await requestApp(page, VEHICLE_APP, 'Debug.PrepareVehicle', { seat: 'driver', class: CARGO_HELI_CLASS }).catch(() => null);
            if (!prep || prep.ok !== true) {
                skip('Debug.PrepareVehicle is unavailable (release build) or the game refused');
            }
            log?.(`Prepared driver scene: ${prep.class}`);

            // The Cargo section header renders once the page's panel holds a
            // driver + hasCargo snapshot (the base-game title, verbatim).
            const cargoTitle = await vehicleT(page, 'STR_A3_CfgVehicles_ModuleSlingload_F_ModuleDescription_Cargo_0');
            await page.getByText(cargoTitle, { exact: true }).first()
                .waitFor({ state: 'visible', timeout: 20000 });

            // The expanded section holds the cargo interest; poll the game's
            // debug interest view until the page is listed (null probe on a
            // release build: fall back to DOM-only with a note).
            const holdersBefore = await waitCargoInterestHolders(
                page,
                (list) => list.length > 0,
            );
            if (holdersBefore === null) {
                log?.('Debug.GetInterests unavailable; the interest hold is not verified (release build)');
            } else {
                log?.(`Cargo interest held by: ${holdersBefore.join(', ')}`);
            }

            const added = await requestApp(page, VEHICLE_APP, 'Debug.AddCargo', { class: CARGO_TEST_CLASS }).catch(() => null);
            if (!added || added.ok !== true) {
                skip(`Debug.AddCargo is unavailable: ${JSON.stringify(added)}`);
            }

            // The event-driven push fills the section: one row with the item,
            // its drop duration and the Airdrop button. The "3s" is game data
            // (RoadCone_F's 2.5 s drop delay, ceiled), not UI text; the space
            // readout is the CargoSpace template (%1 free · %2/%3) with the
            // numbers, matched from the template in any language.
            const airdropLabel = await vehicleT(page, 'STR_ACE_Tacphone_Vehicle_Airdrop');
            const cargoSpaceTemplate = await vehicleT(page, 'STR_ACE_Tacphone_Vehicle_CargoSpace', '%1', '%2', '%3');
            const cargoSpaceRe = new RegExp(cargoSpaceTemplate.replace(/%1/g, '\\d+').replace(/%2/g, '\\d+').replace(/%3/g, '\\d+'));
            await page.waitForFunction(({ airdropLabel, cargoSpaceRe }) => {
                const button = [...document.querySelectorAll('button')].find(
                    (b) => (b.textContent ?? '').trim() === airdropLabel,
                );
                const body = document.body.innerText;
                return Boolean(button)
                    && body.includes('3s')
                    && cargoSpaceRe.test(body);
            }, { airdropLabel, cargoSpaceRe }, { timeout: 20000 });
            log?.('The cargo push rendered a row with size and the Airdrop button');

            // Collapse: the header flips aria-expanded, the row hides and the
            // interest is released (the page was its holder).
            const cargoHead = page.locator('[role="button"]').filter({ hasText: cargoTitle }).first();
            await cargoHead.click();
            await page.waitForFunction((title) => {
                const head = [...document.querySelectorAll('[role="button"]')].find(
                    (el) => (el.textContent ?? '').includes(title),
                );
                return head?.getAttribute('aria-expanded') === 'false';
            }, cargoTitle, { timeout: 5000 });
            await page.waitForFunction((label) => {
                const buttons = [...document.querySelectorAll('button')].filter(
                    (b) => (b.textContent ?? '').trim() === label,
                );
                return buttons.every((b) => b.offsetParent === null);
            }, airdropLabel, { timeout: 5000 });
            log?.('Collapsed: the row is hidden');

            if (holdersBefore !== null) {
                const holdersAfter = await waitCargoInterestHolders(
                    page,
                    (list) => list.length === 0,
                    10000,
                );
                if (holdersAfter !== null && holdersAfter.length === 0) {
                    log?.('Collapsed: the cargo interest was released');
                } else {
                    // Another client (e.g. the in-game phone) still holds it;
                    // the release of this page is not observable then.
                    log?.(`Collapsed: the cargo interest is still held by ${holdersAfter?.join(', ') ?? 'another client'}`);
                }
            }

            // Expand again: the row comes back (the cached snapshot, and the
            // re-activation snapshot push, both carry the item).
            await cargoHead.click();
            await page.waitForFunction((label) => {
                const button = [...document.querySelectorAll('button')].find(
                    (b) => (b.textContent ?? '').trim() === label,
                );
                return button !== undefined && button !== null && button.offsetParent !== null;
            }, airdropLabel, { timeout: 10000 });
            log?.('Re-expanded: the cargo row is visible again');

            assert(consoleErrors.length === 0, `the page raised errors: ${consoleErrors.join(' | ')}`);
        } finally {
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

const vehicleAirdropReadiness = {
    name: 'vehicle-airdrop-readiness',
    kind: 'browser',
    description: 'On the cargo-capable Exile: the Airdrop button is disabled with the too-low hint on the ground and enabled after a debug teleport to altitude',
    async run({ pageUrl, options, log }) {
        const { browser, page, consoleErrors } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        let parkPos = null;

        try {
            await requestApp(page, VEHICLE_APP, 'GetVehicle').catch(() => null);
            const prep = await requestApp(page, VEHICLE_APP, 'Debug.PrepareVehicle', { seat: 'driver', class: CARGO_HELI_CLASS }).catch(() => null);
            if (!prep || prep.ok !== true) {
                skip('Debug.PrepareVehicle is unavailable (release build) or the game refused');
            }
            log?.(`Prepared driver scene: ${prep.class}`);

            const cargoTitle = await vehicleT(page, 'STR_A3_CfgVehicles_ModuleSlingload_F_ModuleDescription_Cargo_0');
            await page.getByText(cargoTitle, { exact: true }).first()
                .waitFor({ state: 'visible', timeout: 20000 });

            const added = await requestApp(page, VEHICLE_APP, 'Debug.AddCargo', { class: CARGO_TEST_CLASS }).catch(() => null);
            if (!added || added.ok !== true) {
                skip(`Debug.AddCargo is unavailable: ${JSON.stringify(added)}`);
            }

            const tooLowText = await vehicleT(page, 'STR_ACE_Tacphone_Vehicle_AirdropTooLow');

            // On the ground the readiness pair (canAirdrop false, reason
            // "low" from the 5 Hz anim) disables the button and shows the
            // hint line above the list.
            await waitAirdropButton(page, false, 20000);
            await page.waitForFunction(
                (text) => document.body.innerText.includes(text),
                tooLowText,
                { timeout: 20000 },
            );
            log?.('On the ground: the Airdrop button is disabled with the too-low hint');

            // Teleport to a drop altitude (the aircraft is level after the
            // prepare; a slight up-vector keeps the fall from reaching the
            // 25 m gate while the 5 Hz sample refreshes).
            parkPos = await page.evaluate(() => (
                window.TacPhone?.interApp?.list?.('vehicle')?.[0]?.api?.getSnapshot?.()?.state?.posATL ?? null
            ));
            if (!Array.isArray(parkPos) || parkPos.length < 3 || !parkPos.every((n) => Number.isFinite(n))) {
                log?.('No state.posATL in the page snapshot; the altitude part is not verified');
                assert(consoleErrors.length === 0, `the page raised errors: ${consoleErrors.join(' | ')}`);
                return;
            }

            const flight = await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                pos: [parkPos[0], parkPos[1], 120],
                velocity: [0, 0, 5],
            }).catch(() => null);
            if (!flight || flight.ok !== true) {
                skip(`Debug.ApplyFlight is unavailable: ${JSON.stringify(flight)}`);
            }

            await waitAirdropButton(page, true, 30000);
            await page.waitForFunction(
                (text) => !document.body.innerText.includes(text),
                tooLowText,
                { timeout: 10000 },
            );
            log?.('At drop altitude: the Airdrop button is enabled and the hint is gone');

            assert(consoleErrors.length === 0, `the page raised errors: ${consoleErrors.join(' | ')}`);
        } finally {
            // Park the aircraft back at ground level (best effort): the next
            // scenario's PrepareVehicle dismounts the player, and a mid-air
            // dismount is a real fall that wrecks the rest of the suite.
            if (Array.isArray(parkPos)) {
                await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                    pos: [parkPos[0], parkPos[1], 1],
                }).catch(() => {});
            }
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

// The Air HUD draws attitude into a canvas that exposes no DOM; the scenarios
// below read the derived values through the `window.__TACPHONE_VEHICLE_TEST__`
// probe (the newest frame the draw loop built) and move the test vehicle with
// the debug-only `Debug.ApplyFlight` request (teleport, attitude, velocity).
// The probe reader is an IIFE string so it can be inlined into the function
// sources Playwright evaluates in the page.
const HUD_PROBE = `(
    () => {
        const probe = window.__TACPHONE_VEHICLE_TEST__;
        const frame = probe?.hud?.lastFrame;
        const state = probe?.hud?.lastState;
        return {
            hasFrame: frame !== null && frame !== undefined,
            stale: frame?.flags?.stale ?? null,
            pitch: frame?.pitch ?? null,
            roll: frame?.roll ?? null,
            alpha: frame?.alpha ?? null,
            beta: frame?.beta ?? null,
            speedMs: frame?.speedMs ?? null,
            fpmVisible: frame?.fpmVisible ?? null,
            fpmX: frame?.fpmX ?? null,
            fpmY: frame?.fpmY ?? null,
            altBaro: frame?.altBaro ?? null,
            aoa: frame?.aoa ?? null,
            stateAoa: state?.aoa ?? null,
            stateAltBaro: state?.altBaro ?? null,
            posATL: state?.posATL ?? null,
            vectorDir: state?.vectorDir ?? null,
            vectorUp: state?.vectorUp ?? null,
            velocity: state?.velocity ?? null,
        };
    }
)()`;

/** Builds a Playwright function string that reads the probe into `p`. */
function hudProbeFunction(body) {
    return `(arg) => { const p = ${HUD_PROBE}; return ${body}; }`;
}

const vehicleAirHudAttitude = {
    name: 'vehicle-air-hud-attitude',
    kind: 'browser',
    description: 'the Air HUD follows a teleported, rotated helicopter: 10 km baro altitude, then pitch and roll from setVectorDirAndUp',
    async run({ pageUrl, options, log }) {
        const { browser, page, consoleErrors } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        let parkPos = null;

        try {
            await openHudPanel(page);
            await page.waitForFunction(
                () => document.querySelectorAll('canvas').length > 0,
                null,
                { timeout: 15000 },
            );
            log?.('The Air HUD canvas is drawing');

            await requestApp(page, VEHICLE_APP, 'GetVehicle').catch(() => null);
            const prep = await requestApp(page, VEHICLE_APP, 'Debug.PrepareVehicle', { seat: 'driver' }).catch(() => null);
            if (!prep || prep.ok !== true) {
                skip('Debug.PrepareVehicle is unavailable (release build) or the game refused');
            }
            log?.(`Prepared driver scene: ${prep.class}`);

            // The 20 Hz state stream must be live and fresh (a stale sample
            // from a previous vehicle would pass the field checks): the
            // probe records a state sample with the world primitives (this
            // is also the regression guard for the state push never
            // reaching the page).
            await page.waitForFunction(
                hudProbeFunction('p.hasFrame && p.stale === false && p.posATL && p.vectorDir && p.vectorUp'),
                null,
                { timeout: 30000 },
            );
            const home = await page.evaluate(HUD_PROBE);
            log?.(`State stream live at ATL ${home.posATL.map((n) => Math.round(n))}`);
            parkPos = [home.posATL[0], home.posATL[1], 1];

            if (home.posATL[2] > 100) {
                skip(`the scene is ${Math.round(home.posATL[2])} m up; a previous scenario left the vehicle in the air`);
            }
            if (home.altBaro === null) {
                skip('the state stream carries no altBaro value');
            }
            // Teleport the helicopter 10 km up (keep the ground track); the
            // baro altitude box must follow the real position. The expected
            // value is the home baro (the terrain's ASL at the pad) plus the
            // ATL climb, so the scenario holds on worlds with elevation.
            const expectedBaro = home.altBaro + (10000 - home.posATL[2]);
            const high = await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                pos: [home.posATL[0], home.posATL[1], 10000],
            });
            assert(high?.ok === true && high.applied.includes('pos'), `Debug.ApplyFlight must teleport the helicopter (got ${JSON.stringify(high)})`);
            await page.waitForFunction(
                hudProbeFunction('p.hasFrame && p.altBaro !== null && Math.abs(p.altBaro - arg) <= 250'),
                expectedBaro,
                { timeout: 20000 },
            );
            const altitude = await page.evaluate(HUD_PROBE);
            log?.(`BARO follows the teleport: ${Math.round(altitude.altBaro)} m (expected ~${Math.round(expectedBaro)})`);

            // Nose up 30 deg (level wings, heading north): pitch from the
            // visual forward vector must reach the frame.
            const pitch = await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                dir: [0, Math.cos(30 * Math.PI / 180), Math.sin(30 * Math.PI / 180)],
                up: [0, -Math.sin(30 * Math.PI / 180), Math.cos(30 * Math.PI / 180)],
            });
            assert(pitch?.ok === true && pitch.applied.includes('attitude'), `Debug.ApplyFlight must set the attitude (got ${JSON.stringify(pitch)})`);
            await page.waitForFunction(
                hudProbeFunction('p.hasFrame && Math.abs(p.pitch - 30) <= 5'),
                null,
                { timeout: 20000 },
            );
            const pitched = await page.evaluate(HUD_PROBE);
            log?.(`Horizon follows setVectorDirAndUp: pitch ${pitched.pitch?.toFixed(1)} deg`);

            // Right bank 45 deg (level nose, facing north): the up axis
            // tilts toward the right wing (+X east); roll must read positive.
            const bank = await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                dir: [0, 1, 0],
                up: [Math.SQRT1_2, 0, Math.SQRT1_2],
            });
            assert(bank?.ok === true && bank.applied.includes('attitude'), `Debug.ApplyFlight must set the bank (got ${JSON.stringify(bank)})`);
            await page.waitForFunction(
                hudProbeFunction('p.hasFrame && Math.abs(p.roll - 45) <= 5'),
                null,
                { timeout: 20000 },
            );
            const banked = await page.evaluate(HUD_PROBE);
            log?.(`Roll follows the bank: ${banked.roll?.toFixed(1)} deg (right bank positive)`);

            assert(consoleErrors.length === 0, `the page raised errors: ${consoleErrors.join(' | ')}`);
        } finally {
            // Park the helicopter back at ground level (best effort, no
            // assert) so a rerun or the next scenario starts from a clean
            // scene instead of the player being seated 10 km up. Zero the
            // velocity at the same time: the helicopter has been falling
            // since the 10 km teleport, and a 1 m park with free-fall
            // speed left over smashes the rotor into the ground.
            if (parkPos) {
                await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                    pos: parkPos,
                    velocity: [0, 0, 0],
                }).catch(() => null);
            }
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

const vehicleAirplaneAoa = {
    name: 'vehicle-airplane-aoa',
    kind: 'browser',
    description: 'the Air HUD AOA follows a setVelocityModelSpace on a teleported airplane (velocity elevation minus nose elevation)',
    async run({ pageUrl, options, log }) {
        const { browser, page, consoleErrors } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        let parkPos = null;

        try {
            await openHudPanel(page);
            await page.waitForFunction(
                () => document.querySelectorAll('canvas').length > 0,
                null,
                { timeout: 15000 },
            );
            log?.('The Air HUD canvas is drawing');

            await requestApp(page, VEHICLE_APP, 'GetVehicle').catch(() => null);
            // C_Plane_01 is not in every install (prepare would silently fall
            // back to a helicopter); the parked stealth fighter is verified
            // present in the test mission, the same class the FPM scenario uses.
            // The class assert below catches a fallback.
            const PLANE_CLASS = 'B_Plane_Fighter_01_Stealth_F';
            const prep = await requestApp(page, VEHICLE_APP, 'Debug.PrepareVehicle', {
                seat: 'driver',
                class: PLANE_CLASS,
            }).catch(() => null);
            if (!prep || prep.ok !== true) {
                skip(`Debug.PrepareVehicle refused the airplane scene (got ${JSON.stringify(prep)})`);
            }
            // A missing class falls back silently (like the FPM scenario);
            // the AOA check needs the airplane, so catch the fallback here.
            assert(
                prep.class === PLANE_CLASS,
                `the prepared vehicle must be ${PLANE_CLASS}, not the class fallback (got ${prep.class})`,
            );
            log?.(`Prepared airplane scene: ${prep.class}`);

            // Boarding a fixed-wing takes longer than a helicopter; give the
            // seat entry a few seconds to settle before the flight requests
            // hit a stable cockpit (a mid-boarding teleport snaps the
            // fighter back to the ground before a frame is drawn).
            await page.waitForTimeout(4000);

            await page.waitForFunction(
                hudProbeFunction('p.posATL && p.velocity && p.vectorDir'),
                null,
                { timeout: 30000 },
            );
            const home = await page.evaluate(HUD_PROBE);
            log?.('State stream live for the airplane');
            parkPos = [home.posATL[0], home.posATL[1], 1];

            // The frame prefers the vehicle's own `aoa` animation source over
            // the derived value; a class that exposes one would read its (zero)
            // gauge, so the scenario needs a class without the source.
            if (typeof home.stateAoa === 'number') {
                skip('the test airplane exposes its own aoa animation source; the derived AOA path would not be exercised');
            }

            // Teleport the airplane into the sky and level it (nose north):
            // the model space then coincides with the world, so the
            // model-space velocity [0, 50, 15] is 15 m/s up over 50 m/s
            // forward on a level nose, an angle of attack of atan(15/50).
            // (In the air, because on the ground friction would bleed the
            // velocity away before the 20 Hz stream could carry it.)
            const sky = await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                pos: [home.posATL[0], home.posATL[1], 1000],
                dir: [0, 1, 0],
                up: [0, 0, 1],
            });
            assert(sky?.ok === true && sky.applied.includes('pos') && sky.applied.includes('attitude'), `Debug.ApplyFlight must move and level the airplane (got ${JSON.stringify(sky)})`);

            const expectedAoa = (Math.atan2(15, 50) * 180) / Math.PI;
            const vel = await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                velocityModelSpace: [0, 50, 15],
            });
            assert(vel?.ok === true && vel.applied.includes('velocityModelSpace'), `Debug.ApplyFlight must set the model-space velocity (got ${JSON.stringify(vel)})`);
            // Gravity bleeds the vertical component while the wait runs, so
            // the first samples (the 16.7 deg target, drifting down) must
            // match within a few degrees.
            await page.waitForFunction(
                hudProbeFunction('p.hasFrame && p.aoa !== null && Math.abs(p.aoa - arg) <= 6'),
                expectedAoa,
                { timeout: 10000 },
            );
            const readout = await page.evaluate(HUD_PROBE);
            log?.(`AOA follows setVelocityModelSpace: ${readout.aoa?.toFixed(1)} deg (expected ~${expectedAoa.toFixed(1)} deg)`);

            assert(consoleErrors.length === 0, `the page raised errors: ${consoleErrors.join(' | ')}`);
        } finally {
            // Park the airplane back at ground level (best effort, no
            // assert) so the next scenario's PrepareVehicle dismount
            // happens on the ground: a mid-air GetOut is a real fall that
            // wrecks the rest of the suite. Zero the velocity at the same
            // time: the airplane still carries its ~50 m/s flight speed,
            // and a 1 m park with that left over is a runway-length
            // impact instead of a landing.
            if (parkPos) {
                await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                    pos: parkPos,
                    velocity: [0, 0, 0],
                }).catch(() => null);
            }
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

const vehicleAirHudFpm = {
    name: 'vehicle-air-hud-fpm',
    kind: 'browser',
    description: 'the flight-path marker points at the impact point: a teleported, levelled airplane with a forward+down velocity shows the FPM below the waterline at the flight-path angle, on the centre line',
    async run({ pageUrl, options, log }) {
        const { browser, page, consoleErrors } = await openVehiclePanel({
            pageUrl,
            headed: options?.headed === true,
            slowMo: options?.slow ?? 0,
            log,
        });

        let parkPos = null;

        try {
            await openHudPanel(page);
            await page.waitForFunction(
                () => document.querySelectorAll('canvas').length > 0,
                null,
                { timeout: 15000 },
            );
            log?.('The Air HUD canvas is drawing');

            // A fixed-wing that exists in this game's config (C_Plane_01 is
            // not in every install; prepare would silently fall back to a
            // helicopter). The parked stealth fighter is verified present in
            // the test mission; the class assert below catches a fallback.
            const PLANE_CLASS = 'B_Plane_Fighter_01_Stealth_F';
            const prep = await requestApp(page, VEHICLE_APP, 'Debug.PrepareVehicle', {
                seat: 'driver',
                class: PLANE_CLASS,
            }).catch(() => null);
            if (!prep || prep.ok !== true) {
                skip(`Debug.PrepareVehicle refused the airplane scene (got ${JSON.stringify(prep)})`);
            }
            assert(
                prep.class === PLANE_CLASS,
                `the prepared vehicle must be ${PLANE_CLASS}, not the class fallback (got ${prep.class})`,
            );
            log?.(`Prepared airplane scene: ${prep.class}`);

            // Boarding a fixed-wing takes longer than a helicopter; give the
            // seat entry a few seconds to settle before the flight requests
            // hit a stable cockpit (a mid-boarding teleport snaps the
            // fighter back to the ground before a frame is drawn).
            await page.waitForTimeout(4000);

            await page.waitForFunction(
                hudProbeFunction('p.posATL && p.velocity && p.vectorDir'),
                null,
                { timeout: 30000 },
            );
            const home = await page.evaluate(HUD_PROBE);
            log?.(`State stream live at ATL ${home.posATL.map((n) => Math.round(n))}`);
            parkPos = [home.posATL[0], home.posATL[1], 1];

            if (home.posATL[2] > 100) {
                skip(`the scene is ${Math.round(home.posATL[2])} m up; a previous scenario left the vehicle in the air`);
            }

            // Teleport to a known absolute altitude (setPosASL, unlike the
            // ATL-relative teleports) and level the nose (north): model space
            // then coincides with the world, so a world velocity
            // [0, 50, -10] is 50 m/s forward, 10 m/s down on a level nose.
            // The straight-line flight path hits the ground
            // 10000 / (10/50) = 50000 m ahead of the nose; the path angle
            // stays inside the
            // +/-18 deg pitch ladder, so the FPM (ring with the left, top
            // and right dashes) must be visible on it, pointing at that
            // impact point - below the waterline, on the centre line.
            // Two requests, like the AOA scenario: the teleport first, the
            // velocity second.
            const ALT_ASL = 10000;
            const VEL_FORWARD = 50;
            const VEL_DOWN = 10;
            const pathDeg = (Math.atan2(VEL_DOWN, VEL_FORWARD) * 180) / Math.PI; // ~11.31 deg down

            // Teleport to a known absolute altitude. A fighter teleported
            // while the player is still mid-boarding snaps back to the
            // ground before a frame is drawn (or, holding altitude, starts a
            // steep dive as the boarding settles), so the fixed settle wait
            // above is a heuristic: verify the altitude AND the level nose
            // actually held after each attempt, and if not, let the
            // boarding settle and retry until it sticks.
            let heldZ = -1;
            let heldDz = 0;
            for (let skyAttempt = 0; skyAttempt < 3; skyAttempt++) {
                const sky = await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                    posASL: [home.posATL[0], home.posATL[1], ALT_ASL],
                    dir: [0, 1, 0],
                    up: [0, 0, 1],
                });
                assert(
                    sky?.ok === true && sky.applied.includes('posASL') && sky.applied.includes('attitude'),
                    `Debug.ApplyFlight must move and level the airplane (got ${JSON.stringify(sky)})`,
                );
                const vel = await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                    velocity: [0, VEL_FORWARD, -VEL_DOWN],
                });
                assert(
                    vel?.ok === true && vel.applied.includes('velocity'),
                    `Debug.ApplyFlight must set the world velocity (got ${JSON.stringify(vel)})`,
                );
                // Let a mid-boarding snap-back or dive, if any, develop, then
                // read the true altitude and nose pitch straight from the
                // SQF side.
                await page.waitForTimeout(1000);
                const check = await requestApp(page, 'main', 'Debug.Eval', {
                    codeB64: Buffer.from(
                        'private _v = vehicle player; [((getPosASL _v) select 2), (vectorDir _v select 2)]',
                        'utf8',
                    ).toString('base64'),
                }).catch(() => null);
                const [z, dz] = Array.isArray(check?.result) ? check.result : [check?.result, 0];
                heldZ = z;
                heldDz = dz;
                if (typeof z === 'number' && z >= ALT_ASL - 800 && Math.abs(dz) <= 0.2) break;
                log?.(`sky teleport did not hold (z ${z}, nose ${dz}); settling and retrying`);
                await page.waitForTimeout(1500);
            }
            assert(
                typeof heldZ === 'number' && heldZ >= ALT_ASL - 800 && Math.abs(heldDz) <= 0.2,
                `the airplane must hold the teleported altitude level (last z ${heldZ}, nose ${heldDz}, target ${ALT_ASL})`,
            );

            // Diagnostic (verbose-only, non-fatal): read the scene straight
            // from the SQF side right after the flight requests, so a failure
            // log shows what setPosASL/setVelocity actually did to the fighter
            // (altitude, speed, and whether the player is still its driver).
            const _diagCode =
                'private _v = vehicle player; ' +
                'if (_v isEqualTo player) exitWith { ["on-foot"] }; ' +
                '[typeOf _v, getPosASL _v, speed _v, driver _v isEqualTo player, vectorDir _v]';
            const diag = await requestApp(page, 'main', 'Debug.Eval', {
                codeB64: Buffer.from(_diagCode, 'utf8').toString('base64'),
            }).catch(() => null);
            log?.(`diag after flight: ${JSON.stringify(diag)}`);

            // The frame's alpha is the flight-path angle (up positive), so a
            // level nose on this path reads ~-11.31. Gravity steepens the
            // dive while the wait runs, so the first matching samples
            // (drifting down from the target) must be within a few degrees.
            let matched = false;
            try {
                await page.waitForFunction(
                    hudProbeFunction(
                        'p.hasFrame && p.fpmVisible === true && p.alpha !== null && Math.abs(p.alpha + arg) <= 8 && p.fpmY > 5 && Math.abs(p.fpmX) <= 15',
                    ),
                    pathDeg,
                    { timeout: 10000 },
                );
                matched = true;
            } catch {
                // The timeout is handled below: the readout asserts fail with the reason.
            }
            const readout = await page.evaluate(HUD_PROBE);

            assert(
                readout.fpmVisible === true,
                `the FPM must be visible at this speed (readout: ${JSON.stringify(readout)})`,
            );
            assert(
                Math.abs(readout.alpha + pathDeg) <= 8,
                `the FPM alpha (${readout.alpha?.toFixed(1)} deg) must match the flight path toward the impact point (~-${pathDeg.toFixed(1)} deg)`,
            );
            assert(
                readout.fpmY > 0,
                `the FPM must sit below the waterline (fpmY ${readout.fpmY?.toFixed(1)}) - it points at the impact point ahead and below`,
            );
            assert(
                Math.abs(readout.fpmX) <= 15,
                `the FPM must stay on the centre line (fpmX ${readout.fpmX?.toFixed(1)}, no sideslip)`,
            );
            log?.(
                `${matched ? 'matched during the wait' : 'first samples after the wait'}: FPM points at the impact point - alpha ${readout.alpha?.toFixed(1)} deg (path ~-${pathDeg.toFixed(1)} deg), fpmY ${readout.fpmY?.toFixed(0)}`,
            );

            // Altitude check on the true position (posATL), not the AltBaro
            // gauge: the AltBaro animation source lags far behind a teleport
            // (it is the cockpit barometer needle), so it cannot be asserted
            // at a fixed time.
            assert(
                readout.posATL[2] >= ALT_ASL - 800,
                `the airplane must still be high at readout (posATL z ${readout.posATL[2]?.toFixed(0)} m after the setPosASL teleport to ${ALT_ASL} m) - readout: ${JSON.stringify(readout)}`,
            );
            log?.(`still high at readout: posATL ${Math.round(readout.posATL[2])} m (teleported to ${ALT_ASL}), AltBaro gauge ${Math.round(readout.altBaro)} m (lags)`);

            assert(consoleErrors.length === 0, `the page raised errors: ${consoleErrors.join(' | ')}`);
        } finally {
            // Park the airplane back at ground level (best effort, no
            // assert), so a failed flight never leaves the scene airborne
            // for the next run or the next scenario. Zero the velocity at
            // the same time: the airplane is still in its forward+down
            // dive, and a 1 m park with that speed left over is an impact,
            // not a landing.
            if (parkPos) {
                await requestApp(page, VEHICLE_APP, 'Debug.ApplyFlight', {
                    pos: parkPos,
                    velocity: [0, 0, 0],
                }).catch(() => null);
            }
            await page.close().catch(() => {});
            await browser.close().catch(() => {});
        }
    },
};

// All three air scenarios end with their vehicle parked at ground level
// (best effort): the next scenario's PrepareVehicle dismounts the player, and
// a mid-air dismount is a real fall that wrecks the rest of the suite.
const ALL_SCENARIOS = [
    vehiclePanelTitle,
    vehicleHudCanvas,
    vehicleHudResize,
    vehicleOnFootOrStale,
    vehicleCapabilityAbsent,
    vehicleControlToggles,
    vehicleCompactLayout,
    vehicleCargoSection,
    vehicleAirdropReadiness,
    vehicleAirplaneAoa,
    vehicleAirHudAttitude,
    vehicleAirHudFpm,
];

function printHelp() {
    console.log(`TacPhone Vehicle Playwright tests

Usage:
  node ACE_TacPhone_Vehicle/test/run-browser-tests.mjs [options]

Options:
  --page-url <url>     Host page URL (default ${DEFAULT_PAGE_URL})
  --headed             Run the browser with a visible window
  --slow               Slow every Playwright action and show the browser (700 ms default)
  --slow-ms <ms>       Slow-motion delay in milliseconds; implies --slow and --headed
  --no-browser         Skip the browser scenarios
  --scenario <name>    Run one scenario (default: all)
  --retries <n>       Retry a failed scenario on a fresh page (default 1)
  --list               List scenarios and exit
  --verbose            Log scenario progress
  --help               Show this help

Prerequisites:
  - Arma 3 is running a mission with the current TacPhone PBO loaded.
  - The TacPhone web host is listening on port 8001.
  - The TacPhone host dev page is reachable (TACPHONE_TEST_URL or --page-url).
  - Playwright with the installed Chrome channel (no browser download).
  - The vehicle scenarios skip cleanly when the player is on foot or not the
    driver; the absent-tile scenario skips when every capability is present.`);
}

function parseArgs(argv) {
    const options = {
        pageUrl: process.env.TACPHONE_TEST_URL || DEFAULT_PAGE_URL,
        headed: false,
        slow: 0,
        scenarios: [],
        retries: 1,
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
        } else if (argument === '--retries') {
            options.retries = Number(nextValue());
        } else if (argument.startsWith('--retries=')) {
            options.retries = Number(argument.slice('--retries='.length));
        } else if (argument === '--slow') {
            options.slow = 700;
        } else if (argument === '--slow-ms') {
            options.slow = Number(nextValue());
        } else if (argument.startsWith('--slow=')) {
            options.slow = Number(argument.slice('--slow='.length));
        } else if (argument === '--page-url') {
            options.pageUrl = nextValue();
        } else if (argument.startsWith('--page-url=')) {
            options.pageUrl = argument.slice('--page-url='.length);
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

    if (!Number.isInteger(options.retries) || options.retries < 0) {
        throw new Error('--retries must be zero or a positive integer');
    }

    if (options.slow > 0) {
        // A human is watching: never hide the browser in slow mode.
        options.headed = true;
    }

    return options;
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

    if (options.noBrowser) {
        console.log('SKIP TacPhone Vehicle Playwright tests (--no-browser)');
        return;
    }

    let scenarios = ALL_SCENARIOS;

    if (options.scenarios.length > 0) {
        scenarios = ALL_SCENARIOS.filter((scenario) => (
            options.scenarios.some((name) => (
                scenario.name === name ||
                `${scenario.name}.test.mjs` === name ||
                scenario.name.replaceAll('-', '') === name.replaceAll('-')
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

    console.log(`TacPhone Vehicle Playwright tests (Node ${process.version})`);
    console.log(`Page: ${options.pageUrl}`);

    if (options.slow > 0) {
        console.log(`Slow mode: ${options.slow} ms per Playwright action, browser visible`);
    }

    const log = options.verbose ? (message) => console.log(`  . ${message}`) : undefined;

    // The guards cover the whole run, starting with the scene reset: the
    // reset drives the same debug commands as the scenarios, and its page
    // is part of the suite.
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

    // Reset the scene before the suite: a previous run (or a crashed
    // scenario) may have left the player seated in a test vehicle, which
    // would flip on-foot scenarios into their skip branches. The
    // on-foot seat spawns the helicopter and leaves the player out of it;
    // every scenario then starts from a deterministic state. Best effort:
    // in a release build the debug command is unavailable and the
    // scenarios skip cleanly on their own.
    try {
        const reset = await openVehiclePanel({
            pageUrl: options.pageUrl,
            headed: options.headed === true,
            slowMo: options.slow ?? 0,
            log,
        });
        const prep = await requestApp(reset.page, VEHICLE_APP, 'Debug.PrepareVehicle', { seat: 'onfoot' }).catch(() => null);
        if (prep && prep.ok === true) {
            log?.('Scene reset: player on foot next to a fresh test helicopter');
        }
        await reset.page.close().catch(() => {});
        await reset.browser.close().catch(() => {});
    } catch {
        // The reset is best effort; the scenarios prepare their own scenes.
    }

    let passed = 0;
    let failed = 0;
    let skipped = 0;

    for (const scenario of scenarios) {
        const startedAt = Date.now();
        const maxAttempts = options.retries + 1;
        let error;

        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            try {
                await scenario.run({
                    pageUrl: options.pageUrl,
                    options,
                    log,
                });
                error = null;
                break;
            } catch (caught) {
                error = caught;
                // A skip is a legitimate state (on foot, no debug build):
                // retrying cannot change it.
                if (caught instanceof SkipError) {
                    break;
                }
                if (attempt < maxAttempts) {
                    const reason = String(caught?.message ?? caught).split('\n')[0];
                    console.log(`RETRY ${scenario.name} on a fresh page (attempt ${attempt + 1} of ${maxAttempts}): ${reason}`);
                }
            }
        }

        if (error instanceof SkipError) {
            skipped += 1;
            console.log(`SKIP ${scenario.name}: ${error.message}`);
        } else if (error) {
            failed += 1;
            console.log(`FAIL ${scenario.name} (${Date.now() - startedAt} ms, ${maxAttempts} attempt(s))`);
            console.error(indent(error?.stack || String(error)));
        } else {
            passed += 1;
            console.log(`PASS ${scenario.name} (${Date.now() - startedAt} ms)`);
        }
    }

    const guardResult = await finishScriptErrorGuard(scriptErrorGuard, { timeout: 5000 });
    await finishPlayerGuard(playerGuard, { timeout: 5000 });
    await guardClient?.close().catch(() => {});

    console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped, ${scenarios.length} total`);
    process.exitCode = failed > 0 ? 1 : 0;

    if (guardResult?.errors?.length) {
        reportScriptErrors(guardResult.errors);
        process.exitCode = 1;
    }
}

await requireDevServer();
await ensureLocalCertificate();
await main();
