/**
 * Plan 11.2: CreateRequest (fixed position, kind "position") answers the
 * pending ack and pushes a Logistics.Request.Upsert with state "queued", a
 * history of exactly one entry and a non-empty roomId (the request's
 * Messenger room). The location and requester fields round-trip.
 */

import {
    deepEqual,
    equal,
    isArray,
    isString,
    matchString,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { createPositionRequest } from '../lib/logistics-commands.mjs';

export const name = 'create-request';
export const description = 'CreateRequest (position) pushes a queued upsert with one history entry and a room';

const DESCRIPTION = 'Live test request';
const POSITION = [1000, 1000];

export async function run(context) {
    const { client, self, options } = context;
    const timeout = options.timeout;

    const info = await createPositionRequest(client, DESCRIPTION, POSITION, timeout);

    // Stash for the request-room scenario when the full suite runs; a
    // standalone run of that scenario creates its own request.
    context.logistics = context.logistics ?? {};
    context.logistics.lastRequest = { id: info.id, roomId: info.roomId };

    matchString(info.id, /^L-\d+$/, 'The request id must use the L-<counter> format');
    equal(info.description, DESCRIPTION, 'The description must round-trip');
    equal(info.state, 'queued', 'A new request must start queued');
    deepEqual(
        info.location,
        { kind: 'position', marker: '', position: POSITION },
        'The position location must round-trip with an empty marker',
    );
    equal(info.requesterUid, self.uid, 'The requester must be the local player');
    equal(info.requesterName, self.name, 'The requester name must be the local name');
    isString(info.created, 'created must be a string');
    matchString(info.created, /^\d{9,11}$/, 'created must be UTC epoch seconds');

    isArray(info.history, 'history must be an array');
    equal(info.history.length, 1, 'A new request must have exactly one history entry');
    deepEqual(
        info.history[0],
        {
            state: 'queued',
            byUid: self.uid,
            byName: self.name,
            at: info.created,
        },
        'The history entry must record the queued state at creation time',
    );

    isString(info.roomId, 'roomId must be a string');
    ok(info.roomId.length > 0, 'Creating a request must create its Messenger room');
}
