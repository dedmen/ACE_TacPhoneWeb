/**
 * Plan 11.6: a second page client (the messaging suite's multi-client
 * pattern) joins the request room with an empty invite key. The join is
 * accepted and its chat-state sync includes the room.
 *
 * Closest verifiable variant for "existing: true for the creator": JoinRoom
 * is relayed, so the server's existing-participant result never reaches the
 * page. The observable proof of that branch is used instead: the sync
 * succeeds, the room lists the local player, and the main client receives no
 * Room.Upsert re-broadcast (the existing-participant branch does not
 * broadcast the room again).
 */

import {
    assert,
    equal,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { collectChatState } from '../../../ACE_TacPhone_Main/test/lib/ws-client.mjs';
import {
    NO_PUSH_WINDOW_MS,
    createPositionRequest,
    expectNoPush,
} from '../lib/logistics-commands.mjs';

export const name = 'second-client-join';
export const description = 'A second page client joins the request room with an empty key; the sync includes it';

export async function run(context) {
    const { client, self, openClient, options } = context;
    const timeout = options.timeout;

    const request = await createPositionRequest(client, 'Live join request', [4000, 4000], timeout);

    const second = await openClient({ name: 'second-client-join' });

    try {
        const hello = await second.request('Hello', { visible: true }, { timeout });
        ok(hello?.ok, 'The secondary client must complete Hello');
        equal(hello.self?.uid, self.uid, 'Both page clients belong to the same game player');

        second.clearPushes(['ChatState.Room', 'ChatState.Done', 'Error']);
        client.clearPushes(['Room.Upsert']);
        await second.request(
            'JoinRoom',
            { roomId: request.roomId, inviteKey: '' },
            { timeout },
        );

        const { done, rooms } = await collectChatState(second, { clearBefore: false, timeout });
        const synced = rooms.get(request.roomId);
        ok(synced, 'The chat-state sync must include the request room');
        assert(
            synced.room.participants.some(participant => participant.uid === self.uid),
            'The synced room must list the local player',
        );
        ok(done.rooms >= 1, 'The sync must end with ChatState.Done');

        // The existing-participant branch does not re-broadcast the room.
        await expectNoPush(
            client,
            'Room.Upsert',
            data => data.room?.id === request.roomId,
            NO_PUSH_WINDOW_MS,
            'a Room.Upsert re-broadcast',
        );
    } finally {
        await second.close().catch(() => {});
    }
}
