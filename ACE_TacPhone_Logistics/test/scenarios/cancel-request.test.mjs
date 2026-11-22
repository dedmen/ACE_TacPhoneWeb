/**
 * Plan 11.8: CancelRequest. The requester cancels their own open request
 * (state "cancelled" plus the history entry); a worker may cancel an open
 * request; cancelling a done (or already cancelled) request answers the exact
 * "already closed" error and pushes nothing.
 *
 * Closest verifiable variants: with one real player every request's requester
 * is the local player and Debug.CreateTestRequest has no uid override, so a
 * player-role NON-requester and a worker cancelling a FOREIGN request are not
 * reachable. The worker branch of the owner_or_worker requirement is covered
 * instead (a worker cancelling an open request); the player-role rejection of
 * the same gating family is covered by the "workers only" check in set-state.
 */

import {
    equal,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    NO_PUSH_WINDOW_MS,
    PUSH,
    cancelRequest,
    createPositionRequest,
    debugSetRole,
    expectNoPush,
    setRequestState,
    waitForError,
} from '../lib/logistics-commands.mjs';

export const name = 'cancel-request';
export const description = 'Requester and worker cancels; "already closed" on done/cancelled with no pushes';

export async function run(context) {
    const { client, self, options } = context;
    const timeout = options.timeout;

    // 1. The requester cancels their own open request.
    const own = await createPositionRequest(client, 'Live cancel own', [6000, 6000], timeout);
    const cancelled = await cancelRequest(client, own.id, timeout);
    equal(cancelled.state, 'cancelled', 'The requester must be able to cancel their own request');
    equal(cancelled.history.length, 2, 'The cancel must append a history entry');
    equal(cancelled.history[1].state, 'cancelled', 'The history entry must record the cancelled state');
    equal(cancelled.history[1].byUid, self.uid, 'The history entry must name the requester');

    // 2. The worker branch: a worker may cancel an open request.
    await debugSetRole(client, 'worker', self.uid, { timeout });
    const open = await createPositionRequest(client, 'Live cancel worker', [7000, 7000], timeout);
    const workerCancelled = await cancelRequest(client, open.id, timeout);
    equal(workerCancelled.state, 'cancelled', 'A worker must be able to cancel an open request');
    equal(workerCancelled.history[1].state, 'cancelled', 'The worker cancel must append the history entry');

    // 3. A done request is closed: the cancel answers "already closed".
    const finished = await createPositionRequest(client, 'Live cancel done', [8000, 8000], timeout);
    const done = await setRequestState(client, finished.id, 'done', timeout);
    equal(done.state, 'done', 'A worker must be able to finish a request');

    client.clearPushes([PUSH.upsert, PUSH.error]);
    await client.request('CancelRequest', { requestId: finished.id }, { timeout });
    const doneError = await waitForError(client, 'CancelRequest', timeout);
    equal(
        doneError.message,
        'already closed',
        'Cancelling a done request must answer the exact "already closed" message',
    );
    equal(doneError.requestId, finished.id, 'The error push must carry the request id');
    await expectNoPush(
        client,
        PUSH.upsert,
        data => data.request?.id === finished.id,
        NO_PUSH_WINDOW_MS,
        `the ${finished.id} upsert`,
    );

    // 4. Cancelling an already cancelled request is the same error.
    client.clearPushes([PUSH.upsert, PUSH.error]);
    await client.request('CancelRequest', { requestId: own.id }, { timeout });
    const againError = await waitForError(client, 'CancelRequest', timeout);
    equal(
        againError.message,
        'already closed',
        'Cancelling a cancelled request must answer "already closed"',
    );
    await expectNoPush(
        client,
        PUSH.upsert,
        data => data.request?.id === own.id,
        NO_PUSH_WINDOW_MS,
        `the ${own.id} upsert`,
    );

    // Leave the role map the way the suite found it.
    await debugSetRole(client, 'player', self.uid, { timeout });
}
