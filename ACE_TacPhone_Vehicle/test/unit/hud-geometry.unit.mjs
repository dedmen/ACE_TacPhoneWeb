/**
 * Unit tests for the HUD geometry helpers (`pitchLadderTicks`,
 * `rollPointerAngle`, `headingTapeLabels` in `hudRenderer.ts`) and the
 * flight-path marker offset consistency between the view model and
 * `attitudeMath.ts`.
 *
 * The renderer draws with these numbers, so the tick sets, the pointer angle
 * sign and the tape labels are the contract: which 10 deg lines are on
 * screen, their y ordering, and which headings show across the 0/360 wrap.
 */

import { assert, deepEqual, equal, isNumber, isArray } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    headingTapeLabels,
    pitchLadderTicks,
    rollPointerAngle,
} from '../../src/hudRenderer.ts';
import { fpmOffsetPixels } from '../../src/attitudeMath.ts';
import { buildHudFrame, defaultHudOptions } from '../../src/hudViewModel.ts';

export const name = 'hud-geometry';
export const description = 'pitch ladder ticks, roll pointer angle, heading tape labels, FPM offset consistency';

/** The labels of a tick set, in the order the helper returns them. */
function labelsOf(ticks) {
    return ticks.map((tick) => tick.label);
}

export async function run() {
    // 1. pitchLadderTicks at level flight: symmetric 10 deg lines around 0,
    //    y strictly decreasing as the pitch label grows.
    {
        const ticks = pitchLadderTicks(0, 360, 360, 1);
        deepEqual(labelsOf(ticks), [-20, -10, 0, 10, 20], 'level flight shows the -20..20 ladder lines');
        deepEqual(ticks.map((tick) => tick.y), [380, 280, 180, 80, -20], 'each line sits one pxPerDeg (10 px) per 10 deg');
        assert(ticks.every((tick) => isNumber(tick.y)), 'tick y values must be numbers');
        for (let index = 1; index < ticks.length; index += 1) {
            assert(ticks[index].y < ticks[index - 1].y, 'tick y must strictly decrease as the pitch label grows');
        }
        const zero = ticks.find((tick) => tick.label === 0);
        equal(zero?.y, 180, 'the 0 deg line sits at the canvas centre');
    }

    // 2. Nose up: the visible window slides to positive pitches.
    {
        const ticks = pitchLadderTicks(30, 360, 360, 1);
        deepEqual(labelsOf(ticks), [10, 20, 30, 40, 50], 'at +30 pitch the visible lines are 10..50');
        equal(ticks.find((tick) => tick.label === 30)?.y, 180, 'the aircraft pitch line sits at the centre');
    }

    // 3. Steep dive: more lines than level because the half-diagonal grows
    //    with the off-centre pitch.
    {
        const ticks = pitchLadderTicks(-45, 360, 360, 1);
        deepEqual(labelsOf(ticks), [-70, -60, -50, -40, -30, -20], 'at -45 pitch the visible lines are -70..-20');
    }

    // 4. A wider canvas (smaller px per degree of the limit) keeps more lines.
    {
        const ticks = pitchLadderTicks(0, 600, 360, 1);
        deepEqual(labelsOf(ticks), [-30, -20, -10, 0, 10, 20, 30], 'a wider canvas keeps the -30..30 lines');
    }

    // 5. Scale shrinks the visible ladder.
    {
        const ticks = pitchLadderTicks(0, 360, 360, 2);
        deepEqual(labelsOf(ticks), [-10, 0, 10], 'a 2x scale halves the visible ladder to -10..10');
        deepEqual(ticks.map((tick) => tick.y), [380, 180, -20], 'a 2x scale doubles the px per degree');
    }

    // 6. rollPointerAngle: 0 at 0 roll, clockwise-positive for right bank.
    equal(rollPointerAngle(0), 0, 'zero roll is a zero pointer angle');
    deepEqual(
        [rollPointerAngle(30), rollPointerAngle(-30)],
        [Math.PI / 6, -Math.PI / 6],
        'a right bank (positive roll) is clockwise-positive, a left bank negative',
    );
    equal(rollPointerAngle(60), Math.PI / 3, '60 deg maps to PI/3 radians');
    equal(rollPointerAngle(90), Math.PI / 2, '90 deg maps to PI/2 radians');

    // 7. headingTapeLabels across the 0/360 wrap: always three marks at
    //    -10 / 0 / +10, 3-digit padded headings on both sides of north.
    {
        deepEqual(headingTapeLabels(357), [
            { label: '347', x: -10 },
            { label: '357', x: 0 },
            { label: '007', x: 10 },
        ], 'heading 357 shows 347 / 357 / 007 across the wrap');

        deepEqual(headingTapeLabels(0), [
            { label: '350', x: -10 },
            { label: '000', x: 0 },
            { label: '010', x: 10 },
        ], 'heading 0 shows 350 / 000 / 010');

        deepEqual(headingTapeLabels(355), [
            { label: '345', x: -10 },
            { label: '355', x: 0 },
            { label: '005', x: 10 },
        ], 'heading 355 shows 345 / 355 / 005');

        deepEqual(headingTapeLabels(5), [
            { label: '355', x: -10 },
            { label: '005', x: 0 },
            { label: '015', x: 10 },
        ], 'heading 5 shows 355 / 005 / 015');

        deepEqual(headingTapeLabels(90), [
            { label: '080', x: -10 },
            { label: '090', x: 0 },
            { label: '100', x: 10 },
        ], 'heading 90 shows 080 / 090 / 100');

        for (const heading of [-1, 359.4, 123.7]) {
            const marks = headingTapeLabels(heading);
            assert(isArray(marks) && marks.length === 3, 'every heading produces exactly three marks');
            deepEqual(marks.map((mark) => mark.x), [-10, 0, 10], 'the marks always sit at -10 / 0 / +10');
            for (const mark of marks) {
                assert(/^\d{3}$/.test(mark.label), `label "${mark.label}" must be 3-digit padded`);
            }
        }
    }

    // 8. FPM pixel offset consistency: the view model must produce exactly
    //    the same offset attitudeMath.fpmOffsetPixels does for its own alpha/beta.
    {
        const state = {
            t: 1,
            dir: 0,
            onGround: false,
            velocityMS: [15, 20, 20],
        };
        const widthPx = 450;
        const heightPx = 360;
        const frame = buildHudFrame({
            state,
            anim: undefined,
            options: defaultHudOptions(),
            widthPx,
            heightPx,
            stale: false,
            noData: false,
            g: null,
        });

        const expected = fpmOffsetPixels(frame.alpha, frame.beta, widthPx, heightPx);
        equal(frame.fpmX, expected.x, 'the view model FPM x equals attitudeMath.fpmOffsetPixels x');
        equal(frame.fpmY, expected.y, 'the view model FPM y equals attitudeMath.fpmOffsetPixels y');
        equal(frame.fpmVisible, true, 'the FPM is visible at this speed');
        assert(isNumber(frame.fpmX) && Number.isFinite(frame.fpmX), 'fpmX must be a finite number');
        assert(isNumber(frame.fpmY) && Number.isFinite(frame.fpmY), 'fpmY must be a finite number');

        // The offset must move with the canvas size, not be a fixed constant.
        const scaled = fpmOffsetPixels(frame.alpha, frame.beta, widthPx * 2, heightPx * 2);
        equal(scaled.x, expected.x * 2, 'doubling the canvas doubles the FPM offset');
        equal(scaled.y, expected.y * 2, 'doubling the canvas doubles the FPM offset');
    }
}
