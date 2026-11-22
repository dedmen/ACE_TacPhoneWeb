/**
 * Plan 11.7: Debug.Reset clears the queue, the role map and the id counter
 * and pushes the empty Logistics.State snapshot. The snapshot replaces every
 * page's queue wholesale, so no per-request Logistics.Request.Remove is sent
 * (L-2). Each request's Messenger room is deleted before the state is
 * cleared (L-17): the "Logistics <id>" room must be gone from the
 * Messenger's room lists after the reset. A blank Error push follows the
 * snapshot: the web module treats an empty message as "clear", so a reset
 * also dismisses every page's error banner.
 */

import {
    deepEqual,
    equal,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    NO_PUSH_WINDOW_MS,
    PUSH,
    createPositionRequest,
    expectNoPush,
    listPublicRooms,
} from '../lib/logistics-commands.mjs';

export const name = 'debug-reset';
export const description =
    'Debug.Reset pushes the empty Logistics.State and the blank Error banner clear (no per-request removes) and deletes the request rooms';

export async function run(context) {
    const { client, fake, options } = context;
    const timeout = options.timeout;

    const request = await createPositionRequest(client, 'Live reset request', [5000, 5000], timeout);
    ok(request.roomId, 'The reset request must get a Messenger room');

    // Baseline: the room is in the Messenger before the reset.
    const before = await fake.roomInfo(request.roomId);
    equal(before.exists, true, 'The request room must exist before the reset');
    const listedBefore = await listPublicRooms(client, timeout);
    ok(
        listedBefore.some(room => room.id === request.roomId),
        'The request room must be listed before the reset',
    );

    client.clearPushes([PUSH.remove, PUSH.upsert, PUSH.state, PUSH.error]);
    await client.request('Debug.Reset', {}, { timeout });

    const snapshot = await client.waitForPush(
        PUSH.state,
        data => Array.isArray(data.requests) && data.requests.length === 0,
        timeout,
    );
    equal(snapshot.requests.length, 0, 'The post-reset snapshot must be empty');
    deepEqual(snapshot.roles, {}, 'The post-reset snapshot must carry an empty role map');

    // L-2: the snapshot replaces the queue wholesale; no per-request
    // Logistics.Request.Remove is sent.
    await expectNoPush(
        client,
        PUSH.remove,
        data => data.id === request.id,
        NO_PUSH_WINDOW_MS,
        'a per-request Remove push',
    );
    await expectNoPush(client, PUSH.upsert, undefined, NO_PUSH_WINDOW_MS, 'a post-reset upsert');

    // The reset's blank Error push (the web banner clear) must also arrive.
    const clear = await client.waitForPush(
        PUSH.error,
        data => data.request === 'Debug.Reset' && data.message === '',
        timeout,
    );
    equal(clear.message, '', 'the reset pushes the blank Error banner clear');

    // L-17: the request room is gone from the Messenger's room lists.
    const after = await fake.roomInfo(request.roomId);
    equal(after.exists, false, 'The request room must be deleted by the reset');
    const listedAfter = await listPublicRooms(client, timeout);
    ok(
        !listedAfter.some(room => room.id === request.roomId),
        'The request room must not be listed after the reset',
    );
}
