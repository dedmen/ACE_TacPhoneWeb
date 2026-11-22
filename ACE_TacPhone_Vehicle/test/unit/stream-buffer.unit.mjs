/**
 * Unit tests for the 20 Hz state ring buffer (`streamBuffer.ts`).
 *
 * Pins the interpolation contract the HUD render loop relies on: numbers lerp
 * linearly, angles take the shortest path, arrays and booleans come from the
 * nearest sample, a playhead past the newest sample clamps to it (nothing is
 * extrapolated), eviction keeps the last MAX_SAMPLES, out-of-order samples
 * are dropped, and the stale/noData thresholds are strict (age > threshold).
 * Fully deterministic; every clock is injected.
 */

import { assert, deepEqual, equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    MAX_PLAYHEAD_AHEAD_MS,
    MAX_SAMPLES,
    NO_DATA_MS,
    STALE_MS,
    StreamBuffer,
} from '../../src/streamBuffer.ts';

export const name = 'stream-buffer';
export const description = 'sample interpolation, angle wrap, playhead clamp, eviction, stale/noData thresholds';

/** Asserts a float within an absolute epsilon. */
function closeTo(actual, expected, epsilon, message = 'Value is not close to the expected value') {
    ok(
        typeof actual === 'number' && Number.isFinite(actual) && Math.abs(actual - expected) <= epsilon,
        `${message}\n  expected: ~${expected}\n  actual:   ${actual}`,
    );
}

