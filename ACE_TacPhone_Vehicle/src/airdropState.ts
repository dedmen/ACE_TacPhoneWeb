// The airdrop state machine shared by `VehicleModule` (push application,
// backup timer), `VehiclePanel` (countdown, fill bar, button lockout) and the
// unit tier.
//
// Pure on purpose: no `window`, no `Date`, no timers. Every clock is injected
// as an explicit `nowMs` parameter, so the machine is deterministic in tests
// and the web progress is a local estimate by design (the in-game progress
// bar is the authoritative in-game visual).
//
// Timeline of one drop, all times relative to `startedAtMs`:
//
//   t=0                inProgress (game push or a successful Do reply)
//   t=duration*1000    the game's own progress bar should have finished
//   t=duration*1000+AIRDROP_BACKUP_GRACE_MS
//                      backup-due: no `dropped`/`cancelled` push arrived, so
//                      the web forces a cancel with error 'not confirmed'
//
// `dropped` rows leave the cargo list with the next `Vehicle.Cargo` push
// (self-heal below); `cancelled` rows unlock after a short local delay.

/** The three airdrop states the game pushes (plus the web-side start). */
export type AirdropPhase = 'inProgress' | 'dropped' | 'cancelled';

/** Web-side airdrop state. The game sends `state`/`item`/`duration?`/`error?`;
 *  the module attaches `startedAtMs` when it applies the state. */
export interface AirdropState {
    state: AirdropPhase;
    /** Item id the drop concerns (netId or classname, as sent in the push). */
    item: string;
    /** Drop duration in seconds (game-side `getDelayItem`); 0 is instant. */
    duration?: number;
    /** Set on `cancelled`; 'not confirmed' is web-side only (backup expiry). */
    error?: string;
    /** `Date.now()` when the state was attached (module, runtime only). */
    startedAtMs: number;
}

/** How long the web keeps believing an unconfirmed drop before forcing a
 *  cancel, on top of the drop duration (ms). */
export const AIRDROP_BACKUP_GRACE_MS = 5000;

/** Web-side error attached when the backup grace runs out. */
export const AIRDROP_ERROR_NOT_CONFIRMED = 'not confirmed';

/**
 * Idle -> inProgress. `duration` is kept only when it is a finite,
 * non-negative number; a missing duration degrades the backup timer to the
 * plain grace period and the countdown to an instant completion.
 */
export function startAirdrop(
    item: string,
    duration: number | undefined,
    nowMs: number,
): AirdropState {
    const state: AirdropState = { state: 'inProgress', item, startedAtMs: nowMs };
    if (typeof duration === 'number' && Number.isFinite(duration) && duration >= 0) {
        state.duration = duration;
    }
    return state;
}

/** inProgress -> dropped (a game confirmation push arrived). */
export function finishAirdrop(prev: AirdropState, nowMs: number): AirdropState {
    void nowMs;
    return {
        state: 'dropped',
        item: prev.item,
        duration: prev.duration,
        startedAtMs: prev.startedAtMs,
    };
}

/** Terminal transition to cancelled, carrying the game (or web) error. */
export function cancelAirdrop(
    prev: AirdropState,
    error: string | undefined,
    nowMs: number,
): AirdropState {
    const next: AirdropState = {
        state: 'cancelled',
        item: prev.item,
        duration: prev.duration,
        startedAtMs: prev.startedAtMs,
    };
    if (error !== undefined && error.length > 0) {
        next.error = error;
    }
    void nowMs;
    return next;
}

/** True while a drop is in flight; such a state blocks every other drop. */
export function isActive(state: AirdropState | null | undefined): boolean {
    return state !== null && state !== undefined && state.state === 'inProgress';
}

/**
 * Backup predicate: an in-progress drop is due to be force-cancelled once
 * `duration + grace` have passed without a terminal push. Terminal states are
 * never due (they are stable under further force-expiry).
 */
export function isBackupDue(state: AirdropState, nowMs: number): boolean {
    if (state.state !== 'inProgress') {
        return false;
    }
    const durationMs = (state.duration ?? 0) * 1000;
    return nowMs - state.startedAtMs >= durationMs + AIRDROP_BACKUP_GRACE_MS;
}

/**
 * Forced cancel for the backup timer: returns the cancelled state with
 * 'not confirmed' when the drop is backup-due, otherwise `null` (the caller
 * keeps the previous state). Terminal states always return `null`.
 */
export function forceUnconfirmed(
    state: AirdropState,
    nowMs: number,
): AirdropState | null {
    if (!isBackupDue(state, nowMs)) {
        return null;
    }
    return {
        state: 'cancelled',
        item: state.item,
        duration: state.duration,
        error: AIRDROP_ERROR_NOT_CONFIRMED,
        startedAtMs: state.startedAtMs,
    };
}

/**
 * Self-heal against a `Vehicle.Cargo` push: an in-progress drop whose item is
 * no longer in the inventory means the drop actually happened and its
 * confirmation push was lost. Returns `null` (clear the state) in that case,
 * and the unchanged state otherwise (including terminal states, which the
 * normal push flow replaces).
 */
export function selfHeal(
    state: AirdropState | null | undefined,
    itemIds: readonly string[],
    nowMs: number,
): AirdropState | null {
    if (state === null || state === undefined) {
        return null;
    }
    void nowMs;
    if (state.state === 'inProgress' && !itemIds.includes(state.item)) {
        return null;
    }
    return state;
}

/**
 * Milliseconds left on an in-progress drop (clamped to 0 at the deadline).
 * Terminal states report 0.
 */
export function remainingMs(state: AirdropState, nowMs: number): number {
    if (state.state !== 'inProgress') {
        return 0;
    }
    const durationMs = (state.duration ?? 0) * 1000;
    return Math.max(0, durationMs - (nowMs - state.startedAtMs));
}

/**
 * Progress percentage 0..100 of an in-progress drop. A missing or 0 duration
 * is instant (100%). Terminal states report 100 (the fill freezes at its
 * render-time value for `cancelled`; `dropped` rows leave with the push).
 */
export function progressPercent(state: AirdropState, nowMs: number): number {
    if (state.state !== 'inProgress') {
        return 100;
    }
    const durationMs = (state.duration ?? 0) * 1000;
    if (durationMs <= 0) {
        return 100;
    }
    const percent = ((nowMs - state.startedAtMs) / durationMs) * 100;
    return Math.min(100, Math.max(0, percent));
}
