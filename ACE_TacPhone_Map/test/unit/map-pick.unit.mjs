/**
 * Unit tests for the pick-mode state machine (`src/MapPick.ts`).
 *
 * `MapPick` is the browser-free core of `MapApi.pickPosition()`: at most one
 * pick is active, concurrent callers share it, and it settles with a
 * position tap, a marker tap (only when the entering caller allowed markers),
 * a cancel, the 120 s safety timeout or an unmount. The clock and the timers
 * are injected, so the suite is instantaneous and deterministic (no real
 * waiting).
 */

import { assert, deepEqual, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { MAP_PICK_TIMEOUT_MS, MapPick } from '../../src/MapPick.ts';

export const name = 'map-pick';
export const description = 'pickPosition() state machine: shared pick, marker gate, cancel, timeout';

/** Fake clock plus the fake timers MapPick schedules its timeout through. */
function createFakeTime() {
    let time = 0;
    let nextId = 1;
    const jobs = new Map();

    const fireDue = () => {
        for (const [id, job] of [...jobs]) {
            if (job.at <= time) {
                jobs.delete(id);
                job.callback();
            }
        }
    };

    return {
        now: () => time,
        advance: (ms) => {
            time += ms;
            fireDue();
        },
        set: (callback, delayMs) => {
            const id = nextId++;
            jobs.set(id, { at: time + delayMs, callback });
            return id;
        },
        clear: (id) => {
            jobs.delete(id);
        },
    };
}

function makePick() {
    const clock = createFakeTime();
    const pick = new MapPick({
        now: clock.now,
        timers: { set: clock.set, clear: clock.clear },
    });

    return { pick, clock };
}

/** Waits one microtask so a settled promise can run its resolvers. */
const flush = () => Promise.resolve();

export async function run() {
    // 1. Enter, tap the empty map: resolves with the position result.
    {
        const { pick } = makePick();
        const promise = pick.pickPosition();
        assert(pick.isActive(), 'entering pick mode activates it');

        pick.resolvePosition([12.5, -3]);
        deepEqual(await promise, { kind: 'position', position: [12.5, -3] },
            'a tap resolves the position result');
        assert(!pick.isActive(), 'the pick is over after resolving');
    }

    // 2. With allowMarkers, a marker tap resolves with the marker result.
    {
        const { pick } = makePick();
        const promise = pick.pickPosition(true);
        assert(pick.allowsMarkers(), 'an allowMarkers pick accepts marker taps');

        pick.resolveMarker('_USER_DEFINED_A', 'Alpha', [7, 8]);
        deepEqual(await promise,
            { kind: 'marker', marker: '_USER_DEFINED_A', name: 'Alpha', position: [7, 8] },
            'a marker tap resolves the marker result');
    }

    // 3. Without allowMarkers, a marker tap is not a resolution.
    {
        const { pick } = makePick();
        const promise = pick.pickPosition();
        equal(pick.allowsMarkers(), false, 'markers are off by default');
        equal(pick.resolveMarker('_USER_DEFINED_A', 'Alpha', [7, 8]), false,
            'the marker tap is rejected');
        assert(pick.isActive(), 'the pick stays active');
        await flush();

        pick.resolvePosition([1, 2]);
        deepEqual(await promise, { kind: 'position', position: [1, 2] },
            'the pick still resolves with a position tap');
    }

    // 4. Cancel resolves null.
    {
        const { pick } = makePick();
        const promise = pick.pickPosition();
        pick.cancel();
        equal(await promise, null, 'cancel resolves null');
        assert(!pick.isActive(), 'the pick is over after cancel');
    }

    // 5. The 120 s safety timeout resolves null.
    {
        const { pick, clock } = makePick();
        equal(MAP_PICK_TIMEOUT_MS, 120_000, 'the safety timeout is 120 s');

        const promise = pick.pickPosition();
        clock.advance(MAP_PICK_TIMEOUT_MS - 1);
        assert(pick.isActive(), 'just before the timeout the pick is still active');

        clock.advance(1);
        equal(await promise, null, 'the timeout resolves null');
        assert(!pick.isActive(), 'the pick is over after the timeout');
    }

    // 6. Unmount: cancel resolves null for every pending caller.
    {
        const { pick } = makePick();
        const first = pick.pickPosition();
        const second = pick.pickPosition();
        pick.cancel();
        deepEqual(await Promise.all([first, second]), [null, null],
            'unmount resolves null for all pending callers');
    }

    // 7. Concurrent callers share one pending pick.
    {
        const { pick } = makePick();
        const first = pick.pickPosition();
        const second = pick.pickPosition();

        pick.resolvePosition([9, 1]);
        const [a, b] = await Promise.all([first, second]);
        deepEqual(a, b, 'both callers get the same result');
        deepEqual(a, { kind: 'position', position: [9, 1] },
            'the shared result is the position tap');
    }

    // 8. A second pickPosition while active does not restart the mode.
    {
        const { pick } = makePick();
        const first = pick.pickPosition();
        const second = pick.pickPosition(true); // a joiner with different options

        pick.resolvePosition([4, 5]);
        const [a, b] = await Promise.all([first, second]);
        deepEqual(a, { kind: 'position', position: [4, 5] },
            'the first pending promise is unaffected');
        deepEqual(b, a, 'the joining caller shares the result');
    }

    // 9. ...and the timeout clock is not reset by a late entry: a pick that
    //    started at t=0 is gone by t=120 s, not t=180 s.
    {
        const { pick, clock } = makePick();
        const early = pick.pickPosition();
        clock.advance(60_000);
        const late = pick.pickPosition();
        assert(pick.isActive(), 'the pick is still active at t=60 s');

        clock.advance(60_000);
        deepEqual(await Promise.all([early, late]), [null, null],
            'the timeout is the entering caller\'s, not reset by a joiner');
    }
}
