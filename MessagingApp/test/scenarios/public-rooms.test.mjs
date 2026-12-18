/**
 * Public rooms: creation, listing, the empty-key join, stale-key rejection,
 * the side rule and reset.
 *
 * A public room is a group room whose `inviteKey` is empty: any same-side
 * player can find it through `GetPublicRooms` and join it with an empty key.
 * The suite has one real player, so the non-member join states are produced
 * by leaving the room first (`RemoveParticipants` supports removing yourself).
 *
 * The different-side join denial itself needs a real second player on the
 * other side (fake players have no unit, so a request cannot be issued as
 * one); it is a manual two-client check, noted in the test README.
 */

import {
    assert,
    equal,
    includes,
    isString,
    matchString,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    fakePlayersForSide,
    uniqueRoomName,
} from '../lib/fake-players.mjs';
import { collectChatState } from '../../../ACE_TacPhone_Main/test/lib/ws-client.mjs';

export const name = 'public-rooms';
export const description = 'Public create, list, empty-key join, stale-key rejection, side rule and reset.';

async function createPublicRoom(client, name, playerUids) {
    client.clearPushes(['Room.Upsert', 'Error']);
    await client.request('CreateRoom', {
        room: { kind: 'group', name, playerUids, public: true },
    });

    const push = await client.waitForPush(
        'Room.Upsert',
        data => data.room?.kind === 'group' && data.room?.name === name,
    );

    ok(push, `Room.Upsert for the public room ${name}`);
    return push.room;
}

async function listPublicRooms(client) {
    client.clearPushes(['PublicRooms.State', 'Error']);
    await client.request('GetPublicRooms', {});

    const push = await client.waitForPush(
        null,
        data => {
            if (data?.c === 'Error' && data.request === 'GetPublicRooms') {
                return true;
            }

            return data?.c === 'PublicRooms.State' && Array.isArray(data.rooms);
        },
    );

    if (push.c === 'Error') {
        throw new Error(`GetPublicRooms failed: ${push.message}`);
    }

    return push.rooms;
}

async function leaveRoom(client, roomId, selfUid) {
    client.clearPushes(['Room.Upsert', 'Error']);
    await client.request('RemoveParticipants', {
        roomId,
        playerUids: [selfUid],
    });

    const push = await client.waitForPush(
        'Room.Upsert',
        data => data.removed === true && data.room?.id === roomId,
    );

    ok(push, 'Leaving the room should push Room.Upsert with removed: true');
}

