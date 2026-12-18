/**
 * Game-side run lock for the Messaging live suites.
 *
 * The live game is shared between concurrent sessions and subagents, and every
 * Messaging scenario starts with `fake.reset()` and the same fixed
 * `fake_1..fake_8` UIDs, so two concurrent runs destroy each other's fakes,
 * rooms and roster state. Before its scenarios a runner claims a
 * mission-namespace token through the debug-only `Debug.Eval` bridge (an
 * owner plus a `diag_tickTime` stamp) and releases it at the end. A claim that
 * is still fresh and owned by another run blocks the runner instead of letting
 * it wipe the other run's state; a token left behind by a killed run expires
 * after `LOCK_STALE_SECONDS` (a mission restart clears it with the namespace).
 *
 * Like the script error guard, the lock needs the debug bridge; without it the
 * lock reports unavailable and the suite runs unguarded. The token lives in
 * this machine's mission namespace, so it serializes runs against one mission
 * only, not runs against different listen servers.
 */

import { evalInGame } from '../../../ACE_TacPhone_Main/test/lib/script-error-guard.mjs';

const LOCK_VARIABLE = 'ace_tacphone_testRunLock';
const LOCK_STALE_SECONDS = 300;

/** A distinct owner token for one runner process invocation. */
export function makeRunOwner(suite) {
    return `${suite}-${process.pid}-${Date.now().toString(36)}`;
}

/** SQF: claim the token when it is free, foreign-and-stale, or malformed. */
function acquireCode(owner) {
    return [
        'private _ns = missionNamespace;',
        `private _owner = "${owner}";`,
        `private _lock = _ns getVariable ["${LOCK_VARIABLE}", []];`,
        'private _foreign = "";',
        'private _free = true;',
        `if (_lock isEqualType [] && {count _lock == 2} && {isText (_lock select 0)} && {isNumber (_lock select 1)} && {(_lock select 0) != _owner}) then {`,
        '    private _age = diag_tickTime - (_lock select 1);',
        `    if (_age >= 0 && {_age < ${LOCK_STALE_SECONDS}}) then {`,
        '        _free = false;',
        '        _foreign = _lock select 0;',
        '    };',
        '};',
        'if (_free) then {',
        `    _ns setVariable ["${LOCK_VARIABLE}", [_owner, diag_tickTime]];`,
        '};',
        '[_free, _foreign]',
    ].join('\n');
}

/** SQF: clear the token only when this run still owns it. */
function releaseCode(owner) {
    return [
        'private _ns = missionNamespace;',
        `private _lock = _ns getVariable ["${LOCK_VARIABLE}", []];`,
        'private _released = false;',
        `if (_lock isEqualType [] && {count _lock == 2} && {(_lock select 0) == "${owner}"}) then {`,
        '    _released = true;',
        `    _ns setVariable ["${LOCK_VARIABLE}", []];`,
        '};',
        '_released',
    ].join('\n');
}

/**
 * Claims the run lock in the game.
 *
 * @param {import('../../../ACE_TacPhone_Main/test/lib/ws-client.mjs').WsClient} client
 * @param {string} owner
 * @param {{timeout?: number}} [options]
 * @returns {Promise<{held: true, available: true} | {held: false, available: false} | {held: false, available: true, foreignOwner: string}>}
 */
export async function acquireRunLock(client, owner, options = {}) {
    const timeout = options.timeout ?? 8000;
    let reply;

    try {
        reply = await evalInGame(client, acquireCode(owner), timeout);
    } catch (error) {
        console.log(`Run lock: unavailable (${error.message})`);
        return { held: false, available: false };
    }

    if (!reply || reply.ok === false) {
        console.log(`Run lock: unavailable (${reply?.error || 'Debug.Eval unavailable'})`);
        return { held: false, available: false };
    }

    const [acquired, foreignOwner] = Array.isArray(reply.result) ? reply.result : [false, ''];

    if (!acquired) {
        return { held: false, available: true, foreignOwner: String(foreignOwner) };
    }

    return { held: true, available: true };
}

/** Releases the run lock; a cleanup failure never masks the suite result. */
export async function releaseRunLock(client, owner, options = {}) {
    const timeout = options.timeout ?? 5000;

    try {
        await evalInGame(client, releaseCode(owner), timeout);
    } catch {
        // The token expires on its own.
    }
}
