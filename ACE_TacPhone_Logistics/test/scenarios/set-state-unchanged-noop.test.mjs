/**
 * L-18: SetRequestState with the state the request is already in is a
 * server no-op: it answers ok, appends no history entry and pushes no
 * Logistics.Request.Upsert. A real change still appends exactly one entry,
 * so the history keeps a single "packing" record after the no-op.
 */

import {
    assert,
    equal,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    NO_PUSH_WINDOW_MS,
    PUSH,
    createPositionRequest,
    debugReset,
    debugSetRole,
    expectNoPush,
    fetchSnapshot,
    setRequestState,
} from '../lib/logistics-commands.mjs';

export const name = 'set-state-unchanged-noop';
export const description = 're-sending the current state answers ok with no upsert and no duplicate history entry';

export async function run(context) {
    const { client, self, options } = context;
    const timeout = options.timeout;

    await debugReset(client, timeout);

    const request = await createPositionRequest(client, 'Live state no-op request', [4500, 4500], timeout);

    await debugSetRole(client, 'worker', self.uid, { timeout });

    const packed = await setRequestState(client, request.id, 'packing', timeout);
    equal(packed.state, 'packing', 'The first change must move the request to packing');
    equal(packed.history.length, 2, 'The packing change must append one history entry');

    // The same state again: accepted, but a no-op on the server.
    client.clearPushes([PUSH.upsert, PUSH.error]);
    const ack = await client.request(
        'SetRequestState',
        { requestId: request.id, state: 'packing' },
        { timeout },
    );
    assert(
        ack?.ok === true,
        `The unchanged state must still be accepted: ${JSON.stringify(ack)}`,
    );

    await expectNoPush(
        client,
        PUSH.upsert,
        data => data.request?.id === request.id,
        NO_PUSH_WINDOW_MS,
        'the no-op upsert',
    );
    await expectNoPush(
        client,
        PUSH.error,
        data => data.request === 'SetRequestState',
        NO_PUSH_WINDOW_MS,
    );

    const snapshot = await fetchSnapshot(client, timeout);
    const listed = snapshot.requests.find(item => item.id === request.id);
    equal(listed.history.length, 2, 'The no-op must not append a second history entry');
    equal(
        listed.history.filter(entry => entry.state === 'packing').length,
        1,
        'The history must keep exactly one packing entry',
    );

    // Leave the role map and the queue the way the suite found it.
    await debugSetRole(client, 'player', self.uid, { timeout });
    await debugReset(client, timeout);
}
