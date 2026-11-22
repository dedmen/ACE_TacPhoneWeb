/**
 * Unit tests for the `LogisticsModule` lifecycle (L-8): `stop()` must clear
 * the mission-scoped state, and the next `start()` must re-sync.
 *
 * Game-free: the module touches `window` only inside its methods, never at
 * import time, so a minimal `window.TacPhone` stub (installed for the test,
 * removed afterwards) makes the whole start/stop cycle testable without a
 * browser. The stub records the connection handler (the test fires the
 * (re)connect) and every outgoing request; `gameInfo` answers with the local
 * uid so the snapshot's role map can derive the local role. A fresh
 * `LogisticsModule` instance is used, never the page singleton.
 */

import { deepEqual, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { LogisticsModule } from '../../src/LogisticsModule.ts';

export const name = 'logistics-module';
export const description = 'stop() clears the mission-scoped state and the next start() re-syncs (L-8)';

const LOCAL_UID = 'uid-1';
const APP = 'ACE_TacPhone_Logistics';
const INTEREST = 'ACE_TacPhone_Logistics.requests';

/** One complete request payload, in the shape the server pushes. */
function makeRequestPayload(overrides = {}) {
    return {
        id: 'L-1',
        description: 'Sandwiches and water',
        location: { kind: 'marker', marker: 'h_q', position: [120.5, -34.25] },
        requesterUid: LOCAL_UID,
        requesterName: 'Alpha 1-1',
        created: '1762404000',
        state: 'queued',
        history: [{ state: 'queued', byUid: LOCAL_UID, byName: 'Alpha 1-1', at: '1762404000' }],
        roomId: '',
        ...overrides,
    };
}

/** The sync `start()` sends on its first connection callback. */
const SYNC_REQUESTS = [
    { a: APP, c: 'GetLogisticsState' },
    { a: APP, c: 'SetRole', role: 'player' },
];

/**
 * Installs a minimal `window.TacPhone` stub and returns its observation
 * points. `OnConnectionChange` records the handler so the test can fire the
 * (re)connect; `Request` records every outgoing command synchronously (the
 * module never awaits the answer before the next call).
 */
function installWindowStub() {
    const state = {
        connectionHandlers: [],
        requests: [],
        interestsAcquired: [],
        interestsReleased: [],
    };

    const stub = {
        TacPhone: {
            networking: {
                OnConnectionChange: (handler) => {
                    state.connectionHandlers.push(handler);
                    return () => {
                        const index = state.connectionHandlers.indexOf(handler);
                        if (index >= 0) state.connectionHandlers.splice(index, 1);
                    };
                },
                Request: (payload) => {
                    state.requests.push(payload);
                    return { ok: true, pending: true };
                },
            },
            interests: {
                acquire: (name) => {
                    state.interestsAcquired.push(name);
                    return () => {
                        state.interestsReleased.push(name);
                    };
                },
            },
            gameInfo: {
                get: () => ({ playerId: '0', playerUid: LOCAL_UID }),
            },
            options: {
                get: () => 'player',
            },
            localization: {
                t: (key) => key,
            },
        },
    };

    const hadWindow = 'window' in globalThis;
    globalThis.window = stub;

    return { state, hadWindow };
}

/** Fires the module's current connection handler (there is exactly one). */
function fireConnection(state, connected) {
    equal(state.connectionHandlers.length, 1, 'exactly one connection handler is registered');
    state.connectionHandlers[state.connectionHandlers.length - 1](connected);
}

export async function run() {
    const { state, hadWindow } = installWindowStub();

    try {
        const module = new LogisticsModule();

        // 1. start() + connect: the first connection callback performs the
        //    sync (interest, snapshot request, stored-role re-assert).
        module.start();
        fireConnection(state, true);

        equal(module.connected, true, 'the connection state is set on connect');
        deepEqual(
            state.interestsAcquired,
            [INTEREST],
            'the interest is acquired on connect',
        );
        deepEqual(state.requests, SYNC_REQUESTS, 'the first sync requests the snapshot and re-asserts the role');

        // 2. A snapshot with one request and a worker role for the local uid.
        module.handleGameMessage({
            c: 'Logistics.State',
            requests: [makeRequestPayload()],
            roles: { [LOCAL_UID]: 'worker' },
        });

        equal(module.requests.length, 1, 'the snapshot is stored');
        equal(module.roles[LOCAL_UID], 'worker', 'the role map is stored');
        equal(module.localRole, 'worker', 'the local role is derived from the snapshot role map');

        // 3. A server rejection feeds the banner fields.
        module.handleGameMessage({ c: 'Error', message: 'queue full', request: 'CreateRequest' });
        equal(module.sendError, 'queue full', 'the rejection message is stored');
        equal(module.sendErrorRequest, 'CreateRequest', 'the rejected command is stored');

        // 4. stop(): every mission-scoped field is cleared, the interest is
        //    released and the connection state resets.
        module.stop();

        deepEqual(module.requests, [], 'the queue is cleared on stop');
        deepEqual(module.roles, {}, 'the role map is cleared on stop');
        equal(module.localRole, 'player', 'the local role falls back to player on stop');
        equal(module.sendError, null, 'the send error is cleared on stop');
        equal(module.sendErrorRequest, null, 'the rejected command is cleared on stop');
        equal(module.connected, false, 'the connection state is cleared on stop');
        deepEqual(
            state.interestsReleased,
            [INTEREST],
            'the interest is released on stop',
        );

        // 5. The local uid was cleared too: re-setting the same uid notifies
        //    once (while the uid is still cached, the call is a silent no-op).
        let notifies = 0;
        const unsubscribe = module.subscribe(() => {
            notifies += 1;
        });
        module.setLocalPlayerUid(LOCAL_UID);
        unsubscribe();
        equal(notifies, 1, 'the local uid was cleared (re-setting it notifies)');

        // 6. start() again: the next connection re-syncs from scratch, and the
        //    queue stays empty until the new snapshot arrives.
        const requestsBeforeRestart = state.requests.length;
        module.start();
        fireConnection(state, true);

        deepEqual(
            state.requests.slice(requestsBeforeRestart),
            SYNC_REQUESTS,
            'the restart re-requests the snapshot and re-asserts the role',
        );
        deepEqual(
            state.interestsAcquired,
            [INTEREST, INTEREST],
            'the interest is re-acquired on the restart',
        );
        equal(module.requests.length, 0, 'the queue is still empty until the new snapshot arrives');

        // 7. A desynced module (started, but the flag lost its one-shot
        //    catch-up, as the in-game transport can leave it) heals on the
        //    next push: the re-subscribe replaces the stale one (no doubled
        //    handler) and the replayed catch-up restores the flag.
        module.connected = false;
        module.handleGameMessage({ c: 'Logistics.State', requests: [], roles: {} });
        // The stub, unlike the real transports, does not fire the catch-up
        // synchronously on subscribe; the test fires it.
        fireConnection(state, true);

        equal(module.connected, true, 'the desynced connection flag heals after the replayed catch-up');
        equal(
            state.connectionHandlers.length,
            1,
            'the desynced subscription was replaced, not doubled',
        );

        // Balanced teardown.
        module.stop();
    } finally {
        if (!hadWindow) delete globalThis.window;
    }
}
