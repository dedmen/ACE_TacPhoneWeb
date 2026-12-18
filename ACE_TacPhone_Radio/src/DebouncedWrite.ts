/**
 * Trailing debounce with an injectable scheduler.
 *
 * The frequency field uses it: last value wins, one write per window, and a
 * value identical (Object.is) to the last accepted write or the pending one
 * is not written again. The write callback reports acceptance — `false`, or
 * a promise that settles with `false`/rejects — and such a value is not
 * recorded as written, so it can be retried. The default scheduler is
 * `setTimeout`, but it is only referenced inside the returned methods, so
 * importing this module never touches a browser global. Unit tests inject a
 * fake scheduler.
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
    write: (value: T) => void | boolean | Promise<void | boolean>,
    options: DebouncedWriteOptions,
): DebouncedWrite<T> {
    const schedule = options.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    const cancelSchedule = options.cancel ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

    let handle: unknown;
    let pendingValue: T;
    let hasPending = false;
    let lastWritten: T;
    let hasLastWritten = false;

    function recordWritten(value: T): void {
        lastWritten = value;
        hasLastWritten = true;
    }

    function invoke(): void {
        handle = undefined;
        if (!hasPending) {
            return;
        }

        hasPending = false;
        const value = pendingValue;
        pendingValue = undefined as unknown as T;

        // Only accepted writes count as written; a rejected value stays
        // retryable by selecting it again.
        const result = write(value);
        if (result instanceof Promise) {
            void result.then(
                (ok) => {
                    if (ok !== false) {
                        recordWritten(value);
                    }
                },
                () => undefined,
            );
        } else if (result !== false) {
            recordWritten(value);
        }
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
