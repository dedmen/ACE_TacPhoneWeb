/**
 * M-1: the server keeps a client-supplied `created` only when it is a sane
 * UTC epoch seconds string. A bogus value is stored as "" (the web row then
 * renders the time placeholder), a valid 10-digit value round-trips
 * unchanged, and a bogus `created` cannot reorder the queue: the numeric
 * `L-<n>` id (the web's primary queue order, L-3) is strictly increasing in
 * creation order regardless of the stored `created`.
 */

import {
    deepEqual,
    equal,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    createPositionRequest,
    debugReset,
    fetchSnapshot,
} from '../lib/logistics-commands.mjs';

export const name = 'created-sanitize';
export const description =
    'a bogus created stores "", a valid 10-digit created round-trips, and queue order follows the id, not created';

/** The numeric part of an `L-<n>` id (the web's primary queue order, L-3). */
function idNumber(id) {
    const match = /^L-(\d+)$/.exec(id);

    return match ? Number(match[1]) : NaN;
}

export async function run(context) {
    const { client, options, log } = context;
    const timeout = options.timeout;

    // 1. A bogus created is stored as "" — the web row renders the time
    //    placeholder — and the queued history entry carries the same "".
    const bogus = await createPositionRequest(client, 'M1 bogus created', [100, 100], timeout, 'abc');

    equal(bogus.created, '', 'a non-numeric created is stored as ""');
    equal(bogus.history[0].at, '', 'the creation history entry carries the sanitized created');

    // 2. A valid 10-digit epoch round-trips unchanged.
    const VALID_EPOCH = '1767225600';
    const valid = await createPositionRequest(client, 'M1 valid created', [110, 110], timeout, VALID_EPOCH);

    equal(valid.created, VALID_EPOCH, 'a valid 10-digit created round-trips unchanged');
    equal(valid.history[0].at, VALID_EPOCH, 'the creation history entry carries the valid created');

    // 3. Queue order is unchanged by a bogus created: the middle id stays in
    //    the middle even though a created-based sort (bogus = 0) would put it
    //    last. The boundary epochs (1e9 / 4e9) double as valid round-trips.
    const first = await createPositionRequest(client, 'M1 order old', [120, 120], timeout, '1000000000');
    const middle = await createPositionRequest(client, 'M1 order bogus', [130, 130], timeout, 'abc');
    const last = await createPositionRequest(client, 'M1 order new', [140, 140], timeout, '4000000000');

    equal(first.created, '1000000000', 'the lower boundary epoch round-trips');
    equal(last.created, '4000000000', 'the upper boundary epoch round-trips');
    equal(middle.created, '', 'the middle request keeps its bogus created sanitized');

    const snapshot = await fetchSnapshot(client, timeout);
    const idByDescription = {};

    for (const request of snapshot.requests) {
        idByDescription[request.description] = request.id;
    }

    deepEqual(
        [
            idByDescription['M1 order old'],
            idByDescription['M1 order bogus'],
            idByDescription['M1 order new'],
        ],
        [first.id, middle.id, last.id],
        'the snapshot carries the three order requests',
    );

    equal(
        idNumber(middle.id) > idNumber(first.id) && idNumber(last.id) > idNumber(middle.id),
        true,
        'the id numbers are strictly increasing in creation order, independent of created',
    );
    log?.(`Queue ids ${first.id} < ${middle.id} < ${last.id} despite the bogus created of ${middle.id}`);

    await debugReset(client, timeout);
}
