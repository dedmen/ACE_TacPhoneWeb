/**
 * ScriptError guard for the TacPhone live test suites.
 *
 * Live suites run against a live game, and a scenario can make SQF raise a
 * script error while every scenario still passes (the assertions cover the
 * web side; the game only logs the error to the RPT). This guard installs a
 * mission-level `ScriptError` event handler in the game before the scenarios
 * run, records every error raised during the suite, and removes the handler
 * afterwards. Any recorded error fails the suite.
 *
 * Installation goes through the debug-only `Debug.Eval` bridge (the same
 * bridge `tacphone-eval.mjs` uses), so it needs an `__A3_DEBUG__` game with
 * the server-controlled "Allow debug mode" setting. Without it the guard
 * reports unavailable and the suite runs unguarded.
 *
 * Game-side state (missionNamespace):
 *   ace_tacphone_testScriptErrors        array of [text, file, line]
 *   ace_tacphone_testScriptErrorHandler  mission EH id (0 when absent)
 *
 * The SQF snippets travel base64-encoded (`codeB64`), so quotes are fine.
 * They must stay macro-free and backslash-free, and must end in a value
 * expression (the bridge compiles them raw and reads back the last value).
 */

import { Buffer } from 'node:buffer';

import { DEFAULT_URL, WsClient } from './ws-client.mjs';

const MAX_ERRORS = 200;

const ARM_CODE = [
    'private _ns = missionNamespace;',
    'private _stale = _ns getVariable ["ace_tacphone_testScriptErrorHandler", 0];',
    'if (_stale != 0) then {',
    '    removeMissionEventHandler ["ScriptError", _stale];',
    '};',
    '_ns setVariable ["ace_tacphone_testScriptErrors", []];',
    '_ns setVariable ["ace_tacphone_testScriptErrorHandler", addMissionEventHandler ["ScriptError", {',
    '    params ["_errorText", "_sourceFile", "_lineNumber"];',
    '    private _list = missionNamespace getVariable ["ace_tacphone_testScriptErrors", []];',
    `    if (count _list < ${MAX_ERRORS}) then {`,
    '        _list pushBack [_errorText, _sourceFile, _lineNumber];',
    '        missionNamespace setVariable ["ace_tacphone_testScriptErrors", _list];',
    '    };',
    '    false',
    '}]];',
    'true',
].join('\n');

const FINISH_CODE = [
    'private _ns = missionNamespace;',
    'private _list = _ns getVariable ["ace_tacphone_testScriptErrors", []];',
    'private _handler = _ns getVariable ["ace_tacphone_testScriptErrorHandler", 0];',
    'if (_handler != 0) then {',
    '    removeMissionEventHandler ["ScriptError", _handler];',
    '    _ns setVariable ["ace_tacphone_testScriptErrorHandler", 0];',
    '};',
    '_list',
].join('\n');

/**
 * Runs one SQF snippet through the debug-only `Debug.Eval` bridge and returns
 * the reply (`{ ok, result }` or `{ ok: false, error }`). The snippet must be
 * macro-free and backslash-free and must end in a value expression.
 */
export async function evalInGame(client, code, timeout) {
    const codeB64 = Buffer.from(code, 'utf8').toString('base64');
    return client.request('Debug.Eval', { codeB64 }, { app: 'main', timeout });
}

/**
 * Installs the guard in the game through `client` (any open WsClient).
 *
 * @param {import('./ws-client.mjs').WsClient} client
 * @param {{timeout?: number}} [options]
 * @returns {Promise<{armed: true, client: import('./ws-client.mjs').WsClient} | {armed: false, reason: string}>}
 */
export async function armScriptErrorGuard(client, options = {}) {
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

    console.log('Script error guard: armed');
    return { armed: true, client };
}

/**
 * Collects the recorded errors and removes the game-side handler.
 * Best-effort: a dead connection or a malformed reply yields `errors: null`
 * and never hides the suite's own result.
 *
 * @param {Awaited<ReturnType<typeof armScriptErrorGuard>> | null} guard
 * @param {{timeout?: number}} [options]
 * @returns {Promise<{errors: Array<{text: string, file: string, line: number}> | null}>}
 */
export async function finishScriptErrorGuard(guard, options = {}) {
    if (!guard || !guard.armed) {
        return { errors: null };
    }

    const timeout = options.timeout ?? 8000;
    let reply;

    try {
        reply = await evalInGame(guard.client, FINISH_CODE, timeout);
    } catch {
        return { errors: null };
    }

    if (!reply || reply.ok === false || !Array.isArray(reply.result)) {
        return { errors: null };
    }

    const errors = reply.result
        .filter(entry => Array.isArray(entry) && entry.length >= 2)
        .map(entry => ({ text: String(entry[0]), file: String(entry[1]), line: entry[2] }));

    if (errors.length === 0) {
        console.log('Script error guard: no script errors during the suite');
    }

    return { errors };
}

/**
 * Opens a dedicated WsClient for the guard — page-driven runners (Playwright
 * against the host page) have no suite client of their own. The game
 * WebSocket is on the default web-host URL regardless of the page URL.
 *
 * @returns {Promise<import('./ws-client.mjs').WsClient | null>} null (with a
 * printed reason) when the game is not reachable.
 */
export async function openGuardClient(url = DEFAULT_URL, options = {}) {
    const client = new WsClient(url, {
        app: 'main',
        name: 'script-error-guard',
        connectTimeout: options.timeout ?? 8000,
        requestTimeout: options.timeout ?? 8000,
        pushTimeout: options.timeout ?? 8000,
    });

    try {
        await client.open();
        return client;
    } catch (error) {
        console.log(`Script error guard: unavailable (no game connection: ${error.message})`);
        return null;
    }
}

/**
 * Prints the recorded errors. The caller sets `process.exitCode = 1`.
 */
export function reportScriptErrors(errors) {
    console.error(`\nScript errors during the test window (${errors.length}):`);
    errors.forEach((error, index) => {
        console.error(`  ${index + 1}. ${error.text} @ ${error.file}:${error.line}`);
    });
    console.error('The suite fails because of these. Rerun with --scenario to narrow it down.');
}
