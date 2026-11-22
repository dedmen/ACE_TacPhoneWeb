/**
 * M-8: an unchanged SetRole is a server no-op. After the first
 * `Debug.SetRole worker`, the second identical call returns `{ok: true}`
 * without the worker room scan and without a `Logistics.Role.Changed` push;
 * the role map still shows the worker role. A real change (back to player)
 * still pushes.
 */

import {
    assert,
    equal,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    debugReset,
    expectNoPush,
    fetchSnapshot,
    NO_PUSH_WINDOW_MS,
    PUSH,
} from '../lib/logistics-commands.mjs';

export const name = 'setrole-unchanged-noop';
export const description = 'an unchanged Debug.SetRole worker returns ok and pushes nothing';

export async function run(context) {
    const { client, self, options } = context;
    const timeout = options.timeout;

    await debugReset(client, timeout);

    const expectRoleChanged = async (role) => {
        const push = await client.waitForPush(null, data => {
            if (data?.c === PUSH.error && data.request === 'Debug.SetRole') return true;
            return data?.c === PUSH.roleChanged && data.uid === self.uid && data.role === role;
        }, timeout);

        if (push.c === PUSH.error) {
            throw new Error(`Debug.SetRole failed: ${push.message}`);
        }

        return push;
    };

    const first = await client.request('Debug.SetRole', { role: 'worker' }, { timeout });
    assert(first?.ok === true, 'The first Debug.SetRole worker must be accepted');
    await expectRoleChanged('worker');

    // The unchanged re-assertion: ok, but no push of any kind.
    client.clearPushes([PUSH.roleChanged, PUSH.error]);
    const second = await client.request('Debug.SetRole', { role: 'worker' }, { timeout });
    assert(
        second?.ok === true,
        `The unchanged Debug.SetRole worker must still be accepted: ${JSON.stringify(second)}`,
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

    const snapshot = await fetchSnapshot(client, timeout);
    equal(snapshot.roles[self.uid], 'worker', 'The role map must still show the worker role');

    // A real change still pushes.
    const third = await client.request('Debug.SetRole', { role: 'player' }, { timeout });
    assert(third?.ok === true, 'The Debug.SetRole player must be accepted');
    await expectRoleChanged('player');

    await debugReset(client, timeout);
}
