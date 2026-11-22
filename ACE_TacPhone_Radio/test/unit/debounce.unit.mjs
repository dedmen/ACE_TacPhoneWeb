/**
 * Unit tests for the trailing debounce (`DebouncedWrite.ts`) with an
 * injected fake scheduler: no real timers, fully deterministic.
 */

import { deepEqual, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { createDebouncedWrite } from '../../src/DebouncedWrite.ts';

function makeScheduler() {
    const tasks = new Map();
    let nextId = 1;
    const stats = { scheduled: 0, cancelled: 0 };

    return {
        schedule: (fn, ms) => {
            const id = nextId;
            nextId += 1;
            tasks.set(id, { fn, ms });
            stats.scheduled += 1;
            return id;
        },
        cancel: (id) => {
            if (tasks.delete(id)) {
                stats.cancelled += 1;
            }
        },
        fireAll: () => {
            const pending = [...tasks.values()];
            tasks.clear();
            for (const task of pending) {
                task.fn();
            }
        },
        stats,
    };
}

function makeDebounced(writes, scheduler) {
    return createDebouncedWrite(
        value => writes.push(value),
        { delayMs: 300, schedule: scheduler.schedule, cancel: scheduler.cancel },
    );
}

export const name = 'debounce';
export const description = 'trailing debounce with an injected scheduler';

export async function run() {
    // 1. Last value wins; one write per window.
    {
        const writes = [];
        const scheduler = makeScheduler();
        const debounced = makeDebounced(writes, scheduler);

        debounced.set(1);
        debounced.set(2);
        debounced.set(3);
        equal(scheduler.stats.cancelled, 2, 'each new value cancels the pending one');

        scheduler.fireAll();
        deepEqual(writes, [3], 'the last value wins and only one write happens per window');
    }

    // 2. An identical value is not written again.
    {
        const writes = [];
        const scheduler = makeScheduler();
        const debounced = makeDebounced(writes, scheduler);

        debounced.set(1);
        scheduler.fireAll();
        deepEqual(writes, [1], 'the first value is written');

        debounced.set(1);
        scheduler.fireAll();
        deepEqual(writes, [1], 'a value identical to the last write is not rewritten');

        debounced.set(2);
        debounced.set(2);
        equal(scheduler.stats.scheduled, 2, 'an identical pending value does not reschedule');
        scheduler.fireAll();
        deepEqual(writes, [1, 2], 'the window still writes once');
    }

    // 3. cancel() writes nothing.
    {
        const writes = [];
        const scheduler = makeScheduler();
        const debounced = makeDebounced(writes, scheduler);

        debounced.set(1);
        debounced.cancel();
        scheduler.fireAll();
        deepEqual(writes, [], 'cancel() drops the pending value');

        debounced.set(2);
        scheduler.fireAll();
        deepEqual(writes, [2], 'a new value after cancel is written');
    }

    // 4. flush() writes the pending value immediately.
    {
        const writes = [];
        const scheduler = makeScheduler();
        const debounced = makeDebounced(writes, scheduler);

        debounced.set(9);
        debounced.flush();
        deepEqual(writes, [9], 'flush writes the pending value immediately');

        scheduler.fireAll();
        deepEqual(writes, [9], 'the pending window cannot write twice');
    }
}
