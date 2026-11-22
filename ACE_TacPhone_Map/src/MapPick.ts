/**
 * Pick-mode state machine behind `MapApi.pickPosition()`.
 *
 * Pure and browser-free: no DOM, no OpenLayers, no host imports, so it runs
 * unmodified in the in-memory Vite unit harness. One Map panel owns one
 * instance: it calls `pickPosition()` when a caller enters pick mode,
 * `resolvePosition()`/`resolveMarker()` when the user taps, and `cancel()`
 * from the unmount path so every pending caller resolves `null`.
 *
 * Time comes from an injectable clock and timer pair, so the 120 s safety
 * timeout is unit-testable without real waiting.
 */

import type { MapPickPositionResult } from './api';

/** A forgotten pick is cancelled so it cannot block the map forever. */
export const MAP_PICK_TIMEOUT_MS = 120_000;

/** The timer pair used to schedule and clear the safety timeout. */
export interface MapPickTimers {
    set(callback: () => void, delayMs: number): unknown;
    clear(id: unknown): void;
}

const DEFAULT_TIMERS: MapPickTimers = {
    set: (callback, delayMs) => setTimeout(callback, delayMs),
    clear: (id) => {
        if (typeof id === 'number') {
            clearTimeout(id);
        }
    },
};

export class MapPick {
    private readonly now: () => number;
    private readonly timers: MapPickTimers;

    private active = false;
    /** Set by the entering caller; a joining caller cannot change it. */
    private allowMarkers = false;
    /** Clock time when the entering caller started the pick. */
    private startedAt = 0;
    private timeoutId: unknown;
    private pending: Array<(result: MapPickPositionResult | null) => void> = [];

    constructor(options?: { now?: () => number; timers?: MapPickTimers }) {
        this.now = options?.now ?? Date.now;
        this.timers = options?.timers ?? DEFAULT_TIMERS;
    }

    /** True while a pick is pending. */
    isActive(): boolean {
        return this.active;
    }

    /**
     * True while an active pick may resolve with a marker (that is, the
     * entering caller requested `allowMarkers`).
     */
    allowsMarkers(): boolean {
        return this.active && this.allowMarkers;
    }

    /**
     * Start a pick, or join the single pending pick when one is already
     * active. Joining does not restart the mode: the mode's options and its
     * timeout clock stay the entering caller's.
     */
    pickPosition(allowMarkers = false): Promise<MapPickPositionResult | null> {
        return new Promise<MapPickPositionResult | null>((resolve) => {
            this.expireIfDue();

            if (!this.active) {
                this.active = true;
                this.allowMarkers = allowMarkers;
                this.startedAt = this.now();
                this.timeoutId = this.timers.set(() => this.settle(null), MAP_PICK_TIMEOUT_MS);
            }

            this.pending.push(resolve);
        });
    }

    /** Resolves the shared pick with a tapped map position (world units). */
    resolvePosition(position: [number, number]): void {
        this.expireIfDue();
        this.settle({ kind: 'position', position });
    }

    /**
     * Resolves the shared pick with a marker. A no-op (returns `false`) when
     * no pick is active or this pick does not allow markers.
     */
    resolveMarker(marker: string, name: string, position: [number, number]): boolean {
        this.expireIfDue();

        if (!this.active || !this.allowMarkers) {
            return false;
        }

        this.settle({ kind: 'marker', marker, name, position });
        return true;
    }

    /**
     * Resolves the shared pick with `null` (Esc, the banner's cancel button,
     * the safety timeout or an unmount). A no-op when no pick is pending.
     */
    cancel(): void {
        this.expireIfDue();
        this.settle(null);
    }

    /**
     * The safety timeout is clock-based: the scheduled timer is the usual
     * trigger, but a late interaction settles an overdue pick at once (timer
     * callbacks are throttled while the panel is backgrounded).
     */
    private expireIfDue(): void {
        if (this.active && this.now() - this.startedAt >= MAP_PICK_TIMEOUT_MS) {
            this.settle(null);
        }
    }

    /** Settles every pending caller with one result and clears the mode. */
    private settle(result: MapPickPositionResult | null): void {
        if (!this.active) {
            return;
        }

        this.active = false;
        this.timers.clear(this.timeoutId);
        const pending = this.pending;
        this.pending = [];

        for (const resolve of pending) {
            resolve(result);
        }
    }
}
