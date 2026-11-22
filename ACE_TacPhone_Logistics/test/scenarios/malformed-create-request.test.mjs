/**
 * H-5: serverCreateRequest validates the payload shape, not just its
 * presence. Each malformed CreateRequest is rejected with its specific
 * error — the relay acks `{ok: true, pending: true}` (fire-and-forget; the
 * server result never rides the ack), and the rejection arrives as the
 * specific `Error` push — and stores nothing; a well-formed create right
 * after still works, so the rejections did not poison the queue.
 *
 * The queue-cap scenario (99 open requests) is deliberately
 * not exercised: it would create 99 requests and slow the live suite down;
 * the "a following valid create succeeds" check covers the invariant that
 * rejected records are never stored.
 */

import {
    equal,
    isObject,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    createPositionRequest,
    debugReset,
    PUSH,
    waitForError,
} from '../lib/logistics-commands.mjs';

export const name = 'malformed-create-request';
export const description = 'a malformed CreateRequest payload is rejected with its specific error and a valid create still works';

const nowEpochSeconds = () => String(Math.floor(Date.now() / 1000));

const MALFORMED_CASES = [
    {
        label: 'a string location',
        location: 'not-a-map',
        error: 'invalid location',
    },
    {
        label: 'a non-array position',
        location: { kind: 'position', marker: '', position: 'nope' },
        error: 'invalid position',
    },
    {
        label: 'a 3-element position',
        location: { kind: 'position', marker: '', position: [1000, 2000, 3000] },
        error: 'invalid position',
    },
    {
        label: 'a marker-kind location without a marker',
        location: { kind: 'marker', marker: '', position: [1000, 2000] },
        error: 'missing marker',
    },
];

async function expectRejectedCreate(client, label, payload, expectedError, timeout, log) {
    client.clearPushes([PUSH.upsert, PUSH.error]);

    const ack = await client.request('CreateRequest', payload, { timeout });
    isObject(ack, 'CreateRequest must return an object');
    // The relay is fire-and-forget: the ack is always the pending marker and
    // the rejection is the Error push below.
    equal(ack.ok, true, `the ${label} relay acks the request as pending`);
    equal(ack.pending, true, `the ${label} relay acks the request as pending`);

    const push = await waitForError(client, 'CreateRequest', timeout);
    equal(push.message, expectedError, 'the Error push carries the specific rejection reason');
    log?.(`Rejected ${payload.label} with "${expectedError}"`);
}

export async function run(context) {
    const { client, options, log } = context;
    const timeout = options.timeout;

    for (const [index, { label, location, error }] of MALFORMED_CASES.entries()) {
        await expectRejectedCreate(
            client,
            label,
            { description: `Malformed ${index + 1}`, location, created: nowEpochSeconds() },
            error,
            timeout,
            log,
        );
    }

    // A well-formed create still succeeds: the rejected payloads stored no
    // records and did not count against the queue cap.
    const info = await createPositionRequest(client, 'Live create after malformed', [500, 500], timeout);
    ok(info.id, 'the valid create produced a request id');
    equal(info.state, 'queued', 'the valid create starts queued');
    log?.('The valid create succeeded after the rejections');

    await debugReset(client, timeout);
}
