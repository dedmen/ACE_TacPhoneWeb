/**
 * Unit tests for the Air HUD attitude maths (`attitudeMath.ts`).
 *
 * Pins the sign conventions the rest of the HUD relies on: headings wrap to
 * [0, 360), the vector pitch/roll conventions (nose elevation is pitch,
 * right bank is positive roll), and the alpha/beta/Mach/FPM derivations stay
 * guarded and clamped exactly as documented. (The G readout is pinned by the
 * derivatives tests; the dead `computeG`/`GFilter` copy was removed.)
 * Fully deterministic; no timers.
 */

import { equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    AOA_MIN_SPEED_MS,
    BETA_FOV_DEG,
    FPM_MIN_SPEED_MS,
    PITCH_FOV_DEG,
    SPEED_OF_SOUND_MS,
    aoaFromVectors,
    computeAlpha,
    computeBeta,
    computeMach,
    fpmOffsetPixels,
    fpmVisible,
    lerpAngle,
    pitchFromVector,
    rollFromVectors,
    speedMagnitude,
    wrapDeg180,
    wrapHeading,
} from '../../src/attitudeMath.ts';

export const name = 'attitude-math';
export const description = 'pitch/roll/heading wraps, alpha/beta guards, Mach clamp, FPM, lerpAngle';

/** Asserts a float within an absolute epsilon. */
function closeTo(actual, expected, epsilon, message = 'Value is not close to the expected value') {
    ok(
        typeof actual === 'number' && Number.isFinite(actual) && Math.abs(actual - expected) <= epsilon,
        `${message}\n  expected: ~${expected}\n  actual:   ${actual}`,
    );
}

/** Fails when the value is NaN (a HUD number must never be NaN). */
function notNaN(value, message = 'Value must not be NaN') {
    ok(typeof value === 'number' && Number.isFinite(value), `${message}\n  actual: ${value}`);
}

