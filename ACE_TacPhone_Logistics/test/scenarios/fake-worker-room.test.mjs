/**
 * Plan 11.4: Debug.SetRole { role: "worker" } on a Messaging fake player
 * (created with Messaging.Debug.AddFakePlayers) puts that uid into the
 * role map; the room of a following Debug.CreateTestRequest auto-joins
 * every worker, so the room's participants include the fake worker.
 */

import { assert, equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { fakePlayersForSide } from '../../../MessagingApp/test/lib/fake-players.mjs';
import {
    createTestRequest,
    debugReset,
    debugSetRole,
} from '../lib/logistics-commands.mjs';

export const name = 'fake-worker-room';
export const description = 'A Debug.SetRole fake worker is auto-joined to the test request room';

export async function run(context) {
    const { client, fake, self, options } = context;
    const timeout = options.timeout;

    // Start from a clean queue so the worker auto-join is observable.
    await debugReset(client, timeout);

    await fake.addFakePlayers();

    const worker = fakePlayersForSide(self.side)[0];
    assert(worker, `Need a same-side fake player (${self.side})`);

    const rolePush = await debugSetRole(
        client,
        'worker',
        self.uid,
        { uid: worker.uid, name: worker.name, timeout },
    );
    equal(rolePush.uid, worker.uid, 'The Role.Changed push must name the fake worker');
    equal(rolePush.role, 'worker', 'The fake player must be marked worker');

    // The test request runs through the normal CreateRequest path; the room
    // creation auto-joins every uid of the role map.
    const info = await createTestRequest(client, timeout);
    equal(info.description, 'Debug test request', 'Debug.CreateTestRequest must use its fixed description');
    equal(info.state, 'queued', 'The test request must start queued');
    ok(info.roomId.length > 0, 'The test request must get a room');

    const roomInfo = await fake.roomInfo(info.roomId);
    assert(
        roomInfo.participants.some(row => row[0] === worker.uid),
        'The room must include the fake worker',
    );
    assert(
        roomInfo.participants.some(row => row[0] === self.uid),
        'The room must include the requester',
    );

    // Leave the mission the way we found it.
    await debugSetRole(
        client,
        'player',
        self.uid,
        { uid: worker.uid, name: worker.name, timeout },
    );
    await debugReset(client, timeout);
}
