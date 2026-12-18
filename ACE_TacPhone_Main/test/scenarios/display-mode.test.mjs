/**
 * Exercises the main-app display-mode debug command used by the Messaging
 * presence scenarios and by the host test suite.
 *
 * The command actually calls openDisplay, so the phone briefly changes mode.
 * The scenario restores CLOSED in a finally block.
 *
 * The live game is shared, and this scenario cycles every mode, so it needs
 * the phone CLOSED at start; a phone someone else has open is left alone and
 * the scenario skips.
 */

import { assert, equal } from '../lib/assertions.mjs';
import { evalInGame } from '../lib/script-error-guard.mjs';
import { skip } from '../lib/skip.mjs';

export const name = 'display-mode';
export const description = 'Debug.SetLocalDisplayMode CLOSED/HUD/DIALOG/HIDDEN';

export const requiresDebug = true;

const COMMAND = 'Debug.SetLocalDisplayMode';
const MODES = ['CLOSED', 'HUD', 'DIALOG', 'HIDDEN'];

async function setMode(client, mode) {
    return client.request(COMMAND, { mode }, { timeout: 15000 });
}

export async function run({ client }) {
    // Probe the shared game state before touching it: 0 is CLOSED.
    const probe = await evalInGame(client, 'ace_tacphone_currentShowMode');

    if (!probe || probe.ok === false || !Number.isInteger(probe.result)) {
        throw new Error(`Could not probe the in-game phone state: ${JSON.stringify(probe)}`);
    }

    if (probe.result !== 0) {
        skip(`the in-game phone is not closed (mode ${probe.result}); close it before running the display-mode scenario`);
    }

    const invalid = await setMode(client, 'BOGUS');

    assert(invalid?.ok === false, 'An unknown display mode must be rejected');

    try {
        for (const mode of MODES) {
            const result = await setMode(client, mode);

            equal(result?.ok, true, `${COMMAND} failed for ${mode}: ${result?.error || 'unknown error'}`);
            equal(result?.mode, mode, `${COMMAND} returned the wrong mode`);
        }
    } finally {
        // Leave the phone as the test found it (the runner starts with it closed).
        await setMode(client, 'CLOSED').catch(() => {});
    }
}