export async function run() {
    // 1. wrapDeg180: (-180, 180]; both poles land on +180.
    equal(wrapDeg180(0), 0, '0 stays 0');
    equal(wrapDeg180(90), 90, '90 stays 90');
    equal(wrapDeg180(-90), -90, '-90 stays -90');
    equal(wrapDeg180(180), 180, '180 wraps to +180');
    equal(wrapDeg180(-180), 180, '-180 (the edge) wraps to +180, not -180');
    equal(wrapDeg180(190), -170, '190 wraps to -170');
    equal(wrapDeg180(-190), 170, '-190 wraps to 170');
    equal(wrapDeg180(360), 0, '360 wraps to 0');
    equal(wrapDeg180(-360), 0, '-360 wraps to 0');
    equal(wrapDeg180(540), 180, '540 wraps to +180');

    // 2. wrapHeading: [0, 360) across 0/360.
    equal(wrapHeading(0), 0, '0 stays 0');
    equal(wrapHeading(360), 0, '360 wraps to 0');
    equal(wrapHeading(-5), 355, '-5 wraps to 355');
    equal(wrapHeading(365), 5, '365 wraps to 5');
    equal(wrapHeading(-360), 0, '-360 wraps to 0');
    equal(wrapHeading(725), 5, '725 wraps to 5');

    // 5. Alpha: atan2(vz, vy), positive when the path points up (a climb);
    //    the slow-flight guard (|vy| < 0.1) returns 0.
    equal(computeAlpha([0, 0.05, 0]), 0, 'slow forward speed (vy=0.05) guards alpha to 0');
    equal(computeAlpha([0, -0.05, 0]), 0, 'slow backward speed guards alpha to 0');
    equal(computeAlpha([0, 0, 50]), 0, 'zero forward speed guards alpha to 0');
    closeTo(computeAlpha([0, 10, 0]), 0, 1e-9, 'level flight at speed is alpha 0');
    closeTo(computeAlpha([0, 10, 10]), 45, 1e-9, 'climbing 45 deg reads alpha +45 (path up is positive)');
    closeTo(computeAlpha([0, 10, -10]), -45, 1e-9, 'diving 45 deg reads alpha -45 (path down is negative)');
    closeTo(computeAlpha([0, -10, 0]), 180, 1e-9, 'purely backward reads alpha +180');

    // 6. Beta: asin(vx / max(0.1, |v|)) in degrees; the 0.1 floor pins slow flight.
    equal(computeBeta([0, 10, 0]), 0, 'zero sideslip is beta 0');
    closeTo(computeBeta([5, 10, 0]), 26.56505117707799, 1e-9, 'vx=5, vy=10 is beta atan(0.5)');
    equal(computeBeta([30, 0, 0]), 90, 'purely lateral clamps to beta 90');
    closeTo(computeBeta([0.05, 0.04, 0]), 30, 1e-9, 'below the 0.1 m/s floor the sine uses 0.1, not the magnitude');

    // 7. speedMagnitude.
    equal(speedMagnitude([3, 4, 0]), 5, '3-4-0 vector is 5');
    equal(speedMagnitude([0, 0, 0]), 0, 'zero vector is 0');
    closeTo(speedMagnitude([1, 1, 1]), Math.sqrt(3), 1e-9, 'unit cube diagonal is sqrt(3)');

    // 8. computeMach: clamped to [0, 3] with the constant speed of sound.
    equal(computeMach(0), 0, '0 m/s is Mach 0');
    equal(computeMach(-50), 0, 'negative speed clamps to Mach 0');
    equal(computeMach(SPEED_OF_SOUND_MS), 1, `the speed of sound (${SPEED_OF_SOUND_MS} m/s) is Mach 1`);
    closeTo(computeMach(170.15), 0.5, 1e-12, 'half the speed of sound is Mach 0.5');
    closeTo(computeMach(3 * SPEED_OF_SOUND_MS), 3, 1e-12, '3x the speed of sound is Mach 3');
    equal(computeMach(5000), 3, '5000 m/s clamps to Mach 3');

    // 9. fpmVisible: hidden below the 2 m/s floor, visible at/above it.
    equal(fpmVisible(FPM_MIN_SPEED_MS - 0.001), false, 'just below the floor the FPM is hidden');
    equal(fpmVisible(FPM_MIN_SPEED_MS), true, 'at the floor the FPM is visible');
    equal(fpmVisible(0), false, 'parked (0 m/s) hides the FPM');
    equal(fpmVisible(50), true, 'cruise speed shows the FPM');

    // 10. fpmOffsetPixels quadrant math on a 450x360 field.
    {
        const w = 450;
        const h = 360;
        // The offset is -(alpha / 36) * h, which is -0 at zero alpha: assert
        // with a tolerance so the sign of zero cannot fail the check.
        closeTo(fpmOffsetPixels(0, 0, w, h).x, 0, 0, 'zero alpha/beta sits at the centre (x)');
        closeTo(fpmOffsetPixels(0, 0, w, h).y, 0, 0, 'zero alpha/beta sits at the centre (y)');
        equal(fpmOffsetPixels(0, BETA_FOV_DEG, w, h).x, w, 'a right slip (beta +45) moves the FPM +x to the right edge');
        equal(fpmOffsetPixels(0, -BETA_FOV_DEG, w, h).x, -w, 'a left slip (beta -45) moves the FPM -x to the left edge');
        equal(fpmOffsetPixels(PITCH_FOV_DEG, 0, w, h).y, -h, 'a 36 deg up alpha moves the FPM -y to the top edge');
        equal(fpmOffsetPixels(-PITCH_FOV_DEG, 0, w, h).y, h, 'a 36 deg down alpha moves the FPM +y to the bottom edge');
        const quadrant = fpmOffsetPixels(18, -BETA_FOV_DEG, w, h);
        equal(quadrant.x, -w, 'up alpha with left slip: x stays at the left edge');
        closeTo(quadrant.y, -180, 1e-12, 'up alpha with left slip: y is half a field above centre');
        notNaN(fpmOffsetPixels(9, 11.25, w, h).x, 'a small alpha/beta offset must not be NaN');
        closeTo(fpmOffsetPixels(9, 11.25, w, h).x, 112.5, 1e-9, 'beta 11.25 of 45 is a quarter field wide');
        closeTo(fpmOffsetPixels(9, 11.25, w, h).y, -90, 1e-9, 'alpha 9 of 36 is a quarter field high');
    }

    // 11. lerpAngle: shortest path, through 0 (not 180) and across the pole.
    equal(lerpAngle(0, 90, 0.5), 45, 'a plain quarter turn lerps linearly');
    closeTo(lerpAngle(90, 0, 0.25), 67.5, 1e-12, 'the reverse direction lerps linearly too');
    equal(lerpAngle(350, 10, 0.5), 0, '350 -> 10 crosses 0, not 180');
    equal(lerpAngle(10, 350, 0.5), 0, '10 -> 350 crosses 0 the other way');
    closeTo(lerpAngle(350, 10, 0.25), -5, 1e-12, 'a quarter of 350 -> 10 is -5 (i.e. 355)');
    equal(lerpAngle(0, 90, 0), 0, 't=0 returns the start angle');
    equal(lerpAngle(0, 90, 1), 90, 't=1 returns the end angle');
    equal(lerpAngle(350, 10, 0), -10, 'the result always wraps into (-180, 180], even at t = 0');
    equal(lerpAngle(179, -179, 0.5), 180, '179 -> -179 crosses the +/-180 pole, landing on +180');
    equal(lerpAngle(-170, 170, 0.5), 180, '-170 -> 170 also crosses the pole');

    // 11b. Vector attitude (world space, Z up): the HUD's sole attitude
    //      source.
    {
        const rad = Math.PI / 180;
        // Pitch: the nose elevation.
        closeTo(pitchFromVector([0, Math.cos(30 * rad), Math.sin(30 * rad)]), 30, 1e-9, 'a 30 deg nose-up vector reads +30');
        closeTo(pitchFromVector([0, Math.cos(30 * rad), -Math.sin(30 * rad)]), -30, 1e-9, 'a 30 deg nose-down vector reads -30');
        equal(pitchFromVector([0, 1, 0]), 0, 'a level nose reads 0 pitch');
        closeTo(pitchFromVector([0, 10, 10]), 45, 1e-9, 'non-unit vectors are normalized first');
        equal(pitchFromVector([0, 0, 0]), 0, 'a zero vector guards to 0');

        // Roll: right bank positive, left negative, level zero.
        const north = [0, 1, 0];
        equal(rollFromVectors(north, [0, 0, 1]), 0, 'level wings read 0 roll');
        closeTo(rollFromVectors(north, [Math.sin(30 * rad), 0, Math.cos(30 * rad)]), 30, 1e-9, 'a 30 deg right bank reads +30');
        closeTo(rollFromVectors(north, [-Math.sin(30 * rad), 0, Math.cos(30 * rad)]), -30, 1e-9, 'a 30 deg left bank reads -30');
        closeTo(
            rollFromVectors(north, [Math.sin(60 * rad), 0, Math.cos(60 * rad)]),
            60,
            1e-9,
            'a 60 deg right bank reads +60',
        );
        // Pitched nose with level wings: the bank is measured around the nose.
        closeTo(
            rollFromVectors([0, Math.cos(20 * rad), Math.sin(20 * rad)], [0, -Math.sin(20 * rad), Math.cos(20 * rad)]),
            0,
            1e-9,
            'a pitched nose with level wings still reads 0 roll',
        );
        // Degenerate: nose straight up has no defined bank plane.
        equal(rollFromVectors([0, 0, 1], [1, 0, 0]), 0, 'a vertical nose guards to 0 roll');
        equal(rollFromVectors([0, 0, 0], [0, 0, 1]), 0, 'a zero forward vector guards to 0 roll');
    }

    // 11c. Angle of attack from the world forward vector and velocity.
    {
        const rad = Math.PI / 180;
        const levelNose = [0, Math.cos(10 * rad), Math.sin(10 * rad)];
        ok(aoaFromVectors(levelNose, [0, 0.5, 0]) === null, 'below the speed floor the AOA is hidden');
        equal(aoaFromVectors([0, 1, 0], [0, 20, 0]), 0, 'level nose, level flight: 0 AOA');
        closeTo(aoaFromVectors(levelNose, [0, 20, 0]), -10, 1e-9, 'a 10 deg nose up on a level flight path reads -10');
        closeTo(aoaFromVectors([0, 1, 0], [0, 20 * Math.cos(10 * rad), 20 * Math.sin(10 * rad)]), 10, 1e-9, 'a 10 deg climb with a level nose reads +10');
        equal(aoaFromVectors([0, 0, 0], [0, 20, 0]), null, 'a zero forward vector reads null');
        equal(AOA_MIN_SPEED_MS, 3, 'the AOA speed floor stays 3 m/s');
    }

    // 12. Every exported constant the HUD geometry tests rely on is stable.
    equal(PITCH_FOV_DEG, 36, 'the pitch field of view stays 36 deg');
    equal(BETA_FOV_DEG, 45, 'the beta field of view stays 45 deg');
    equal(FPM_MIN_SPEED_MS, 2, 'the FPM floor stays 2 m/s');
    ok(true, 'attitude-math module loaded');
}
