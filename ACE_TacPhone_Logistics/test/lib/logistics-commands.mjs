/**
 * Logistics command helpers for the live protocol suite.
 *
 * Every Logistics command is relayed to the mission server and answers
 * `{ ok: true, pending: true }`; the real result arrives as a push
 * (`Logistics.State`, `Logistics.Request.Upsert`, `Logistics.Request.Remove`,
 * `Logistics.Role.Changed` or `Error`). Each helper sends one command and
 * resolves with the matching push, throwing the game's message on an `Error`
 * push (rejected commands push `{ a, c: "Error", request, message, requestId? }`).
 */

import {
    AssertionError,
    equal,
    formatValue,
    isObject,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

/** Wire app name of the Logistics app. */
export const APP_NAME = 'ACE_TacPhone_Logistics';
/** The Messenger app, for the room boundary (rooms, public list). */
export const MESSAGING_APP = 'Messaging';
/** The information interest that makes the game produce queue pushes. */
export const INTEREST = 'ACE_TacPhone_Logistics.requests';

/** Push command names (mirror `ACE_TacPhone_Logistics/src/types.ts`). */
export const PUSH = Object.freeze({
    state: 'Logistics.State',
    upsert: 'Logistics.Request.Upsert',
    remove: 'Logistics.Request.Remove',
    roleChanged: 'Logistics.Role.Changed',
    error: 'Error',
});

/** Quiet window for the negative "no push arrived" checks. */
export const NO_PUSH_WINDOW_MS = 1500;

/** Current UTC epoch seconds as a string; the server stores it as-is. */
const nowEpochSeconds = () => String(Math.floor(Date.now() / 1000));

/** Asserts the relayed pending ack every accepted Logistics command returns. */
export function assertPendingAck(command, ack) {
    isObject(ack, `${command} must return an object`);
    equal(ack.ok, true, `${command} must be accepted`);
    equal(ack.pending, true, `${command} is relayed and must answer pending`);
}

/**
 * Fails if a matching push arrives within the window. Pushes land well inside
 * the window, so a quiet window is a reliable negative check. The queue must
 * already be drained of unrelated pushes of the same command before calling.
 */
export async function expectNoPush(client, command, predicate, windowMs = NO_PUSH_WINDOW_MS, label = '') {
    try {
        const push = await client.waitForPush(command, predicate, windowMs);
        throw new AssertionError(
            `Expected no ${command} push${label ? ` for ${label}` : ''}\n  received: ${formatValue(push)}`,
        );
    } catch (error) {
        if (error?.name !== 'WsTimeoutError') {
            throw error;
        }
    }
}

/** Waits for the `Error` push a rejected command of this name produces. */
export function waitForError(client, command, timeout) {
    return client.waitForPush(
        PUSH.error,
        data => data?.request === command,
        timeout,
    );
}

/** Acquire/release the queue interest through the main app. */
export function setInterest(client, active) {
    return client.request('Interest.Set', { interest: INTEREST, active }, { app: 'main' });
}

/** GetLogisticsState, resolving with the next Logistics.State snapshot. */
export async function fetchSnapshot(client, timeout) {
    client.clearPushes([PUSH.state, PUSH.error]);
    await client.request('GetLogisticsState', {}, { timeout });

    return client.waitForPush(
        PUSH.state,
        data => Array.isArray(data.requests),
        timeout,
    );
}

/**
 * A CreateRequest with a fixed position. Resolves with the pushed
 * requestInfo (the pending ack is checked, not returned). The optional
 * `created` overrides the client-supplied epoch (M-1 scenarios test bogus
 * and valid values).
 */
export async function createPositionRequest(client, description, position, timeout, created = nowEpochSeconds()) {
    client.clearPushes([PUSH.upsert, PUSH.error]);
    const ack = await client.request(
        'CreateRequest',
        { description, location: { kind: 'position', marker: '', position }, created },
        { timeout },
    );
    assertPendingAck('CreateRequest', ack);

    const push = await client.waitForPush(
        null,
        data => {
            if (data?.c === PUSH.error && data.request === 'CreateRequest') {
                return true;
            }

            return data?.c === PUSH.upsert && data.request?.description === description;
        },
        timeout,
    );

    if (push.c === PUSH.error) {
        throw new Error(`CreateRequest failed: ${push.message}`);
    }

    return push.request;
}

/** Debug.CreateTestRequest, resolving with the pushed requestInfo. */
export async function createTestRequest(client, timeout) {
    client.clearPushes([PUSH.upsert, PUSH.error]);
    const ack = await client.request('Debug.CreateTestRequest', { created: nowEpochSeconds() }, { timeout });
    assertPendingAck('Debug.CreateTestRequest', ack);

    const push = await client.waitForPush(
        null,
        data => {
            if (data?.c === PUSH.error && data.request === 'Debug.CreateTestRequest') {
                return true;
            }

            return data?.c === PUSH.upsert && data.request?.description === 'Debug test request';
        },
        timeout,
    );

    if (push.c === PUSH.error) {
        throw new Error(`Debug.CreateTestRequest failed: ${push.message}`);
    }

    return push.request;
}

/** SetRequestState, resolving with the updated requestInfo. */
export async function setRequestState(client, requestId, state, timeout) {
    client.clearPushes([PUSH.upsert, PUSH.error]);
    const ack = await client.request('SetRequestState', { requestId, state, at: nowEpochSeconds() }, { timeout });
    assertPendingAck('SetRequestState', ack);

    const push = await client.waitForPush(
        null,
        data => {
            if (data?.c === PUSH.error && data.request === 'SetRequestState') {
                return true;
            }

            return data?.c === PUSH.upsert && data.request?.id === requestId;
        },
        timeout,
    );

    if (push.c === PUSH.error) {
        throw new Error(`SetRequestState failed: ${push.message}`);
    }

    return push.request;
}

/** CancelRequest, resolving with the cancelled requestInfo. */
export async function cancelRequest(client, requestId, timeout) {
    client.clearPushes([PUSH.upsert, PUSH.error]);
    const ack = await client.request('CancelRequest', { requestId, at: nowEpochSeconds() }, { timeout });
    assertPendingAck('CancelRequest', ack);

    const push = await client.waitForPush(
        null,
        data => {
            if (data?.c === PUSH.error && data.request === 'CancelRequest') {
                return true;
            }

            return data?.c === PUSH.upsert && data.request?.id === requestId;
        },
        timeout,
    );

    if (push.c === PUSH.error) {
        throw new Error(`CancelRequest failed: ${push.message}`);
    }

    return push.request;
}

async function expectRoleChanged(client, command, uid, role, timeout) {
    const push = await client.waitForPush(
        null,
        data => {
            if (data?.c === PUSH.error && data.request === command) {
                return true;
            }

            return data?.c === PUSH.roleChanged && data.uid === uid && data.role === role;
        },
        timeout,
    );

    if (push.c === PUSH.error) {
        throw new Error(`${command} failed: ${push.message}`);
    }

    return push;
}

/**
 * Waits for the `Logistics.Role.Changed` push for `uid` carrying `role`,
 * throwing the game's message on an `Error` push for the role command.
 * Sends nothing; pair it with `sendDebugRole`, which does not assert the ack.
 */
export async function waitForRoleChanged(client, uid, role, timeout) {
    return expectRoleChanged(client, 'Debug.SetRole', uid, role, timeout);
}

/** Public SetRole for the local player; resolves with the Role.Changed push. */
export async function setLocalRole(client, role, selfUid, timeout) {
    client.clearPushes([PUSH.roleChanged, PUSH.error]);
    const ack = await client.request('SetRole', { role }, { timeout });
    assertPendingAck('SetRole', ack);

    return expectRoleChanged(client, 'SetRole', selfUid, role, timeout);
}

/**
 * Debug.SetRole, optionally for another uid (Messaging fake players). Without
 * `uid` the empty override keeps the normal path: the sender's own uid.
 * Resolves with the Role.Changed push.
 */
export async function debugSetRole(client, role, selfUid, { uid, name = '', timeout } = {}) {
    const expectedUid = uid || selfUid;

    client.clearPushes([PUSH.roleChanged, PUSH.error]);
    const ack = await client.request(
        'Debug.SetRole',
        { role, ...(uid ? { uid, name } : {}) },
        { timeout },
    );
    assertPendingAck('Debug.SetRole', ack);

    return expectRoleChanged(client, 'Debug.SetRole', expectedUid, role, timeout);
}

/**
 * Debug.SetRole without asserting the ack: the unchanged-role no-op (M-8)
 * answers `{ ok: true }` without the `pending` flag, so `debugSetRole`'s
 * pending check does not fit re-assertions. Resolves with the raw ack; the
 * caller asserts what it needs and waits for the push itself
 * (`waitForRoleChanged` or `expectNoPush`).
 */
export async function sendDebugRole(client, role, timeout) {
    return client.request('Debug.SetRole', { role }, { timeout });
}

/**
 * Debug.Reset, resolving with the empty Logistics.State snapshot. A blank
 * Error push (the banner clear) follows the snapshot; it is consumed here so
 * it does not linger in the queue for the next scenario (waitForPush also
 * matches already-queued pushes). Throws the game's message on a rejected
 * reset (non-debug build or debug mode disabled).
 */
export async function debugReset(client, timeout) {
    client.clearPushes([PUSH.state, PUSH.error]);
    const ack = await client.request('Debug.Reset', {}, { timeout });
    assertPendingAck('Debug.Reset', ack);

    const push = await client.waitForPush(
        null,
        data => {
            // A rejected reset pushes a non-empty message; the blank clear
            // push only follows a successful reset, after the snapshot.
            if (data?.c === PUSH.error && data.request === 'Debug.Reset' && data.message !== '') {
                return true;
            }

            return data?.c === PUSH.state
                && Array.isArray(data.requests)
                && data.requests.length === 0;
        },
        timeout,
    );

    if (push.c === PUSH.error) {
        throw new Error(`Debug.Reset failed: ${push.message}`);
    }

    await client.waitForPush(
        PUSH.error,
        data => data?.request === 'Debug.Reset' && data.message === '',
        timeout,
    );

    return push;
}

/** GetPublicRooms (Messenger), resolving with the listed room entries. */
export async function listPublicRooms(client, timeout) {
    client.clearPushes(['PublicRooms.State', PUSH.error]);
    await client.request('GetPublicRooms', {}, { timeout, app: MESSAGING_APP });

    const push = await client.waitForPush(
        null,
        data => {
            if (data?.c === PUSH.error && data.request === 'GetPublicRooms') {
                return true;
            }

            return data?.c === 'PublicRooms.State' && Array.isArray(data.rooms);
        },
        timeout,
    );

    if (push.c === PUSH.error) {
        throw new Error(`GetPublicRooms failed: ${push.message}`);
    }

    return push.rooms;
}

/**
 * FakePlayers (MessagingApp/test/lib/fake-players.mjs) sends its debug
 * commands without an app override, so it expects a client whose default app
 * is "Messaging". This thin view re-tags every request for the shared main
 * client; the pushes it waits for are broadcast to the same socket.
 */
export class MessagingClientView {
    constructor(inner) {
        this.inner = inner;
    }

    request(command, payload, options = {}) {
        return this.inner.request(command, payload, { app: MESSAGING_APP, ...options });
    }

    clearPushes(commands) {
        this.inner.clearPushes(commands);
    }

    waitForPush(command, predicate, timeout) {
        return this.inner.waitForPush(command, predicate, timeout);
    }
}
