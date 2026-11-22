/**
 * In-game phone control for the TacPhone live test suites.
 *
 * The in-game phone page is the hub's "local" client: the panels open in its
 * layout hold their interests for as long as the phone is up, so a scenario
 * that needs a given interest to itself must be able to close the panels that
 * hold it.
 *
 * A test client drives the in-game page through the debug-only `Debug.Eval`
 * bridge: the SQF snippet finds the phone's webbrowser control
 * (`ace_tacphone_appSection`) and evaluates page JS with
 * `ctrlWebBrowserAction ["ExecJS", ...]`. The JS runs through the host's
 * debug hook `window.__TACPHONE_DEBUG_EVAL__` (which refuses to run unless
 * the game reports debug) and travels base64, so quotes survive the SQF
 * string embedding intact.
 *
 * `ExecJS` has no readback, so `evalInGameBrowser` closes the loop inside
 * one `Debug.Eval`: the page JSON-stringifies the evaluated value and stores
 * it in a unique `missionNamespace` variable through a nested `Debug.Eval`
 * request (base64, so the LAN JSON pipe survives); the outer SQF probe
 * `waitUntil`s that variable and returns it, so the value arrives as the
 * reply of the very `Debug.Eval` the test sent.
 *
 * Closing a tab also updates the phone's saved layout through the host's
 * normal auto-save; nothing else on the phone is touched.
 *
 * Needs an `__A3_DEBUG__` game with the server-controlled "Allow debug mode"
 * setting and an open in-game phone; otherwise the helper throws and the
 * scenario falls back to its non-exclusive path.
 */

import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';

import { evalInGame } from './script-error-guard.mjs';

const POLL_INTERVAL_MS = 250;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Polls `Debug.GetInterests` until `predicate(interests)` is true.
 *
 * @param {import('./ws-client.mjs').WsClient} client
 * @param {(interests: Record<string, string[]>) => boolean} predicate
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>} whether the predicate became true in time.
 */
export async function waitForInterests(client, predicate, timeoutMs = 8000) {
    const start = Date.now();

    for (;;) {
        let reply = null;

        try {
            reply = await client.request('Debug.GetInterests', {}, { app: 'main', timeout: 4000 });
        } catch {
            // Unreachable this round; keep polling until the timeout.
        }

        if (reply && reply.ok === true && predicate(reply.interests)) {
            return true;
        }

        if (Date.now() - start >= timeoutMs) {
            return false;
        }

        await sleep(POLL_INTERVAL_MS);
    }
}

/**
 * Evaluates arbitrary JS in the in-game phone page and returns its result.
 *
 * The `code` is evaluated through the page's debug hook
 * `window.__TACPHONE_DEBUG_EVAL__`, so it runs in the page's global scope
 * (`window.TacPhone` and friends are reachable). The result must be
 * JSON-serializable (`undefined` comes back as `null`). A rejected promise
 * or a thrown error rejects with the in-page error message.
 *
 * @param {import('./ws-client.mjs').WsClient} client
 * @param {string} code the JS expression or statement list to evaluate
 * @param {{timeoutMs?: number}} [options] how long to wait for the page to
 *   answer, in milliseconds (default 10000)
 * @returns {Promise<unknown>} the JSON value the code evaluated to
 */
export async function evalInGameBrowser(client, code, options = {}) {
    const timeoutMs = options.timeoutMs ?? 10000;
    const waitSeconds = Math.max(3, Math.round(timeoutMs / 1000));
    const varName = `ace_tacphone_gameBrowserEval_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const codeB64 = Buffer.from(code, 'utf8').toString('base64');

    // Embedded in a double-quoted SQF string below, so single quotes only and
    // no backslashes: the wrapper builds the nested SQF with fromCharCode(34)
    // instead of double-quote literals.
    const js = [
        '(async function () {',
        `  var v = '${varName}';`,
        '  var dq = String.fromCharCode(34);',
        '  var finish = function (payload) {',
        "    var b64 = btoa(unescape(encodeURIComponent(payload)));",
        "    var inner = 'private _r = controlNull ctrlWebBrowserAction [' + dq + 'FromBase64' + dq + ', ' + dq + b64 + dq + ']; missionNamespace setVariable [' + dq + v + dq + ', _r]; 1';",
        '    window.TacPhone.networking.Request({ a: \'main\', c: \'Debug.Eval\', codeB64: btoa(unescape(encodeURIComponent(inner))) }).then(function () {}, function () {});',
        '  };',
        '  try {',
        `    var value = await window.__TACPHONE_DEBUG_EVAL__(atob('${codeB64}'));`,
        '    finish(JSON.stringify(value === undefined ? null : value));',
        '  } catch (error) {',
        '    finish(JSON.stringify({ __error: error instanceof Error ? error.message : String(error) }));',
        '  }',
        '})()',
    ].join(' ');

    const sqf = [
        `private _var = '${varName}';`,
        'missionNamespace setVariable [_var, ""];',
        'private _control = uiNamespace getVariable ["ace_tacphone_appSection", controlNull];',
        'if (isNull _control) exitWith { "no in-game browser control" };',
        `_control ctrlWebBrowserAction ["ExecJS", "${js}"];`,
        `private _deadline = diag_tickTime + ${waitSeconds};`,
        'waitUntil { (missionNamespace getVariable [_var, ""]) != "" || (diag_tickTime > _deadline) };',
        'private _result = missionNamespace getVariable [_var, ""];',
        'missionNamespace setVariable [_var, ""];',
        'if (_result == "") exitWith { "timed out waiting for the in-game page to answer" };',
        '_result',
    ].join('\n');

    const reply = await evalInGame(client, sqf, timeoutMs + 5000);

    if (!reply || reply.ok === false) {
        throw new Error(`Debug.Eval failed: ${reply?.error || 'no reply'}`);
    }

    const raw = reply.result;
    if (typeof raw !== 'string') {
        throw new Error(`Unexpected Debug.Eval result: ${String(raw)}`);
    }
    if (raw === 'no in-game browser control' || raw.startsWith('timed out')) {
        throw new Error(raw);
    }

    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new Error(`The in-game page returned a non-JSON result: ${raw}`);
    }

    if (parsed && typeof parsed === 'object' && '__error' in parsed) {
        throw new Error(`The in-game page JS failed: ${parsed.__error}`);
    }

    return parsed;
}

/**
 * Closes every in-game phone panel instance whose panel id matches (e.g.
 * "ACE_TacPhone_Map_GPS") by evaluating JS in the in-game page:
 * `window.TacPhone.panels.find(panelId)` → `panels.close(instanceId)`.
 *
 * The effect is verified by the caller (e.g. through `waitForInterests`);
 * this resolves once the page answered the evaluation and rejects if the
 * page JS failed.
 *
 * @param {import('./ws-client.mjs').WsClient} client
 * @param {string} panelId the flexlayout panel id of the app's panel
 */
export async function closeGamePhonePanels(client, panelId) {
    const js = `window.TacPhone.panels.find('${panelId}').forEach((p) => window.TacPhone.panels.close(p.instanceId))`;
    await evalInGameBrowser(client, js);
}
