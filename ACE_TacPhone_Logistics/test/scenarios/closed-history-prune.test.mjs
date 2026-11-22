/**
 * M-14: closed requests are pruned at the retention cap. The queue cap
 * limits open requests only, so the closed history must not grow without
 * bound: once more than LOGISTICS_CLOSED_HISTORY_CAP (25) records are
 * done/cancelled, the next close prunes the oldest one. The pruned id is
 * pushed as Logistics.Request.Remove (the subscribed client here receives
 * it) and is absent from a fresh GetLogisticsState snapshot while the other
 * 25 closed records are kept.
 */

import {
    equal,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    PUSH,
    cancelRequest,
    createPositionRequest,
    debugReset,
    fetchSnapshot,
} from '../lib/logistics-commands.mjs';

export const name = 'closed-history-prune';
export const description = 'the 26th closed request prunes the oldest (Remove push, absent from a fresh snapshot)';

const CAP = 25;

export async function run(context) {
    const { client, options } = context;
    const timeout = options.timeout;

    await debugReset(client, timeout);

    // 26 create + cancel pairs. The reset restarted the id counter at zero,
    // so the ids are L-1..L-26 and L-1 is the oldest closed record.
    const ids = [];

    for (let index = 1; index <= CAP + 1; index += 1) {
        const info = await createPositionRequest(
            client,
            `Live prune request ${index}`,
            [9000 + index, 9000],
            timeout,
        );
        equal(info.id, `L-${index}`, `The ${index}th create after a reset must take id L-${index}`);
        ids.push(info.id);
    }

    for (const id of ids) {
        const cancelled = await cancelRequest(client, id, timeout);
        equal(cancelled.state, 'cancelled', `${id} must be cancellable while open`);
    }

    // The 26th close pushed the closed history over the cap: the oldest
    // record was pruned and its Logistics.Request.Remove went out.
    const removed = await client.waitForPush(PUSH.remove, data => data.id === ids[0], timeout);
    equal(removed.id, ids[0], 'The prune must push the oldest closed id as removed');

    const snapshot = await fetchSnapshot(client, timeout);
    const listed = snapshot.requests.map(request => request.id);
    equal(listed.includes(ids[0]), false, 'The oldest closed id must be pruned from a fresh snapshot');
    for (const id of ids.slice(1)) {
        equal(listed.includes(id), true, `The retained closed id ${id} must still be in the snapshot`);
    }
    equal(snapshot.requests.length, CAP, 'Exactly the retention cap of closed records is kept');

    // Leave the queue the way the suite found it.
    await debugReset(client, timeout);
}
