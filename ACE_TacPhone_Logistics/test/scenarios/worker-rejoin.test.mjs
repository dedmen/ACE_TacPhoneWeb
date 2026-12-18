/**
 * H-3: the worker re-join path is idempotent. A worker re-asserts the stored
 * role on every (re)connect (LogisticsModule.syncWithServer), so the server's
 * addWorker path runs for a uid that is already a participant. A request must
 * never get a second room or a duplicated participant, the re-assert returns
 * ok, and no `Error` push arrives.
 *
 * With the unchanged-role no-op (M-8) a pure re-assert returns before the
 * room loop, so this scenario also runs the role map through
 * worker -> player -> worker: the final switch is a real change, so the room
 * loop re-runs addWorker against a room the worker is still in (Messenger has
 * no leave-room command) and must hit the already-participant branch.
 */

import {
    assert,
    equal,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    createTestRequest,
    debugReset,
    expectNoPush,
    fetchSnapshot,
    listPublicRooms,
    NO_PUSH_WINDOW_MS,
    PUSH,
    sendDebugRole,
    waitForRoleChanged,
} from '../lib/logistics-commands.mjs';

export const name = 'worker-rejoin';
export const description = 'worker re-join: no second room, no duplicate participant, ok, no error';

export async function run(context) {
    const { client, fake, self, options } = context;
    const timeout = options.timeout;

    await debugReset(client, timeout);

    const info = await createTestRequest(client, timeout);
    ok(info.roomId.length > 0, 'The test request must get a room');

    const roomName = `Logistics ${info.id}`;
    const listRequestRooms = async () =>
        (await listPublicRooms(client, timeout)).filter(room => room.name === roomName);
    const selfParticipantCount = async () => {
        const roomInfo = await fake.roomInfo(info.roomId);
        return roomInfo.participants.filter(row => row[0] === self.uid).length;
    };

    // Worker: the request room auto-joins every worker, including the local
    // player (the requester).
    const workerAck = await sendDebugRole(client, 'worker', timeout);
    assert(
        workerAck?.ok === true,
        `Debug.SetRole worker must be accepted: ${JSON.stringify(workerAck)}`,
    );
    await waitForRoleChanged(client, self.uid, 'worker', timeout);
    equal(await selfParticipantCount(), 1, 'The worker must be in the room exactly once');
    equal((await listRequestRooms()).length, 1, 'The request must have exactly one room');

    // The unchanged re-assertion: the ack returns without a room scan and
    // without a push.
    client.clearPushes([PUSH.roleChanged, PUSH.error]);
    const reassertAck = await sendDebugRole(client, 'worker', timeout);
    assert(
        reassertAck?.ok === true,
        `Debug.SetRole worker must be accepted: ${JSON.stringify(reassertAck)}`,
    );
    await expectNoPush(
        client,
        PUSH.roleChanged,
        data => data.uid === self.uid,
        NO_PUSH_WINDOW_MS,
        'the unchanged re-assertion',
    );
    await expectNoPush(
        client,
        PUSH.error,
        data => data.request === 'Debug.SetRole',
        NO_PUSH_WINDOW_MS,
    );
    equal((await listRequestRooms()).length, 1, 'The re-assertion must not create a second room');
    equal(
        await selfParticipantCount(),
        1,
        'The re-assertion must not duplicate the participant',
    );

    // player -> worker re-runs the room loop on a real role change; the
    // worker is still a participant, so the addWorker already-participant
    // branch must fire (the H-3 guard shape).
    const playerAck = await sendDebugRole(client, 'player', timeout);
    assert(
        playerAck?.ok === true,
        `Debug.SetRole player must be accepted: ${JSON.stringify(playerAck)}`,
    );
    await waitForRoleChanged(client, self.uid, 'player', timeout);

    const rejoinAck = await sendDebugRole(client, 'worker', timeout);
    assert(
        rejoinAck?.ok === true,
        `Debug.SetRole worker must be accepted: ${JSON.stringify(rejoinAck)}`,
    );
    await waitForRoleChanged(client, self.uid, 'worker', timeout);
    equal(
        (await listRequestRooms()).length,
        1,
        'The worker re-join must not create a second room',
    );
    equal(
        await selfParticipantCount(),
        1,
        'The worker re-join must not duplicate the participant',
    );
    await expectNoPush(
        client,
        PUSH.error,
        data => data.request === 'Debug.SetRole',
        NO_PUSH_WINDOW_MS,
    );

    const snapshot = await fetchSnapshot(client, timeout);
    equal(snapshot.roles[self.uid], 'worker', 'The snapshot must still show the worker role');

    // Leave the mission the way we found it.
    const exitAck = await sendDebugRole(client, 'player', timeout);
    assert(
        exitAck?.ok === true,
        `Debug.SetRole player must be accepted: ${JSON.stringify(exitAck)}`,
    );
    await waitForRoleChanged(client, self.uid, 'player', timeout);
    await debugReset(client, timeout);
}
