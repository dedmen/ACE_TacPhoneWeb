/**
 * M-2: the GetLogisticsState snapshot is scoped to the requesting player.
 * Two page clients connect (the multi-client pattern from
 * second-client-join): the main client (A) sends GetLogisticsState and
 * receives its Logistics.State snapshot, while the second client (B)
 * receives no Logistics.State within the quiet window.
 *
 * Topology: a player-scoped push is delivered to the requesting player's
 * machine, whose in-game hub then fans it out to every web page of that
 * player. The B-negative therefore only discriminates across players (the
 * second page on another player's machine); with both pages on one player
 * the fan-out delivers the snapshot to B as well. In that single-player
 * topology the scenario SKIPS (the runner reports SKIP, not FAIL) and runs
 * for real on an MP host where the second client is another player.
 */

import {
    assert,
    isObject,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { skip } from '../../../ACE_TacPhone_Main/test/lib/skip.mjs';
import {
    expectNoPush,
    fetchSnapshot,
    NO_PUSH_WINDOW_MS,
    PUSH,
} from '../lib/logistics-commands.mjs';

export const name = 'state-snapshot-targeting';
export const description = 'GetLogisticsState targets the requesting page; the second page gets no snapshot';

export async function run(context) {
    const { client, openClient, options, self } = context;
    const timeout = options.timeout;

    const second = await openClient({ name: 'state-snapshot-targeting' });

    try {
        const hello = await second.request('Hello', { visible: true }, { timeout });
        ok(hello?.ok, 'The secondary client must complete Hello');

        // The B-negative only discriminates across players. When the second
        // page belongs to the same player (single-player runs), the hub's
        // fan-out delivers the snapshot to it too, so the assertion cannot
        // pass — skip instead of failing.
        if (hello?.self?.uid && self?.uid && hello.self.uid === self.uid) {
            skip('second client is the same player; the hub fans the targeted push out to all of the player\'s pages (needs an MP host with a second player)');
        }

        // Drain stale snapshots so the window below only sees the push of
        // this request.
        second.clearPushes([PUSH.state, PUSH.error]);

        const snapshot = await fetchSnapshot(client, timeout);
        assert(Array.isArray(snapshot.requests), 'The snapshot must carry a requests array');
        isObject(snapshot.roles, 'The snapshot must carry the roles map');

        await expectNoPush(
            second,
            PUSH.state,
            data => Array.isArray(data.requests),
            NO_PUSH_WINDOW_MS,
            'the targeted snapshot',
        );
    } finally {
        await second.close().catch(() => {});
    }
}
