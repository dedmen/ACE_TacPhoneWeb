/**
 * G1: serverSetRequestState coerces the web-supplied requestId before using
 * it as a hashmap key. A non-string id must be rejected with "request gone" —
 * never abort the dispatch before the Error push (the suite's ScriptError
 * guard fails on that) — for both SetRequestState and CancelRequest (which
 * copies the inbound id through in fnc_serverHandleRequest). A valid state
 * change right after still works, so the rejections left nothing behind.
 */

import {
    equal,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    assertPendingAck,
    cancelRequest,
    createPositionRequest,
    debugReset,
    PUSH,
    waitForError,
} from '../lib/logistics-commands.mjs';

export const name = 'malformed-request-id';
export const description = 'a non-string requestId is rejected with "request gone" instead of aborting the dispatch';

const nowEpochSeconds = () => String(Math.floor(Date.now() / 1000));

// A JSON object is not a valid hashmap key (the pre-fix crash); the number
// and array ids are hashable and must take the same "request gone" path.
const MALFORMED_IDS = [
    { label: 'an object id', requestId: {} },
    { label: 'a number id', requestId: 42 },
    { label: 'an array id', requestId: ['L-1'] },
];

async function expectRejectedId(client, command, label, requestId, timeout, log) {
    client.clearPushes([PUSH.upsert, PUSH.error]);

    const payload = command === 'CancelRequest'
        ? { requestId, at: nowEpochSeconds() }
        : { requestId, state: 'packing', at: nowEpochSeconds() };
    const ack = await client.request(command, payload, { timeout });
    assertPendingAck(command, ack);

    const push = await waitForError(client, command, timeout);
    equal(push.message, 'request gone', `the ${label} is rejected as gone, not a silent dispatch abort`);
    log?.(`Rejected ${command} with ${label}: "request gone"`);
}

export async function run(context) {
    const { client, options, log } = context;
    const timeout = options.timeout;

    const info = await createPositionRequest(client, 'Malformed id target', [500, 600], timeout);
    ok(info.id, 'the target request exists');

    for (const { label, requestId } of MALFORMED_IDS) {
        await expectRejectedId(client, 'SetRequestState', label, requestId, timeout, log);
    }

    // CancelRequest copies the inbound requestId through to the same path.
    for (const { label, requestId } of MALFORMED_IDS) {
        await expectRejectedId(client, 'CancelRequest', label, requestId, timeout, log);
    }

    // The owner path still works (the local player created the target, so no
    // worker role is needed): the rejected ids stored nothing and left the
    // request cancellable through the very function they went through.
    const cancelled = await cancelRequest(client, info.id, timeout);
    equal(cancelled.state, 'cancelled', 'the valid owner cancel succeeds after the rejections');
    log?.('The valid owner cancel succeeded after the rejections');

    await debugReset(client, timeout);
}
