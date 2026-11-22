/**
 * Unit tests for the "gpsUpdateRate" Map option and its game sync.
 *
 * `GpsUpdateRateSync.ts` pushes the option value to the game as a
 * `SetGpsUpdateRate` request (fire-and-forget) and re-sends it whenever the
 * option changes. The saved layout can arrive after the app's init(), so the
 * sync must converge instead of trusting a single early read. The host API is
 * stubbed on `globalThis.window` before any sync call runs.
 */

import { deepEqual, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { MAP_APP, readGpsSettings } from '../../src/MapOptions.ts';
import {
    resetGpsUpdateRateSync,
    startGpsUpdateRateSync,
} from '../../src/MapGps/GpsUpdateRateSync.ts';

export const name = 'gps-update-rate-sync';
export const description = 'GPS update rate option: validation and SetGpsUpdateRate sync';

const RATE_KEY = 'gpsUpdateRate';

/** Minimal `window.TacPhone` host stub: options store plus request recorder. */
function installWindowStub() {
    const values = new Map();
    const listeners = new Set();
    const requests = [];
    let failed = false;

    globalThis.window = {
        TacPhone: {
            options: {
                get: (app, key) => {
                    if (app !== MAP_APP) return undefined;
                    return values.get(key);
                },
                onDidChange: (listener) => {
                    listeners.add(listener);
                    return () => listeners.delete(listener);
                },
            },
            networking: {
                Request: (frame) => {
                    requests.push(frame);
                    return failed
                        ? Promise.reject(new Error('stub failure'))
                        : Promise.resolve({ ok: true });
                },
            },
            localization: {
                t: (key) => key,
            },
        },
    };

    return {
        requests,
        set: (key, value) => {
            if (value === undefined) {
                values.delete(key);
            } else {
                values.set(key, value);
            }

            for (const listener of [...listeners]) {
                listener({ app: MAP_APP });
            }
        },
        failNext: () => {
            failed = true;
        },
    };
}

function freshSync() {
    resetGpsUpdateRateSync();
    return startGpsUpdateRateSync();
}

export async function run() {
    // readGpsSettings validates the stored value.
    {
        const stub = installWindowStub();
        equal(readGpsSettings().updateRate, 10, 'No stored value falls back to 10 Hz');

        stub.set(RATE_KEY, 30);
        equal(readGpsSettings().updateRate, 30, 'A stored 30 is accepted');

        stub.set(RATE_KEY, 20);
        equal(readGpsSettings().updateRate, 10, 'A rate outside the choices falls back to 10 Hz');

        stub.set(RATE_KEY, '30');
        equal(readGpsSettings().updateRate, 10, 'A non-number falls back to 10 Hz');

        stub.set(RATE_KEY, undefined);
        equal(readGpsSettings().updateRate, 10, 'Removing the value falls back to the default');
    }

    // The sync sends the current rate once and only re-sends real rate changes.
    {
        const stub = installWindowStub();
        const unsubscribe = freshSync();

        equal(stub.requests.length, 1, 'The sync sends the current rate on start');
        equal(stub.requests[0].a, MAP_APP, 'The request targets the Map app');
        equal(stub.requests[0].c, 'SetGpsUpdateRate', 'The request uses the SetGpsUpdateRate command');
        equal(stub.requests[0].hz, 10, 'The default rate is 10 Hz');

        // Let the successful send mark the rate as sent.
        await Promise.resolve();
        await Promise.resolve();

        stub.set('terrainQuality', 'high');
        equal(stub.requests.length, 1, 'An unrelated option change does not re-send the rate');

        stub.set(RATE_KEY, 30);
        equal(stub.requests.length, 2, 'Changing the rate sends the new value');
        equal(stub.requests[1].hz, 30, 'The second request carries 30 Hz');

        // Let the successful send mark the new rate as sent.
        await Promise.resolve();
        await Promise.resolve();

        stub.set(RATE_KEY, 30);
        equal(stub.requests.length, 2, 'Setting the same value again does not re-send');

        stub.set('gpsAutoRepath', true);
        equal(stub.requests.length, 2, 'Another GPS option change does not re-send the rate');

        unsubscribe();
        stub.set(RATE_KEY, 10);
        equal(stub.requests.length, 2, 'After unsubscribing, changes are no longer sent');
    }

    // A failed send is not marked sent: the next option change retries the
    // current value, and a successful send still dedupes.
    {
        const originalWarn = console.warn;
        console.warn = () => {};
        let unsubscribe;
        let unsubscribe2;

        try {
            // The initial send fails, so the rate is still unsent.
            {
                const stub = installWindowStub();
                stub.failNext();
                unsubscribe = freshSync();

                stub.set('terrainQuality', 'high');
                equal(stub.requests.length, 2, 'An unrelated option change retries the failed send');
                equal(stub.requests[1].c, 'SetGpsUpdateRate', 'The retry uses the SetGpsUpdateRate command');
                equal(stub.requests[1].hz, 10, 'The retry carries the current rate');

                // Flush the rejected sends' microtasks so their warns fire
                // while console.warn is still suppressed.
                await Promise.resolve();
                await Promise.resolve();
            }

            // After a successful send the dedupe holds, and only real rate
            // changes re-send.
            {
                const stub = installWindowStub();
                unsubscribe2 = freshSync();

                // Let the successful send mark the rate as sent.
                await Promise.resolve();
                await Promise.resolve();

                stub.set('tilePreload', 1);
                equal(stub.requests.length, 1, 'An unrelated change does not re-send after a successful send');

                stub.set(RATE_KEY, 30);
                equal(stub.requests.length, 2, 'Changing the rate sends the new value');
                equal(stub.requests[1].hz, 30, 'The request carries the new rate');

                // Let the successful send mark the new rate as sent.
                await Promise.resolve();
                await Promise.resolve();

                stub.set(RATE_KEY, 30);
                equal(stub.requests.length, 2, 'Setting the same value again does not re-send');
            }
        } finally {
            console.warn = originalWarn;
            unsubscribe?.();
            unsubscribe2?.();
        }
    }

    // readGpsSettings still exposes the other GPS settings unchanged.
    {
        installWindowStub();
        const settings = readGpsSettings();
        equal(settings.rotateWithPlayer, true, 'rotateWithPlayer keeps its default');
        equal(settings.autoRepath, false, 'autoRepath keeps its default');
        equal(settings.speech, true, 'speech defaults to the current behaviour (on)');
        deepEqual(Object.keys(settings).sort(), ['autoRepath', 'rotateWithPlayer', 'speech', 'updateRate'],
            'GpsSettings carries exactly the four GPS settings');
    }
}
