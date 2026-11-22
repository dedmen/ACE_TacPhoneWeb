/**
 * Unit tests for the HUD frame builder (`hudViewModel.ts`).
 *
 * `buildHudFrame` is the pure step between one interpolated state sample and
 * the draw-ready frame, so its contracts are testable in isolation: missing
 * fields read null (never NaN), the onGround/hover/g fallbacks, the
 * radian-to-degree attitude and AOA conversions, the heading wrap, the FPM
 * visibility, and the damage flags that only a strict `=== true` anim value
 * may set. The badge precedence (noData > stale > hover > ground) is the
 * renderer's job; the view model reports every flag independently.
 */

import { assert, deepEqual, equal, isType, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { SPEED_OF_SOUND_MS } from '../../src/attitudeMath.ts';
import { buildHudFrame, defaultHudOptions } from '../../src/hudViewModel.ts';

export const name = 'hud-view-model';
export const description = 'frame building with missing fields, fallbacks, conversions, flags and damage chips';

/** Asserts a float within an absolute epsilon. */
function closeTo(actual, expected, epsilon, message = 'Value is not close to the expected value') {
    ok(
        typeof actual === 'number' && Number.isFinite(actual) && Math.abs(actual - expected) <= epsilon,
        `${message}\n  expected: ~${expected}\n  actual:   ${actual}`,
    );
}

/** Builds one frame; every argument falls back to a neutral default. */
function buildFrame(overrides = {}) {
    return buildHudFrame({
        state: null,
        anim: undefined,
        options: defaultHudOptions(),
        widthPx: 450,
        heightPx: 360,
        stale: false,
        noData: false,
        g: null,
        ...overrides,
    });
}

/** Fails when any numeric field of the frame is NaN/Infinity. */
function assertFinite(frame) {
    for (const [key, value] of Object.entries(frame)) {
        if (typeof value === 'number') {
            assert(Number.isFinite(value), `frame.${key} must be a finite number (got ${value})`);
        }
    }
}

export async function run() {
    // 1. A frame with no state at all: zeros and nulls, nothing NaN, and the
    //    airborne slow fallbacks (hover, g null, FPM hidden).
    {
        const frame = buildFrame();
        equal(frame.pitch, 0, 'no state reads zero pitch');
        equal(frame.roll, 0, 'no state reads zero roll');
        equal(frame.heading, 0, 'no state reads zero heading');
        equal(frame.alpha, 0, 'no state reads zero alpha');
        equal(frame.beta, 0, 'no state reads zero beta');
        equal(frame.slip, 0, 'slip mirrors beta');
        equal(frame.mach, null, 'no speed reads Mach --');
        ok(frame.g === null, 'with no g data and no ground the g reads null, not a false zero');
        // fpmY is -(alpha / 36) * h, which is -0 at zero alpha: use a
        // tolerance so the sign of zero cannot fail the check.
        closeTo(frame.fpmX, 0, 0, 'no state sits the FPM at the centre (x)');
        closeTo(frame.fpmY, 0, 0, 'no state sits the FPM at the centre (y)');
        equal(frame.fpmVisible, false, 'no speed hides the FPM');
        ok(frame.speedMs === null, 'no velocity reads null speed');
        ok(frame.altBaro === null, 'no state reads null baro altitude');
        ok(frame.altRadar === null, 'no state reads null radar altitude');
        ok(frame.vs === null, 'no state reads null vertical speed');
        ok(frame.aoa === null, 'no state reads null AOA');
        assertFinite(frame);
        deepEqual(
            frame.flags,
            { onGround: false, hover: true, stale: false, noData: false, rotorDamage: false, tailRotorDamage: false },
            'a stateless frame is airborne, slow (hover) and carries no damage or stream flags',
        );
    }

    // 2. noData: the ground/noData fallbacks win and the FPM stays hidden.
    {
        const frame = buildFrame({ noData: true, state: { t: 1, onGround: true, velocityMS: [0, 0, 0] } });
        equal(frame.g, 1, 'on the ground without g data the g falls back to 1');
        equal(frame.fpmVisible, false, 'noData hides the FPM even when a velocity is present');
        deepEqual(
            frame.flags,
            { onGround: true, hover: false, stale: false, noData: true, rotorDamage: false, tailRotorDamage: false },
            'the noData frame reports onGround and noData, not hover',
        );
        assertFinite(frame);
    }

    // 3. stale-only: the flags are reported independently; precedence is the
    //    renderer's job.
    {
        const frame = buildFrame({ stale: true, state: { t: 1, onGround: true, velocityMS: [0, 0, 0] } });
        equal(frame.flags.stale, true, 'stale is reported when set');
        equal(frame.flags.onGround, true, 'the state onGround passes through');
        equal(frame.flags.hover, false, 'on the ground the hover flag is false');
        equal(frame.flags.noData, false, 'stale alone does not set noData');
        equal(frame.g, 1, 'stale on the ground still falls back to 1 g');
    }

    // 4. Airborne and slow: hover.
    {
        const frame = buildFrame({ state: { t: 1, onGround: false, velocityMS: [1, 1, 0] } });
        closeTo(frame.speedMs, Math.SQRT2, 1e-12, 'the speed is the velocity magnitude');
        equal(frame.flags.onGround, false, 'the airborne state passes through');
        equal(frame.flags.hover, true, 'airborne below 3 m/s is a hover');
        equal(frame.fpmVisible, false, 'below the 2 m/s floor the FPM stays hidden');
    }

    // 5. Cruise speed: hover off, FPM visible, Mach derived from ground speed.
    {
        const frame = buildFrame({ state: { t: 1, onGround: false, velocityMS: [0, 50, 0] } });
        equal(frame.speedMs, 50, 'a pure forward velocity reads its magnitude');
        equal(frame.flags.hover, false, 'at 50 m/s the hover flag is off');
        equal(frame.fpmVisible, true, 'at 50 m/s the FPM is visible');
        closeTo(frame.mach, 50 / SPEED_OF_SOUND_MS, 1e-12, `Mach is ground speed over ${SPEED_OF_SOUND_MS} m/s`);
        // -atan2(0, 50) is -0, so assert with a tolerance.
        closeTo(frame.alpha, 0, 0, 'level flight reads zero alpha');
        equal(frame.beta, 0, 'level flight reads zero beta');
        closeTo(frame.fpmX, 0, 0, 'level flight keeps the FPM on the waterline (x)');
        closeTo(frame.fpmY, 0, 0, 'level flight keeps the FPM on the waterline (y)');
    }

    // 6. Attitude and heading pass-through: the visual vectors are the sole
    //    attitude source (world space, Z up).
    {
        const rad = Math.PI / 180;
        const f = buildFrame({
            state: {
                t: 1,
                onGround: false,
                dir: 350,
                velocityMS: [0, 10, 0],
                // 30 deg nose up, pointing north, level wings.
                vectorDir: [0, Math.cos(30 * rad), Math.sin(30 * rad)],
                vectorUp: [0, -Math.sin(30 * rad), Math.cos(30 * rad)],
            },
        });
        closeTo(f.pitch, 30, 1e-9, 'a 30 deg nose-up vector reads +30 pitch');
        closeTo(f.roll, 0, 1e-9, 'level wings read zero roll');
        equal(f.heading, 350, 'a 350 deg heading passes through');

        equal(buildFrame({ state: { t: 1, onGround: true, dir: -10, velocityMS: [0, 0, 0] } }).heading, 350, 'a negative heading wraps into [0, 360)');
        equal(buildFrame({ state: { t: 1, onGround: true, dir: 360, velocityMS: [0, 0, 0] } }).heading, 0, '360 wraps to 0');
    }

    // 6b. Vector attitude conventions (world space, Z up): right bank is
    //     positive roll, level wings read zero.
    {
        const rad = Math.PI / 180;
        // 30 deg nose up, pointing north, level wings.
        const pitched = {
            t: 1,
            onGround: false,
            dir: 0,
            vectorDir: [0, Math.cos(30 * rad), Math.sin(30 * rad)],
            vectorUp: [0, -Math.sin(30 * rad), Math.cos(30 * rad)],
        };
        closeTo(buildFrame({ state: pitched }).pitch, 30, 1e-9, 'a 30 deg nose-up vector reads +30 pitch');
        closeTo(buildFrame({ state: pitched }).roll, 0, 1e-9, 'level wings read zero roll from the vectors');

        // 30 deg right bank, pointing north (up axis tilts toward the right,
        // staying orthogonal to the nose).
        const banked = {
            t: 1,
            onGround: false,
            dir: 0,
            vectorDir: [0, 1, 0],
            vectorUp: [Math.sin(30 * rad), 0, Math.cos(30 * rad)],
        };
        closeTo(buildFrame({ state: banked }).roll, 30, 1e-9, 'a 30 deg right bank reads +30 roll');
        // The mirror image: a 30 deg left bank reads -30.
        closeTo(
            buildFrame({ state: { ...banked, vectorUp: [-Math.sin(30 * rad), 0, Math.cos(30 * rad)] } }).roll,
            -30,
            1e-9,
            'a 30 deg left bank reads -30 roll',
        );
    }

    // 7. AOA arrives in radians and leaves in degrees; NaN reads null.
    {
        closeTo(
            buildFrame({ state: { t: 1, onGround: false, aoa: Math.PI / 2, velocityMS: [0, 10, 0] } }).aoa,
            90,
            1e-9,
            'the AOA is converted from radians to degrees',
        );
        equal(buildFrame({ state: { t: 1, onGround: true, aoa: 0, velocityMS: [0, 0, 0] } }).aoa, 0, 'zero AOA stays 0');
        ok(buildFrame({ state: { t: 1, onGround: true, aoa: NaN, velocityMS: [0, 0, 0] } }).aoa === null, 'a NaN AOA reads null, not NaN');
    }

    // 8. The externally derived g passes through; non-finite values fall back
    //    (ground 1, airborne null).
    {
        equal(buildFrame({ g: 2.5, state: { t: 1, onGround: false, velocityMS: [0, 10, 0] } }).g, 2.5, 'a finite g input passes through');
        equal(buildFrame({ g: NaN, state: { t: 1, onGround: true, velocityMS: [0, 0, 0] } }).g, 1, 'a NaN g falls back to the ground value');
        ok(buildFrame({ g: Infinity, state: { t: 1, onGround: false, velocityMS: [0, 10, 0] } }).g === null, 'a non-finite g airborne reads null, not a false zero');
    }

    // 9. NaN altitudes read null; finite values pass. The vertical speed comes
    //    from the derived input, not from the state payload.
    {
        const frame = buildFrame({ state: { t: 1, onGround: true, altBaro: NaN, altRadar: 123.4, velocityMS: [0, 0, 0] } });
        ok(frame.altBaro === null, 'a NaN baro altitude reads null');
        equal(frame.altRadar, 123.4, 'a finite radar altitude passes through');
        ok(frame.vs === null, 'no vs input reads null vertical speed');
        closeTo(buildFrame({ vs: 4.25 }).vs, 4.25, 1e-12, 'a finite vs input passes through');
        ok(buildFrame({ vs: NaN }).vs === null, 'a NaN vs input reads null, not NaN');
        assertFinite(frame);
    }

    // 10. Damage chips: only a strict true anim flag sets them.
    {
        const damaged = buildFrame({ anim: { rotorDamage: true, tailRotorDamage: false } });
        equal(damaged.flags.rotorDamage, true, 'a true rotor damage flag sets the frame flag');
        equal(damaged.flags.tailRotorDamage, false, 'a false tail rotor flag stays false');

        const tailOnly = buildFrame({ anim: { tailRotorDamage: true } });
        equal(tailOnly.flags.tailRotorDamage, true, 'a true tail rotor flag sets the frame flag');
        equal(tailOnly.flags.rotorDamage, false, 'an absent rotor flag is not damage');

        const none = buildFrame();
        equal(none.flags.rotorDamage, false, 'no anim payload means no damage');
    }

    // 11. The frame does not depend on the options (the renderer uses them).
    {
        const withOptions = buildFrame({
            options: { hudTheme: 'day', hudSize: 'large', updateRate: 'eco', showPitchLadder: false, reducedMotion: true, showRawValues: true },
            state: { t: 1, onGround: false, velocityMS: [0, 20, 0] },
        });
        const withoutOptions = buildFrame({ state: { t: 1, onGround: false, velocityMS: [0, 20, 0] } });
        deepEqual(withOptions, withoutOptions, 'the same sample yields the same frame for any options');
        isType(withOptions.speedMs, 'number', 'the speed stays a number');
    }

    // 12. The default options keep their documented values.
    deepEqual(
        defaultHudOptions(),
        {
            hudTheme: 'night',
            hudSize: 'normal',
            updateRate: 'full',
            showPitchLadder: true,
            reducedMotion: false,
            showRawValues: false,
        },
        'defaultHudOptions returns the documented defaults',
    );
}
