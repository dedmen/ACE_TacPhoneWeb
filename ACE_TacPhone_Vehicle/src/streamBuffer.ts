// Ring buffer of the 20 Hz `Vehicle.State` stream with interpolation.
//
// The HUD renders at the display rate (up to 60 fps) but only receives one
// state sample per 50 ms. The push rates this file and its consumers
// describe (20 Hz state, 5 Hz anim/sling) mirror the SQF constants
// STATE_UPDATE_INTERVAL, ANIM_UPDATE_INTERVAL and SLING_UPDATE_INTERVAL in
// apps/vehicle/script_component.hpp — the single source of truth for the
// rates; change both sides together.
//
// The buffer keeps the last MAX_SAMPLES samples, and `sampleAt` interpolates
// between the two surrounding ones: angles take the
// shortest path, plain numbers lerp linearly and arrays are passed through
// from the nearest sample. Past the newest sample the playhead is clamped to
// at most MAX_PLAYHEAD_AHEAD_MS and the newest sample is returned unchanged;
// nothing is extrapolated.
//
// Browser-free: `performance.now()` only ever appears as a default parameter,
// never at import time. Tests pass explicit times.

import type { StatePayload } from './types';
import { lerpAngle } from './attitudeMath';

export const MAX_SAMPLES = 8;
/** The render playhead trails the mission clock by this much (relay latency). */
export const PLAYBACK_LAG_MS = 100;
/** The playhead may run at most this far past the newest sample (ms). */
export const MAX_PLAYHEAD_AHEAD_MS = 100;
/** Sample older than this: the HUD shows the STALE badge. */
export const STALE_MS = 500;
/** Sample older than this: the HUD freezes the last attitude with NO DATA. */
export const NO_DATA_MS = 2000;

interface StoredSample {
    /** Mission-time timestamp of the sample, seconds. */
    t: number;
    /** Wall-clock time the sample arrived, performance.now() milliseconds. */
    arrivalMs: number;
    state: StatePayload;
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

/** Lerps two numeric fields; returns the later sample's value when one side is absent. */
function lerpNumber(a: number | undefined, b: number | undefined, t: number): number | undefined {
    if (isFiniteNumber(a) && isFiniteNumber(b)) {
        return a + (b - a) * t;
    }
    return isFiniteNumber(b) ? b : isFiniteNumber(a) ? a : undefined;
}

/** Interpolates one state sample between two stored ones. */
function lerpState(a: StatePayload, b: StatePayload, t: number, playheadSec: number): StatePayload {
    const state: StatePayload = { t: playheadSec };

    state.rpm = lerpNumber(a.rpm, b.rpm, t);
    state.speed = lerpNumber(a.speed, b.speed, t);
    state.altBaro = lerpNumber(a.altBaro, b.altBaro, t);
    state.altRadar = lerpNumber(a.altRadar, b.altRadar, t);
    state.vertSpeed = lerpNumber(a.vertSpeed, b.vertSpeed, t);
    state.aoa = lerpNumber(a.aoa, b.aoa, t);

    if (isFiniteNumber(a.dir) && isFiniteNumber(b.dir)) {
        state.dir = lerpAngle(a.dir, b.dir, t);
    } else if (isFiniteNumber(b.dir)) {
        state.dir = b.dir;
    } else if (isFiniteNumber(a.dir)) {
        state.dir = a.dir;
    }

    // Arrays and booleans: nearest sample, falling back to the other one.
    // Every vector field must be carried: the view model derives roll from
    // vectorDir+vectorUp and AOA from vectorDir+velocity, so a dropped field
    // silently falls back to the (often absent) animation sources.
    const near = t < 0.5 ? a : b;
    const far = t < 0.5 ? b : a;
    state.velocityMS = near.velocityMS ?? far.velocityMS;
    state.velocity = near.velocity ?? far.velocity;
    state.vectorDir = near.vectorDir ?? far.vectorDir;
    state.vectorUp = near.vectorUp ?? far.vectorUp;
    state.posATL = near.posATL ?? far.posATL;
    state.onGround = near.onGround ?? far.onGround;

    return state;
}

/**
 * Holds the recent state samples and interpolates between them.
 *
 * ```ts
 * const buffer = new StreamBuffer();
 * buffer.push(stateSample);
 * const frame = buffer.sampleAt(missionTimeSec - PLAYBACK_LAG_MS / 1000);
 * ```
 */
export class StreamBuffer {
    private samples: StoredSample[] = [];

    /**
     * Adds one sample stamped with its mission time `t` (seconds) and the
     * arrival wall-clock time. An out-of-order sample (t older than the
     * newest stored one) is dropped, and the buffer keeps at most the last
     * MAX_SAMPLES.
     */
    push(sample: StatePayload, arrivalMs: number = performance.now()): void {
        const last = this.samples[this.samples.length - 1];
        const t = isFiniteNumber(sample.t)
            ? sample.t
            : last
                ? last.t
                : 0;
        if (last && t < last.t) {
            return;
        }
        this.samples.push({ t, arrivalMs, state: sample });
        while (this.samples.length > MAX_SAMPLES) {
            this.samples.shift();
        }
    }

    /** Number of stored samples. */
    get size(): number {
        return this.samples.length;
    }

    /**
     * The interpolated sample at a mission-time playhead (seconds).
     *
     * Before the first sample the first is returned; past the newest sample
     * the playhead is clamped to newest + MAX_PLAYHEAD_AHEAD_MS and the
     * newest sample is returned (nothing is extrapolated). Returns null when
     * the buffer is empty.
     */
    sampleAt(playheadSec: number): StatePayload | null {
        const count = this.samples.length;
        if (count === 0) {
            return null;
        }
        const first = this.samples[0];
        const last = this.samples[count - 1];
        if (count === 1 || playheadSec <= first.t) {
            return first.state;
        }
        const clamped = Math.min(playheadSec, last.t + MAX_PLAYHEAD_AHEAD_MS / 1000);
        if (clamped >= last.t) {
            return last.state;
        }

        let lo = 0;
        for (let i = 1; i < count; i++) {
            if (this.samples[i].t >= clamped) {
                lo = i - 1;
                break;
            }
        }
        const a = this.samples[lo];
        const b = this.samples[lo + 1];
        const span = b.t - a.t;
        const t = span > 0 ? (clamped - a.t) / span : 0;
        return lerpState(a.state, b.state, t, clamped);
    }

    /**
     * Age of the newest sample in milliseconds, or Infinity when empty.
     * `nowMs` defaults to performance.now() so tests can pin the clock.
     */
    ageMs(nowMs: number = performance.now()): number {
        const last = this.samples[this.samples.length - 1];
        return last ? nowMs - last.arrivalMs : Number.POSITIVE_INFINITY;
    }

    /** True when the newest sample is older than STALE_MS. */
    isStale(nowMs: number = performance.now()): boolean {
        return this.ageMs(nowMs) > STALE_MS;
    }

    /** True when the newest sample is older than NO_DATA_MS. */
    isNoData(nowMs: number = performance.now()): boolean {
        return this.ageMs(nowMs) > NO_DATA_MS;
    }

    /** Drops every sample (vehicle change, destroy). */
    reset(): void {
        this.samples = [];
    }
}
