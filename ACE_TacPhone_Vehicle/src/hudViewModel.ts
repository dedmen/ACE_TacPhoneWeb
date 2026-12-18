// Pure `HudFrame` builder: one interpolated state sample plus the options in,
// one draw-ready frame out. No DOM, no timers, no module state, so it is
// trivially unit-testable.

import type { AnimPayload, HudFrame, HudOptions, StatePayload } from './types';
import {
    aoaFromVectors,
    computeAlpha,
    computeBeta,
    computeMach,
    fpmOffsetPixels,
    fpmVisible,
    pitchFromVector,
    rollFromVectors,
    speedMagnitude,
    wrapHeading,
} from './attitudeMath';

/** Everything `buildHudFrame` needs. */
export interface HudInput {
    /** Interpolated state sample, or null when the buffer is empty. */
    state: StatePayload | null;
    /** Latest 5 Hz anim payload; source of the damage chips. */
    anim: AnimPayload | undefined;
    options: HudOptions;
    widthPx: number;
    heightPx: number;
    stale: boolean;
    noData: boolean;
    /**
     * Externally derived load factor (the module's `StateDerivatives` over the
     * state history), or null for "no data". When absent the frame falls back
     * to 1 on the ground and null in the air (a stale 0 would be worse).
     */
    g?: number | null;
    /** Derived vertical speed in m/s (positive up), or null for "no data". */
    vs?: number | null;
}

/**
 * Builds one HUD frame.
 *
 * Badge precedence is the renderer's job (noData > stale > hover > ground);
 * this builder reports every flag it knows, so the renderer can pick.
 */
export function buildHudFrame(input: HudInput): HudFrame {
    // `input.options` is carried for the caller/renderer (theme, size, raw
    // values); the frame itself is option-independent so every option can be
    // unit-tested through one code path.
    const { state, anim, widthPx, heightPx, stale, noData } = input;

    const velocity: [number, number, number] = state?.velocityMS ?? [0, 0, 0];
    const speedMs = state?.velocityMS ? speedMagnitude(state.velocityMS) : null;

    // Attitude: the visual vectors are the sole source; both payloads send
    // them, so the update-rate mode never changes the pose. A sample without
    // them reads level.
    const pitch = state?.vectorDir ? pitchFromVector(state.vectorDir) : 0;
    const roll = state && state.vectorDir && state.vectorUp
        ? rollFromVectors(state.vectorDir, state.vectorUp)
        : 0;
    const heading = wrapHeading(state?.dir ?? 0);
    const alpha = computeAlpha(velocity);
    const beta = computeBeta(velocity);

    const onGround = state?.onGround ?? (noData || stale);
    const hover = !onGround && (speedMs ?? 0) < 3;

    const g = typeof input.g === 'number' && Number.isFinite(input.g)
        ? input.g
        : onGround
            ? 1
            : null;

    // AOA: the `aoa` animation source where the vehicle has it, otherwise
    // derived from the world-space forward vector and velocity.
    const aoa = isFinite(state?.aoa)
        ? (state!.aoa * 180) / Math.PI
        : state && state.vectorDir && state.velocity
            ? aoaFromVectors(state.vectorDir, state.velocity)
            : null;

    const fpm = fpmOffsetPixels(alpha, beta, widthPx, heightPx);

    return {
        pitch,
        roll,
        heading,
        alpha,
        beta,
        slip: beta,
        altBaro: isFinite(state?.altBaro) ? state!.altBaro : null,
        altRadar: isFinite(state?.altRadar) ? state!.altRadar : null,
        vs: typeof input.vs === 'number' && Number.isFinite(input.vs) ? input.vs : null,
        speedMs,
        g,
        mach: speedMs === null ? null : computeMach(speedMs),
        aoa,
        fpmVisible: fpmVisible(speedMs ?? 0) && !noData,
        fpmX: fpm.x,
        fpmY: fpm.y,
        flags: {
            onGround,
            hover,
            stale,
            noData,
            rotorDamage: anim?.rotorDamage === true,
            tailRotorDamage: anim?.tailRotorDamage === true,
        },
    };
}

function isFinite(value: number | undefined): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Options the HUD reads from the host options store, with fallbacks so a
 * missing option never breaks a frame.
 */
export function defaultHudOptions(): HudOptions {
    return {
        hudTheme: 'night',
        hudSize: 'normal',
        updateRate: 'full',
        showPitchLadder: true,
        reducedMotion: false,
        showRawValues: false,
        attitudeStyle: 'classic',
        rollVector: false,
        skyFade: true,
    };
}
