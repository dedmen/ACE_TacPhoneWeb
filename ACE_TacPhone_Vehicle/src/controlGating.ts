// Client-side gating of vehicle control commands.
//
// The SQF handler re-validates everything (driver, capability, vehicle netId,
// rate) before executing; this gate keeps the phone from firing commands the
// game would reject, and from double-firing a tap:
//
// 1. no-capability - the snapshot's capabilities do not list the action.
// 2. repeat        - the game already reports the requested state for the
//    current action and the same state was requested within REPEAT_SUPPRESS_MS.
// 3. rate-limited  - at least COMMANDS_PER_SECOND executions of the action
//    were recorded in the last 1000 ms.
//
// There is deliberately no vehicle-mismatch rule here: a request is built
// from the snapshot's own vehicle netId, so a mismatch cannot exist at
// check() time; the real cross-vehicle guard is SQF-side (the Do handler
// re-validates the netId at execution time).
//
// `check()` is side-effect free: it only reads the gate's state, so calling it
// does not consume budget or stamp a request. The caller stamps the request
// with `recordRequest()` right after a passing check, and records the
// execution with `record()` once the request was accepted, so the rate limiter
// only sees commands that actually went out.
//
// Browser-free: the clock is injectable; `performance.now()` is only the
// default when `nowMs` is omitted.

import type { VehicleCapabilities, VehicleControlAction } from './types';

// These constants mirror the SQF Do-gate literals in
// apps/vehicle/functions/fnc_processBrowserRequest.sqf (5 commands per
// second over a 1 s window, 200 ms repeat suppression); change both sides.
export const COMMANDS_PER_SECOND = 5;
export const REPEAT_SUPPRESS_MS = 200;

/** Result of one `ControlGate.check()` evaluation. */
export interface GateDecision {
    allowed: boolean;
    reason?: 'no-capability' | 'repeat' | 'rate-limited';
}

/**
 * Capability flag required per action; `null` means always allowed for the
 * driver (Engine).
 */
const REQUIRED_CAPABILITY: Record<VehicleControlAction, keyof VehicleCapabilities | null> = {
    Engine: null,
    Gear: 'canGear',
    Light: 'canLight',
    CollisionLight: 'canCollisionLight',
    AutoHover: 'canAutoHover',
    Hook: 'canSlingLoad',
    ActiveSensors: 'canActiveSensors',
    WheelsBrake: 'canWheelsBrake',
};

const WINDOW_MS = 1000;

function defaultNow(): number {
    return performance.now();
}

/**
 * Pure decision state for one mounted control panel.
 *
 * One instance per VehicleModule; create fresh per test.
 */
export class ControlGate {
    /** Date.now() stamp of the last request per action (repeat suppression). */
    private lastRequest = new Map<VehicleControlAction, number>();
    private executions = new Map<VehicleControlAction, number[]>();

    /**
     * Evaluates whether a control command may go out. Side-effect free.
     *
     * @param action the requested control action.
     * @param requestedState the state the command would set.
     * @param capabilities the snapshot's capabilities (undefined on foot is
     *   treated as "nothing capable except Engine").
     * @param currentState the game-confirmed current state of the action.
     * @param nowMs injectable clock, performance.now() style; defaults to it.
     */
    check(
        action: VehicleControlAction,
        requestedState: boolean,
        capabilities: VehicleCapabilities | undefined,
        currentState: boolean,
        nowMs: number = defaultNow(),
    ): GateDecision {
        const capabilityKey = REQUIRED_CAPABILITY[action];
        if (capabilityKey !== null && capabilities?.[capabilityKey] !== true) {
            return { allowed: false, reason: 'no-capability' };
        }

        const last = this.lastRequest.get(action);
        if (
            currentState === requestedState &&
            last !== undefined &&
            nowMs - last <= REPEAT_SUPPRESS_MS
        ) {
            return { allowed: false, reason: 'repeat' };
        }

        const windowStart = nowMs - WINDOW_MS;
        const executions = (this.executions.get(action) ?? []).filter((at) => at > windowStart);
        if (executions.length >= COMMANDS_PER_SECOND) {
            return { allowed: false, reason: 'rate-limited' };
        }

        return { allowed: true };
    }

    /**
     * Stamps a request that just passed `check()`; feeds the repeat
     * suppression of the next check. Call it before sending the command.
     */
    recordRequest(action: VehicleControlAction, nowMs: number = defaultNow()): void {
        this.lastRequest.set(action, nowMs);
    }

    /**
     * Records one accepted execution of the action; feeds the rate limiter.
     * Call it after the request was accepted by the game.
     */
    record(action: VehicleControlAction, nowMs: number = defaultNow()): void {
        const executions = this.executions.get(action) ?? [];
        const windowStart = nowMs - WINDOW_MS;
        this.executions.set(action, [...executions.filter((at) => at > windowStart), nowMs]);
    }

    /** Clears every stamp (vehicle change, destroy). */
    reset(): void {
        this.lastRequest.clear();
        this.executions.clear();
    }
}
