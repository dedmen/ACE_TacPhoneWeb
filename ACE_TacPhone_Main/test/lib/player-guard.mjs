/**
 * Player invincibility guard for the TacPhone live test suites.
 *
 * A scenario can wreck the shared test player (the vehicle air scenarios
 * teleport the player's craft 10 000 m up; a run that fails mid-scene can
 * leave it falling). A dead player ends the mission, and every suite after
 * that in the run loses its game. To keep a scenario's vehicle wreckage
 * from aborting the run, every live suite makes the local player immune to
 * damage (`player allowDamage false;`) at setup and restores it
 * (`player allowDamage true;`) when the suite ends.
 *
 * Installation goes through the debug-only `Debug.Eval` bridge (the same
 * bridge `script-error-guard.mjs` uses), so it needs an `__A3_DEBUG__` game
 * with the server-controlled "Allow debug mode" setting. Without it the
 * guard reports unavailable and the suite runs unprotected.
 *
 * The teardown is best-effort and never throws: cleanup must not mask the
 * suite's own result, and a game that died mid-suite has nothing left to
 * restore.
 *
 * The SQF snippets travel base64-encoded (`codeB64`), so quotes are fine.
 * They must stay macro-free and backslash-free, and must end in a value
 * expression (the bridge compiles them raw and reads back the last value).
 */

import { Buffer } from 'node:buffer';

import { WsClient, DEFAULT_URL } from './ws-client.mjs';

const ARM_CODE = [
    'if (isNull player) exitWith { false };',
    'player allowDamage false;',
].join('\n');

const DISARM_CODE = [
    'if (isNull player) exitWith { false };',
    'player allowDamage true;',
].join('\n');

async function evalInGame(client, code, timeout) {
    const codeB64 = Buffer.from(code, 'utf8').toString('base64');
    return client.request('Debug.Eval', { codeB64 }, { app: 'main', timeout });
}

/**
 * Makes the local player immune to damage, through `client` (any open
 * WsClient). The returned handle carries the client so the suite can pass
 * it to `finishPlayerGuard` at the end.
 *
 * @param {import('./ws-client.mjs').WsClient} client
 * @param {{timeout?: number}} [options]
 * @returns {Promise<{armed: true, client: import('./ws-client.mjs').WsClient} | {armed: false, reason: string}>}
 */
export async function armPlayerGuard(client, options = {}) {
    const timeout = options.timeout ?? 8000;
    let reply;

    try {
        reply = await evalInGame(client, ARM_CODE, timeout);
    } catch (error) {
        return { armed: false, reason: `game unreachable: ${error.message}` };
    }

    if (!reply || reply.ok === false) {
        return { armed: false, reason: reply?.error || 'Debug.Eval unavailable (non-debug build?)' };
    }

    console.log('Player guard: armed (player allowDamage false)');
    return { armed: true, client };
}

/**
 * Restores the local player's damage, releasing the guard. Best-effort: a
 * dead connection or a malformed reply logs a warning and never throws.
 *
 * @param {Awaited<ReturnType<typeof armPlayerGuard>> | null} guard
 * @param {{timeout?: number}} [options]
 * @returns {Promise<void>}
 */
export async function finishPlayerGuard(guard, options = {}) {
    if (!guard || !guard.armed) {
        return;
    }

    const timeout = options.timeout ?? 8000;

    try {
        const reply = await evalInGame(guard.client, DISARM_CODE, timeout);
        if (reply && reply.ok !== false) {
            console.log('Player guard: released (player allowDamage true)');
            return;
        }
        console.log(`Player guard: release refused (${reply?.error ?? 'unknown reply'})`);
    } catch {
        console.log('Player guard: release failed (game connection lost)');
    }
}

/**
 * Opens a dedicated WsClient for the guard when the caller has no client of
 * its own, mirroring `openGuardClient` in `script-error-guard.mjs`.
 *
 * @returns {Promise<import('./ws-client.mjs').WsClient | null>} null (with a
 * printed reason) when the game is not reachable.
 */
export async function openPlayerGuardClient(url = DEFAULT_URL, options = {}) {
    const client = new WsClient(url, {
        app: 'main',
        name: 'player-guard',
        connectTimeout: options.timeout ?? 8000,
        requestTimeout: options.timeout ?? 8000,
        pushTimeout: options.timeout ?? 8000,
    });

    try {
        await client.open();
        return client;
    } catch (error) {
        console.log(`Player guard: unavailable (no game connection: ${error.message})`);
        return null;
    }
}
