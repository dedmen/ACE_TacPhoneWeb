/**
 * Plan 11.3: the request's Messenger room. Debug.RoomInfo shows a group-kind
 * room with an empty invite key and isPublic true, listing the requester as
 * a participant; the public room list (the surface that names the creator)
 * shows the requester as createdBy and the "Logistics <id>" name.
 *
 * The requester being the room creator is proven twice: the room is public
 * (SetRoomPublic inside the room creation only passes for the creator, the
 * requester) and the public list's createdBy field names the requester.
 */

import {
    assert,
    equal,
    isArray,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { createPositionRequest, listPublicRooms } from '../lib/logistics-commands.mjs';

export const name = 'request-room';
export const description = 'Request room: requester creator, group kind, empty invite key, isPublic';

export async function run(context) {
    const { client, fake, self, options } = context;
    const timeout = options.timeout;

    // Reuse the create-request room when running the full suite; create our
    // own when this scenario runs alone.
    let request = context.logistics?.lastRequest;

    if (!request) {
        const info = await createPositionRequest(client, 'Live room request', [2000, 2000], timeout);
        request = { id: info.id, roomId: info.roomId };
    }

    const info = await fake.roomInfo(request.roomId);
    equal(info.exists, true, 'Debug.RoomInfo must see the request room');
    equal(info.kind, 'group', 'The request room must be a group room');
    equal(info.inviteKey, '', 'The request room must have an empty invite key');
    equal(info.isPublic, true, 'Debug.RoomInfo must derive isPublic from the empty key');
    isArray(info.participants, 'Debug.RoomInfo must carry the participant rows');
    assert(
        info.participants.some(row => row[0] === self.uid),
        'The requester must be a participant of their own room',
    );

    const listed = await listPublicRooms(client, timeout);
    const entry = listed.find(room => room.id === request.roomId);
    ok(entry, 'The request room must be listed for the local side');
    equal(entry.name, `Logistics ${request.id}`, 'The room must be named "Logistics <id>"');
    equal(entry.kind, 'group', 'The listed room must be a group room');
    equal(entry.createdBy, self.uid, 'The room creator must be the requester');
    assert(
        entry.participants.some(participant => participant.uid === self.uid),
        'The listed participants must include the requester',
    );
}
