/**
 * Plan 11.5: SetRequestState driven by the local player. After
 * Debug.SetRole { role: "worker" } (empty uid override = self) the change
 * moves the state and appends the history entry; with the local player back
 * to "player" the same command produces the "workers only" Error push and no
 * upsert.
 */

import {
    equal,
    isString,
    matchString,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    NO_PUSH_WINDOW_MS,
    PUSH,
    createPositionRequest,
    debugSetRole,
    expectNoPush,
    setRequestState,
    waitForError,
} from '../lib/logistics-commands.mjs';

export const name = 'set-state';
export const description = 'Worker SetRequestState appends history; a player-role sender gets "workers only" and no upsert';

export async function run(context) {
    const { client, self, options } = context;
    const timeout = options.timeout;

    const request = await createPositionRequest(client, 'Live state request', [3000, 3000], timeout);

    await debugSetRole(client, 'worker', self.uid, { timeout });

    const packed = await setRequestState(client, request.id, 'packing', timeout);
    equal(packed.state, 'packing', 'SetRequestState must move the request to packing');
    equal(packed.history.length, 2, 'The packing change must append a second history entry');

    const entry = packed.history[1];
    equal(entry.state, 'packing', 'The history entry must record the new state');
    equal(entry.byUid, self.uid, 'The history entry must name the worker');
    equal(entry.byName, self.name, 'The history entry must use the worker name');
    isString(entry.at, 'The history entry must carry the epoch timestamp');
    matchString(entry.at, /^\d{9,11}$/, 'The history timestamp must be UTC epoch seconds');
    ok(Number(entry.at) >= Number(request.created), 'The history timestamp must not precede creation');

    // Back to player: the same change is now rejected.
    await debugSetRole(client, 'player', self.uid, { timeout });

    client.clearPushes([PUSH.upsert, PUSH.error]);
    await client.request(
        'SetRequestState',
        { requestId: request.id, state: 'delivering' },
        { timeout },
    );
    const error = await waitForError(client, 'SetRequestState', timeout);
    equal(
        error.message,
        'workers only',
        'A player-role sender must be rejected with the exact "workers only" message',
    );
    equal(error.requestId, request.id, 'The error push must carry the request id');

    await expectNoPush(
        client,
        PUSH.upsert,
        data => data.request?.id === request.id,
        NO_PUSH_WINDOW_MS,
        `the ${request.id} upsert`,
    );
}
