/**
 * Unit tests for the host-internal helpers.
 *
 * `normalizeGamePath` is pure string work. `withTimeout` is tested on the
 * settle-fast paths (timer-free) plus the reject path, which is the one
 * place in the unit tier that needs a real timer: a promise that never
 * settles can only time out, so the outcome is race-free.
 */

import { assert, equal } from '../lib/assertions.mjs';
import { normalizeGamePath, withTimeout } from '../../src/Backend/Internal.ts';

export const name = 'internal';
export const description = 'withTimeout settle/timeout semantics and game path normalization';

export async function run() {
    // ------------------------------------------------------------------
    // normalizeGamePath: backslashes, no leading slash, lower case.
    // ------------------------------------------------------------------
    {
        equal(normalizeGamePath('C:/A/B'), 'c:\\a\\b', 'slashes and case');
        equal(normalizeGamePath('/z/ace/addons/tacphone/apps/map.js'), 'z\\ace\\addons\\tacphone\\apps\\map.js', 'leading slash stripped');
        equal(normalizeGamePath('  \\Z\\Ace\\X  '), 'z\\ace\\x', 'surrounding whitespace trimmed');
        equal(normalizeGamePath('\\\\server\\share'), 'server\\share', 'multiple leading backslashes stripped');
    }

    // ------------------------------------------------------------------
    // withTimeout resolves when the promise settles first.
    // ------------------------------------------------------------------
    {
        equal(await withTimeout(Promise.resolve(42), 5000, 'fast resolve'), 42, 'a fast resolve wins');

        const rejected = withTimeout(Promise.reject(new Error('original')), 5000, 'fast reject');
        const error = await rejected.then(() => undefined, e => e);
        equal(error.message, 'original', 'a fast reject passes the original error');
    }

    // ------------------------------------------------------------------
    // withTimeout rejects when the promise does not settle in time.
    // ------------------------------------------------------------------
    {
        let release;
        const slow = new Promise(resolve => { release = resolve; });

        const outcome = await withTimeout(slow, 20, 'the slow thing')
            .then(() => undefined, error => error);

        assert(outcome instanceof Error, 'the timeout rejects');
        assert(String(outcome.message).includes('the slow thing'), 'the description is in the message');
        assert(String(outcome.message).includes('20 ms'), 'the budget is in the message');

        // A late settle after the timeout is ignored.
        release('late');
        const late = await withTimeout(new Promise(() => {}), 1, 'late')
            .then(() => 'resolved', () => 'timed-out');
        equal(late, 'timed-out', 'a promise that never settles always times out');
    }
}
