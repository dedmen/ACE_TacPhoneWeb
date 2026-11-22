/**
 * Plan 11.1: GetLogisticsState after acquiring the interest produces a
 * Logistics.State snapshot. The suite setup reset the queue, so the snapshot
 * starts empty. The local role becomes visible in the roles map after a
 * SetRole, and is removed again when the role goes back to "player".
 */

import {
    assert,
    equal,
    isArray,
    isObject,
    isString,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    INTEREST,
    fetchSnapshot,
    setInterest,
    setLocalRole,
} from '../lib/logistics-commands.mjs';

export const name = 'initial-state';
export const description = 'GetLogisticsState after the interest: empty snapshot, local role visible in roles';

export async function run(context) {
    const { client, self, options } = context;
    const timeout = options.timeout;

    const acquired = await setInterest(client, true);
    equal(acquired?.ok, true, `Interest.Set must accept ${INTEREST}`);

    const first = await fetchSnapshot(client, timeout);
    isArray(first.requests, 'Logistics.State must carry a requests array');
    equal(first.requests.length, 0, 'After the suite reset the queue must be empty');
    isObject(first.roles, 'Logistics.State must carry the roles map');
    assert(
        Object.values(first.roles).every(role => role === 'worker'),
        'The roles map must only contain worker entries',
    );
    assert(
        !(self.uid in first.roles),
        'Before any SetRole the local uid must not have a role entry',
    );

    const rolePush = await setLocalRole(client, 'worker', self.uid, timeout);
    equal(rolePush.uid, self.uid, 'The Role.Changed push must carry the local uid');
    equal(rolePush.role, 'worker', 'The Role.Changed push must carry the new role');
    isString(rolePush.name, 'The Role.Changed push must carry the player name');

    const second = await fetchSnapshot(client, timeout);
    equal(
        second.roles[self.uid],
        'worker',
        'The snapshot roles map must show the local worker role',
    );

    // Back to player: the role entry is deleted (Messenger has no leave-room
    // command, so only the role map is cleared).
    await setLocalRole(client, 'player', self.uid, timeout);
    const third = await fetchSnapshot(client, timeout);
    assert(
        !(self.uid in third.roles),
        'Switching back to player must remove the role entry',
    );
}
