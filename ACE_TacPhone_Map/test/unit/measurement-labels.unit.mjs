/**
 * Unit tests for the measurement label declutter
 * (`src/MapMarkers/MeasurementLabelLayout.ts`).
 *
 * The screen-space pass must keep two labels from two visible measured
 * polylines from stacking on top of each other: the earlier id (sorted) keeps
 * its natural position, a colliding label is nudged through the fixed
 * vertical ladder, and only when every candidate collides is it dropped.
 * The layout is pure geometry; label widths are injected.
 */

import { deepEqual, equal, notEqual, ok, isNumber } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { layoutMeasurementLabels } from '../../src/MapMarkers/MeasurementLabelLayout.ts';

export const name = 'measurement-labels';
export const description = 'deterministic screen-space declutter of persisted measurement labels';

// Centered 1000x1000 viewport at resolution 0.1 m/px: map (x, y) lands at
// screen (10x + 500, 500 - 10y).
const VIEW = { center: [0, 0], resolution: 0.1, width: 1000, height: 1000 };
// Deterministic width: 8 px per glyph, plus the layout's own 4 px halo pad.
const measureWidth = (text) => text.length * 8;

const label = (index, anchor, text = '120 m') => ({
    index,
    anchor,
    offsetX: 0,
    offsetY: 12,
    text,
    textAlign: 'center',
});

const entry = (id, labels) => ({ id, labels });

export function run() {
    // 1. Labels far apart stay at their natural position.
    {
        const result = layoutMeasurementLabels(
            [entry('line-a', [label(0, [0, 0])]), entry('line-b', [label(0, [50, 50])])],
            VIEW,
            measureWidth,
        );

        deepEqual(result.get('line-a').get(0), { dx: 0, dy: 0 }, 'a label without collision keeps its offset');
        deepEqual(result.get('line-b').get(0), { dx: 0, dy: 0 }, 'the second label keeps its offset too');
    }

    // 2. The common case: two parallel measurements with colliding distance
    //    labels. The earlier id wins the natural spot; the other is nudged
    //    down by the first ladder step instead of stacking.
    {
        const colliding = () => [
            entry('line-a', [label(0, [0, 0])]),
            entry('line-b', [label(0, [0, 0])]),
        ];

        const result = layoutMeasurementLabels(colliding(), VIEW, measureWidth);
        deepEqual(result.get('line-a').get(0), { dx: 0, dy: 0 }, 'the earlier id keeps the natural position');
        deepEqual(result.get('line-b').get(0), { dx: 0, dy: 20 }, 'the colliding label is nudged down');

        // The same input in reversed insertion order must produce the same
        // result: the winner is the id, not the arrival order.
        const reversed = layoutMeasurementLabels([...colliding()].reverse(), VIEW, measureWidth);
        deepEqual(reversed.get('line-a').get(0), { dx: 0, dy: 0 }, 'reversed input: the earlier id still wins');
        deepEqual(reversed.get('line-b').get(0), { dx: 0, dy: 20 }, 'reversed input: the nudge is the same');
    }

    // 3. Six labels on one spot: the ladder holds five (0, +20, -20, +40,
    //    -40) and the sixth is dropped instead of stacking.
    {
        const ids = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6'];
        const result = layoutMeasurementLabels(
            ids.map(id => entry(id, [label(0, [0, 0])])),
            VIEW,
            measureWidth,
        );

        const dyes = ids.map(id => result.get(id).get(0));
        deepEqual(dyes[0], { dx: 0, dy: 0 }, 'the first label takes the natural spot');
        deepEqual(dyes[1], { dx: 0, dy: 20 }, 'the second takes +20');
        deepEqual(dyes[2], { dx: 0, dy: -20 }, 'the third takes -20');
        deepEqual(dyes[3], { dx: 0, dy: 40 }, 'the fourth takes +40');
        deepEqual(dyes[4], { dx: 0, dy: -40 }, 'the fifth takes -40');
        equal(dyes[5], null, 'the sixth does not stack and is dropped');
    }

    // 4. One entry keeps every label it can place; only the label that does
    //    not fit is moved, and the result covers every index.
    {
        const labels = [label(0, [0, 0]), label(1, [0, 0]), label(2, [30, 30])];
        const result = layoutMeasurementLabels([entry('line-a', labels)], VIEW, measureWidth);

        const placements = result.get('line-a');
        equal(placements.size, 3, 'every label index gets a placement');
        deepEqual(placements.get(0), { dx: 0, dy: 0 }, 'the first label keeps its spot');
        isNumber(placements.get(1).dy, 'the second colliding label is nudged, not dropped');
        notEqual(placements.get(1).dy, 0, 'the nudge actually moves the label');
        deepEqual(placements.get(2), { dx: 0, dy: 0 }, 'a far label keeps its spot');
    }

    // 5. An unusable view (zero resolution) lays out nothing.
    {
        const result = layoutMeasurementLabels(
            [entry('line-a', [label(0, [0, 0])])],
            { center: [0, 0], resolution: 0, width: 1000, height: 1000 },
            measureWidth,
        );

        ok(result.size === 0, 'no placements are produced without a usable view');
    }
}