export async function run(context) {
    const { client, fake, self, openClient } = context;

    await fake.reset();
    await fake.addFakePlayers();

    const sameSide = fakePlayersForSide(self.side);
    const otherSide = fakePlayersForSide(self.side === 'WEST' ? 'EAST' : 'WEST');
    assert(sameSide.length >= 1, `Need a same-side fake player (${self.side}).`);
    assert(otherSide.length >= 1, 'Need an opposite-side fake player.');

    const roomName = uniqueRoomName('T7 public');
    let second;

    try {
        // 1. Creating with `public: true` clears the invite key.
        const room = await createPublicRoom(client, roomName, [sameSide[0].uid]);
        equal(room.isPublic, true, 'The created room payload should carry isPublic: true');

        const info = await fake.roomInfo(room.id);
        equal(info.exists, true, 'Debug.RoomInfo should see the new room');
        equal(info.kind, 'group', 'The public room should be a group room');
        equal(info.inviteKey, '', 'A public room must have an empty invite key');
        equal(info.isPublic, true, 'Debug.RoomInfo should derive isPublic from the empty key');

        // 2. The public list names the room, its creator and its participants.
        const listed = await listPublicRooms(client);
        const listedRoom = listed.find(entry => entry.id === room.id);
        ok(listedRoom, 'GetPublicRooms should list the public room');
        equal(listedRoom.name, roomName, 'The listed room should keep its name');
        equal(listedRoom.kind, 'group', 'The listed room should be a group room');
        equal(listedRoom.createdBy, self.uid, 'The listed room should name its creator');
        includes(
            listedRoom.participants.map(participant => participant.uid),
            self.uid,
            'The local player should be a listed participant',
        );
        includes(
            listedRoom.participants.map(participant => participant.uid),
            sameSide[0].uid,
            'The fake participant should be listed',
        );

        // 3. Making it private regenerates the key; old keys stop working.
        client.clearPushes(['Room.Upsert', 'PublicRooms.State', 'Error']);
        await client.request('SetRoomPublic', { roomId: room.id, public: false });

        const privateUpsert = await client.waitForPush(
            'Room.Upsert',
            data => data.room?.id === room.id && data.room?.isPublic === false,
        );
        equal(privateUpsert.room.isPublic, false, 'The private toggle should flip isPublic off');

        const privateInfo = await fake.roomInfo(room.id);
        isString(privateInfo.inviteKey, 'The private room should have a key again');
        ok(privateInfo.inviteKey.length > 0, 'The regenerated key should not be empty');
        matchString(privateInfo.inviteKey, /^\d+-\d+$/, 'The regenerated key keeps the "n-n" format');
        equal(privateInfo.isPublic, false, 'Debug.RoomInfo should show the room as private');

        const noLongerListed = await listPublicRooms(client);
        assert(
            !noLongerListed.some(entry => entry.id === room.id),
            'The private room should leave the public list',
        );

        // Leave the room so the key-checked join path is reachable.
        await leaveRoom(client, room.id, self.uid);

        // The stale (public) key no longer matches the regenerated one. The
        // denial is identified by its command and the echoed room id; the
        // wording is not a contract.
        client.clearPushes('Error');
        await client.request('JoinRoom', { roomId: room.id, inviteKey: '' });
        const staleKeyError = await client.waitForPush(
            'Error',
            data => data.request === 'JoinRoom' && data.roomId === room.id,
        );
        ok(
            typeof staleKeyError.message === 'string' && staleKeyError.message.length > 0,
            'The stale-key denial should carry an error message',
        );

        // The fresh key from Debug.RoomInfo joins again.
        client.clearPushes(['ChatState.Room', 'ChatState.Done', 'Error']);
        await client.request('JoinRoom', { roomId: room.id, inviteKey: privateInfo.inviteKey });
        const { rooms: rejoined, done: rejoinedDone } = await collectChatState(client, { clearBefore: false });
        const rejoinedRoom = rejoined.get(room.id);
        ok(rejoinedRoom, 'Joining with the fresh key should sync the room');
        includes(
            rejoinedRoom.room.participants.map(participant => participant.uid),
            self.uid,
            'The fresh-key join should list the local player again',
        );
        ok(rejoinedDone.rooms >= 1, 'The fresh-key join should end with ChatState.Done');

        // 4. Public again: an empty key joins through the real join path.
        client.clearPushes(['Room.Upsert', 'PublicRooms.State', 'Error']);
        await client.request('SetRoomPublic', { roomId: room.id, public: true });
        const publicUpsert = await client.waitForPush(
            'Room.Upsert',
            data => data.room?.id === room.id && data.room?.isPublic === true,
        );
        equal(publicUpsert.room.isPublic, true, 'Re-publicizing should flip isPublic on');

        const listedAgain = await listPublicRooms(client);
        ok(
            listedAgain.some(entry => entry.id === room.id),
            'The room should be listed again once public',
        );

        await leaveRoom(client, room.id, self.uid);

        client.clearPushes(['ChatState.Room', 'ChatState.Done', 'Error']);
        await client.request('JoinRoom', { roomId: room.id });
        const { rooms: publicJoined, done: publicDone } = await collectChatState(client, { clearBefore: false });
        const publicJoinedRoom = publicJoined.get(room.id);
        ok(publicJoinedRoom, 'Joining a public room with an empty key should sync it');
        includes(
            publicJoinedRoom.room.participants.map(participant => participant.uid),
            self.uid,
            'The empty-key join should list the local player again',
        );
        ok(publicDone.rooms >= 1, 'The empty-key join should end with ChatState.Done');

        // 5. Mixed sides: the room drops out of the local side\'s list.
        await fake.setAllowEnemyChat(true);
        try {
            client.clearPushes(['Room.Upsert', 'PublicRooms.State', 'Error']);
            await client.request('AddParticipants', {
                roomId: room.id,
                playerUids: [otherSide[0].uid],
            });

            const mixedUpsert = await client.waitForPush(
                'Room.Upsert',
                data => data.room?.id === room.id
                    && (data.room.participants || []).some(participant => participant.uid === otherSide[0].uid),
            );
            ok(mixedUpsert, 'The opposite-side fake should join the room');

            const hiddenListed = await listPublicRooms(client);
            assert(
                !hiddenListed.some(entry => entry.id === room.id),
                'A mixed-side public room must not be listed for the local side',
            );

            client.clearPushes(['Room.Upsert', 'PublicRooms.State', 'Error']);
            await client.request('RemoveParticipants', {
                roomId: room.id,
                playerUids: [otherSide[0].uid],
            });
            await client.waitForPush(
                'Room.Upsert',
                data => data.room?.id === room.id
                    && !(data.room.participants || []).some(participant => participant.uid === otherSide[0].uid),
            );

            const listedRestored = await listPublicRooms(client);
            ok(
                listedRestored.some(entry => entry.id === room.id),
                'The room should be listed again after the opposite-side member leaves',
            );
        } finally {
            await fake.setAllowEnemyChat(false);
        }

        // 6. A fresh page client receives the current list.
        second = await openClient({ name: 'public-rooms-secondary' });
        try {
            const hello = await second.request('Hello', { visible: true });
            ok(hello?.ok, 'The secondary client should complete Hello');

            const secondaryPush = await (async () => {
                second.clearPushes(['PublicRooms.State', 'Error']);
                await second.request('GetPublicRooms', {});

                return second.waitForPush(
                    null,
                    data => {
                        if (data?.c === 'Error' && data.request === 'GetPublicRooms') {
                            return true;
                        }

                        return data?.c === 'PublicRooms.State' && Array.isArray(data.rooms);
                    },
                );
            })();

            if (secondaryPush.c === 'Error') {
                throw new Error(`GetPublicRooms failed for the secondary client: ${secondaryPush.message}`);
            }

            ok(
                (secondaryPush.rooms || []).some(entry => entry.id === room.id),
                'The fresh page should receive the current public list',
            );
        } finally {
            await second.close().catch(() => {});
            second = undefined;
        }

        // 7. A debug reset drops the room and its list entry.
        // The reset pushes a Room.Upsert with removed: true per room (no
        // PublicRooms.State), so the room is observed there, then the list.
        client.clearPushes(['Room.Upsert', 'PublicRooms.State', 'Error']);
        await fake.reset();

        const removedPush = await client.waitForPush(
            'Room.Upsert',
            data => data.removed === true && data.room?.id === room.id,
        );
        ok(removedPush, 'The debug reset should push Room.Upsert with removed: true for the room');

        const finalListed = await listPublicRooms(client);
        equal(finalListed.length, 0, 'After the reset no public rooms should remain');
    } finally {
        if (second) {
            await second.close().catch(() => {});
        }
    }
}
