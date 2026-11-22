/**
 * Trailing debounce with an injectable scheduler.
 *
 * The frequency field uses it: last value wins, one write per window, and a
 * value identical (Object.is) to the one already written or pending is not
 * written again. The default scheduler is `setTimeout`, but it is only
 * referenced inside the returned methods, so importing this module never
 * touches a browser global. Unit tests inject a fake scheduler.
 */

export interface DebouncedWriteOptions {
    /** The trailing delay in ms. */
    delayMs: number;
    /** Injected clock; only needed by tests (the scheduler owns real time). */
    now?(): number;
    /** Schedules `fn` after `ms`; default `setTimeout`. */
    schedule?(fn: () => void, ms: number): unknown;
    /** Cancels a handle from `schedule`; default `clearTimeout`. */
    cancel?(handle: unknown): void;
}

export interface DebouncedWrite<T> {
    /** Queues (or replaces) the value; it is written after the window. */
    set(value: T): void;
    /** Drops a pending value; writes nothing. */
    cancel(): void;
    /** Writes the pending value immediately, if there is one. */
    flush(): void;
}

export function createDebouncedWrite<T>(
    write: (value: T) => void,
    options: DebouncedWriteOptions,
): DebouncedWrite<T> {
    const schedule = options.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    const cancelSchedule = options.cancel ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

    let handle: unknown;
    let pendingValue: T;
    let hasPending = false;
    let lastWritten: T;
    let hasLastWritten = false;

    function invoke(): void {
        handle = undefined;
        if (!hasPending) {
            return;
        }

        hasPending = false;
        const value = pendingValue;
        pendingValue = undefined as unknown as T;
        write(value);
        lastWritten = value;
        hasLastWritten = true;
    }

    return {
        set(value: T): void {
            // An identical pending or already-written value is not rewritten.
            if (hasPending && Object.is(pendingValue, value)) {
                return;
            }

            if (!hasPending && hasLastWritten && Object.is(lastWritten, value)) {
                return;
            }

            if (handle !== undefined) {
                cancelSchedule(handle);
            }

            hasPending = true;
            pendingValue = value;
            handle = schedule(() => {
                invoke();
            }, options.delayMs);
        },

        cancel(): void {
            if (handle !== undefined) {
                cancelSchedule(handle);
                handle = undefined;
            }

            hasPending = false;
            pendingValue = undefined as unknown as T;
        },

        flush(): void {
            if (hasPending) {
                invoke();
            }
        },
    };
}