export async function run() {
    // 1. An empty buffer: null sample, infinite age, stale and no-data.
    {
        const buffer = new StreamBuffer();
        equal(buffer.size, 0, 'a fresh buffer holds no samples');
        ok(buffer.sampleAt(1) === null, 'an empty buffer samples null');
        assert(!Number.isFinite(buffer.ageMs(0)), 'an empty buffer has an infinite age');
        equal(buffer.isStale(0), true, 'an empty buffer is stale');
        equal(buffer.isNoData(0), true, 'an empty buffer is no-data');
    }

    // 2. A single sample is returned for any playhead position.
    {
        const buffer = new StreamBuffer();
        buffer.push({ t: 5, rpm: 0.4 }, 1000);
        equal(buffer.size, 1, 'one push holds one sample');
        deepEqual(buffer.sampleAt(1), { t: 5, rpm: 0.4 }, 'a single sample is returned before its time');
        deepEqual(buffer.sampleAt(50), { t: 5, rpm: 0.4 }, 'a single sample is returned after its time');
    }

    // 3. Midpoint interpolation: numbers lerp, headings wrap through 0,
    //    arrays come from the nearer sample (t = 0.5 counts as the later one).
    {
        const buffer = new StreamBuffer();
        buffer.push({ t: 0, rpm: 0.2, dir: 350, velocityMS: [1, 0, 0] }, 0);
        buffer.push({ t: 1, rpm: 0.4, dir: 10, velocityMS: [2, 0, 0] }, 50);
        const at = buffer.sampleAt(0.5);
        closeTo(at.rpm, 0.3, 1e-12, 'rpm lerps to the midpoint');
        equal(at.dir, 0, 'the heading wraps through 0, not 180');
        equal(at.t, 0.5, 'the interpolated sample carries the playhead time');
        deepEqual(at.velocityMS, [2, 0, 0], 'at t = 0.5 the velocity comes from the later sample');
    }

    // 4. A quarter of the way: linear and shortest-path angle lerp.
    {
        const buffer = new StreamBuffer();
        buffer.push({ t: 0, rpm: 0.2, dir: 350, velocityMS: [1, 0, 0] }, 0);
        buffer.push({ t: 1, rpm: 0.4, dir: 10, velocityMS: [2, 0, 0] }, 50);
        const at = buffer.sampleAt(0.25);
        closeTo(at.rpm, 0.25, 1e-12, 'rpm lerps a quarter of the way');
        closeTo(at.dir, -5, 1e-12, 'a quarter of 350 -> 10 is -5 (i.e. 355), still shortest path');
        deepEqual(at.velocityMS, [1, 0, 0], 'below t = 0.5 the velocity comes from the earlier sample');
    }

    // 4b. Every attitude vector rides the interpolated sample: roll comes from
    //     vectorDir+vectorUp and AOA from vectorDir+velocity, so a dropped
    //     field would silently read level / null AOA.
    {
        const buffer = new StreamBuffer();
        buffer.push(
            { t: 0, vectorDir: [0, 1, 0], vectorUp: [0, 0, 1], velocity: [0, 10, 0] },
            0,
        );
        buffer.push(
            { t: 1, vectorDir: [0, 0.9, 0.44], vectorUp: [0, -0.44, 0.9], velocity: [0, 12, 3] },
            50,
        );
        const early = buffer.sampleAt(0.25);
        deepEqual(early.vectorDir, [0, 1, 0], 'below t = 0.5 the forward vector comes from the earlier sample');
        deepEqual(early.vectorUp, [0, 0, 1], 'below t = 0.5 the up vector comes from the earlier sample');
        deepEqual(early.velocity, [0, 10, 0], 'below t = 0.5 the world velocity comes from the earlier sample');
        const late = buffer.sampleAt(0.75);
        deepEqual(late.vectorUp, [0, -0.44, 0.9], 'above t = 0.5 the up vector comes from the later sample');
        deepEqual(late.velocity, [0, 12, 3], 'above t = 0.5 the world velocity comes from the later sample');

        const missingUp = new StreamBuffer();
        missingUp.push({ t: 0, vectorDir: [0, 1, 0], vectorUp: [0, 0, 1] }, 0);
        missingUp.push({ t: 1, vectorDir: [0, 0.9, 0.44] }, 50);
        deepEqual(
            missingUp.sampleAt(0.75).vectorUp,
            [0, 0, 1],
            'when the later sample has no up vector the earlier one is kept',
        );
    }

    // 6. Missing fields fall back to the sample that has them.
    {
        const aOnly = new StreamBuffer();
        aOnly.push({ t: 0, rpm: 0.2 }, 0);
        aOnly.push({ t: 1 }, 50);
        closeTo(aOnly.sampleAt(0.5).rpm, 0.2, 1e-12, 'when the later sample has no rpm the earlier one is kept');

        const bOnly = new StreamBuffer();
        bOnly.push({ t: 0 }, 0);
        bOnly.push({ t: 1, rpm: 0.4 }, 50);
        closeTo(bOnly.sampleAt(0.5).rpm, 0.4, 1e-12, 'when the earlier sample has no rpm the later one is kept');

        const neither = new StreamBuffer();
        neither.push({ t: 0, speed: 1 }, 0);
        neither.push({ t: 1, speed: 3 }, 50);
        ok(neither.sampleAt(0.5).rpm === undefined, 'a field no sample has stays undefined');
    }

    // 7. Booleans follow the nearest sample.
    {
        const buffer = new StreamBuffer();
        buffer.push({ t: 0, onGround: true }, 0);
        buffer.push({ t: 1, onGround: false }, 50);
        equal(buffer.sampleAt(0.25).onGround, true, 'early in the span the earlier onGround wins');
        equal(buffer.sampleAt(0.75).onGround, false, 'late in the span the later onGround wins');
    }

    // 8. Extrapolation cap: past the newest sample the playhead clamps to it,
    //    before the first sample the first one is returned.
    {
        const buffer = new StreamBuffer();
        buffer.push({ t: 0, rpm: 0.2 }, 0);
        buffer.push({ t: 1, rpm: 0.4 }, 500);
        closeTo(buffer.sampleAt(1 + MAX_PLAYHEAD_AHEAD_MS / 1000).rpm, 0.4, 1e-12, 'at the playhead-ahead clamp the newest sample is returned');
        closeTo(buffer.sampleAt(50).rpm, 0.4, 1e-12, 'far past the newest sample stays at the newest value, not extrapolated');
        deepEqual(buffer.sampleAt(-10), { t: 0, rpm: 0.2 }, 'before the first sample the first one is returned');
    }

    // 9. Eviction keeps the last MAX_SAMPLES samples.
    {
        const buffer = new StreamBuffer();
        for (let t = 0; t <= 9; t += 1) {
            buffer.push({ t, rpm: t }, t * 50);
        }
        equal(buffer.size, MAX_SAMPLES, `the ring keeps at most ${MAX_SAMPLES} samples`);
        equal(buffer.sampleAt(0).t, 2, 'after eviction the oldest kept sample is t = 2');
        equal(buffer.sampleAt(9).t, 9, 'the newest sample survives eviction');
        closeTo(buffer.sampleAt(5.5).rpm, 5.5, 1e-12, 'interpolation still works inside the evicted ring');
    }

    // 10. Out-of-order samples are dropped; a duplicate timestamp is kept.
    {
        const buffer = new StreamBuffer();
        buffer.push({ t: 5, rpm: 0.5 }, 0);
        buffer.push({ t: 3, rpm: 0.3 }, 100);
        equal(buffer.size, 1, 'an out-of-order sample (older t) is dropped');
        closeTo(buffer.sampleAt(5).rpm, 0.5, 1e-12, 'the buffer still holds the newest sample after the drop');
        buffer.push({ t: 5, rpm: 0.6 }, 200);
        equal(buffer.size, 2, 'a sample with the same t as the newest is kept');
    }

    // 11. Stale / no-data boundaries: strict (age > threshold).
    {
        const buffer = new StreamBuffer();
        buffer.push({ t: 1 }, 1000);
        equal(buffer.ageMs(1500), STALE_MS, `age is exactly STALE_MS (${STALE_MS} ms) when now is 1500`);
        equal(buffer.isStale(1500), false, 'at exactly STALE_MS the stream is not stale yet (strict >)');
        equal(buffer.isStale(1501), true, 'one ms past STALE_MS the stream is stale');
        equal(buffer.isNoData(1501), false, 'stale is not (yet) no-data');
        equal(buffer.isNoData(3000), false, 'at exactly NO_DATA_MS the stream is not no-data yet (strict >)');
        equal(buffer.isNoData(3001), true, 'one ms past NO_DATA_MS the stream is no-data');
    }

    // 12. reset() drops everything.
    {
        const buffer = new StreamBuffer();
        buffer.push({ t: 1 }, 1000);
        buffer.reset();
        equal(buffer.size, 0, 'reset drops every sample');
        ok(buffer.sampleAt(1) === null, 'after reset the buffer samples null');
        assert(!Number.isFinite(buffer.ageMs(5000)), 'after reset the age is infinite again');
        equal(buffer.isStale(5000), true, 'after reset the buffer is stale');
    }

    // 13. The constants the HUD and the game side agree on stay put.
    equal(MAX_SAMPLES, 8, 'the ring keeps 8 samples');
    equal(MAX_PLAYHEAD_AHEAD_MS, 100, 'the playhead-ahead clamp stays 100 ms');
    equal(STALE_MS, 500, 'the stale threshold stays 500 ms');
    equal(NO_DATA_MS, 2000, 'the no-data threshold stays 2000 ms');
}
