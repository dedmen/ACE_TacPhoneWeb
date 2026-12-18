// Browser-free flight-data derivatives over the 20 Hz state stream (the rate
// mirrors STATE_UPDATE_INTERVAL in apps/vehicle/script_component.hpp; the
// anchor note is in streamBuffer.ts).
//
// Two gauges the raw payload does not carry (no animation source on most
// vehicles): vertical speed and load factor. Both are derived here from the
// world-space primitives the state payload always sends (velocity, vectorUp),
// so they work on every vehicle. No DOM, timers or module state.

import type { StatePayload } from './types';

/** Standard gravity, m/s^2. */
const GRAVITY_MS2 = 9.81;
/** Samples kept: ~6 s at 20 Hz. */
const MAX_SAMPLES = 120;
/** Baseline window for the vertical speed, seconds. */
const VS_WINDOW_S = 0.75;
/** Minimum baseline for the vertical speed, seconds. */
const VS_MIN_DT_S = 0.2;
/** Baseline window for the load factor, seconds. */
const G_WINDOW_S = 0.5;
/** Minimum baseline for the load factor, seconds. */
const G_MIN_DT_S = 0.15;
/** Clamps for the derived load factor. */
const G_MIN = -3;
const G_MAX = 9;

interface Sample {
    /** CBA_missionTime sample timestamp, seconds. */
    t: number;
    /** World vertical velocity, m/s (velocity[2]). */
    vz: number;
    /** False when velocity was absent (vz is then meaningless). */
    hasVz: boolean;
    /** World velocity along the vehicle up axis, m/s (vehicle-frame vertical). */
    vUp: number;
    /** False when velocity/vectorUp were absent (vUp is then meaningless). */
    hasV: boolean;
}

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

/**
 * Rolling window over the pushed state samples.
 *
 * Fed once per `Vehicle.State` push (the module owns the single instance),
 * queried by the HUD per rendered frame. Samples must arrive in mission-time
 * order; a short out-of-order blip only degrades a window, never crashes it.
 */
export class StateDerivatives {
    private samples: Sample[] = [];

    /** Ingests one state sample; samples without a timestamp are ignored. */
    push(state: StatePayload): void {
        if (typeof state.t !== 'number' || !Number.isFinite(state.t)) {
            return;
        }

        // World-space vertical velocity (not posATL: terrain-relative altitude
        // turns a slope into a false climb).
        let vz = 0;
        let hasVz = false;
        let vUp = 0;
        let hasV = false;
        const velocity = state.velocity;
        const up = state.vectorUp;
        if (velocity && Number.isFinite(velocity[2])) {
            vz = velocity[2];
            hasVz = true;
        }
        if (velocity && up) {
            vUp = velocity[0] * up[0] + velocity[1] * up[1] + velocity[2] * up[2];
            hasV = Number.isFinite(vUp);
        }

        this.samples.push({ t: state.t, vz, hasVz, vUp, hasV });
        while (this.samples.length > MAX_SAMPLES) {
            this.samples.shift();
        }
    }

    /** Forgets the history (vehicle change, fresh stream). */
    reset(): void {
        this.samples = [];
    }

    /**
     * Vertical speed in m/s (positive = climbing): the mean world vertical
     * velocity over the newest ~VS_WINDOW_S; null while the history is too
     * short or the samples carry no velocity.
     */
    vs(): number | null {
        const window = this.window(VS_WINDOW_S);
        if (!window) {
            return null;
        }
        const [now, ref] = window;
        if (!now.hasVz || !ref.hasVz) {
            return null;
        }
        const dt = now.t - ref.t;
        if (dt < VS_MIN_DT_S) {
            return null;
        }
        let sum = 0;
        let count = 0;
        for (const sample of this.samples) {
            if (sample.t >= ref.t && sample.hasVz) {
                sum += sample.vz;
                count += 1;
            }
        }
        return count > 0 ? sum / count : null;
    }

    /**
     * Load factor in g: 1 + (vehicle-frame vertical acceleration)/g0, from the
     * vUp delta over the newest ~G_WINDOW_S. Null while the history is too
     * short or the velocity/up data is missing (without it vUp would read a
     * false, constant 1 g).
     */
    g(): number | null {
        const window = this.window(G_WINDOW_S);
        if (!window) {
            return null;
        }
        const [now, ref] = window;
        if (!now.hasV || !ref.hasV) {
            return null;
        }
        const dt = now.t - ref.t;
        if (dt < G_MIN_DT_S) {
            return null;
        }
        return clamp(1 + (now.vUp - ref.vUp) / dt / GRAVITY_MS2, G_MIN, G_MAX);
    }

    /** The newest sample plus the oldest one still inside the window, or null. */
    private window(seconds: number): [Sample, Sample] | null {
        const count = this.samples.length;
        if (count < 2) {
            return null;
        }
        const now = this.samples[count - 1];
        const target = now.t - seconds;
        let ref = this.samples[0];
        for (const sample of this.samples) {
            if (sample.t >= target) {
                ref = sample;
                break;
            }
        }
        return [now, ref];
    }
}
