/**
 * Unit tests for the state-stream derivatives (`derivatives.ts`).
 *
 * `StateDerivatives` is the pure step between the 20 Hz state pushes and the
 * two gauges the payload does not carry: vertical speed (from the world
 * vertical velocity) and load factor (from the vehicle-frame vertical
 * velocity). Both
 * must read null until the history is long enough, track a steady trend,
 * ignore malformed samples, and forget everything on reset. Fully
 * deterministic; no timers (the sample timestamps are synthetic).
 */

import { ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { StateDerivatives } from '../../src/derivatives.ts';

export const name = 'derivatives';
export const description = 'vertical speed and load factor from the state history';

/** Asserts a float within an absolute epsilon. */
function closeTo(actual, expected, epsilon, message = 'Value is not close to the expected value') {
    ok(
        typeof actual === 'number' && Number.isFinite(actual) && Math.abs(actual - expected) <= epsilon,
        `${message}\n  expected: ~${expected}\n  actual:   ${actual}`,
    );
}

/**
 * Feeds a steady-state sample at 20 Hz (0.05 s apart). With vectorUp fixed to
 * world +z, the velocity's z is both the world vertical (VS) and the
 * vehicle-frame vertical (G), so one argument drives both gauges.
 */
function makeSample(t, alt, vz, withVelocity = true) {
    const state = { t, posATL: [0, 0, alt] };
    if (withVelocity) {
        state.velocity = [0, 0, vz];
        state.vectorUp = [0, 0, 1];
    }
    return state;
}

export async function run() {
    // 1. Empty and short histories read null for both gauges.
    {
        const d = new StateDerivatives();
        ok(d.vs() === null, 'an empty history reads null vertical speed');
        ok(d.g() === null, 'an empty history reads null load factor');
        d.push(makeSample(0, 100, 0));
        ok(d.vs() === null, 'a single sample reads null vertical speed');
        d.push(makeSample(0.05, 100, 0));
        ok(d.vs() === null, '0.05 s of history is below the VS minimum baseline');
        ok(d.g() === null, '0.05 s of history is below the G minimum baseline');
    }

    // 2. A steady 2 m/s climb: once the window is full the VS reads ~+2.
    //    (The altitude may change too - only the world velocity drives VS.)
    {
        const d = new StateDerivatives();
        for (let i = 0; i <= 20; i += 1) {
            d.push(makeSample(i * 0.05, 100 + 2 * i * 0.05, 2));
        }
        closeTo(d.vs(), 2, 1e-9, 'a steady 2 m/s climb reads ~+2 m/s');
    }

    // 3. A steady 3 m/s descent reads negative.
    {
        const d = new StateDerivatives();
        for (let i = 0; i <= 20; i += 1) {
            d.push(makeSample(i * 0.05, 100 - 3 * i * 0.05, -3));
        }
        closeTo(d.vs(), -3, 1e-9, 'a steady 3 m/s descent reads ~-3 m/s');
    }

    // 4. Level flight reads ~0 (not a false trend from the altitude offset).
    {
        const d = new StateDerivatives();
        for (let i = 0; i <= 20; i += 1) {
            d.push(makeSample(i * 0.05, 100, 0));
        }
        closeTo(d.vs(), 0, 1e-9, 'level flight reads ~0 m/s');
    }

    // 5. Load factor: level flight at constant vertical velocity is 1 g.
    {
        const d = new StateDerivatives();
        for (let i = 0; i <= 20; i += 1) {
            d.push(makeSample(i * 0.05, 100, 12));
        }
        closeTo(d.g(), 1, 1e-9, 'constant vertical velocity is 1 g');
    }

    // 6. Load factor: accelerating upward at 10 m/s^2 is ~1 + 10/9.81 g.
    {
        const d = new StateDerivatives();
        for (let i = 0; i <= 20; i += 1) {
            const t = i * 0.05;
            d.push(makeSample(t, 100, 10 + 10 * t));
        }
        closeTo(d.g(), 1 + 10 / 9.81, 1e-9, 'accelerating up at 10 m/s^2 reads ~2.02 g');
    }

    // 7. Load factor: decelerating the climb (pulling out) reads > 1 g.
    {
        const d = new StateDerivatives();
        for (let i = 0; i <= 20; i += 1) {
            const t = i * 0.05;
            // vUp grows from 0 to 10: +10 m/s^2 (alt = 100 + 5t^2 matches it).
            d.push(makeSample(t, 100 + 5 * t * t, 10 * t));
        }
        closeTo(d.g(), 1 + 10 / 9.81, 1e-9, 'an increasing vUp over the window reads ~2.02 g');
    }

    // 8. Without velocity/vectorUp the load factor stays null (a false
    //    constant 1 g would be worse than no data).
    {
        const d = new StateDerivatives();
        for (let i = 0; i <= 20; i += 1) {
            d.push(makeSample(i * 0.05, 100, 0, false));
        }
        ok(d.g() === null, 'missing velocity/vectorUp reads null load factor');
        ok(d.vs() === null, 'the vertical speed needs the world velocity, not a fake zero');
    }

    // 9. Malformed samples are ignored, they do not corrupt the history.
    {
        const d = new StateDerivatives();
        d.push({ t: 0 });
        d.push({ posATL: [0, 0, 100] });
        d.push({ t: 0.05, posATL: [0, 0, Number.NaN] });
        ok(d.vs() === null, 'malformed-only samples read null');
        for (let i = 2; i <= 18; i += 1) {
            d.push(makeSample(i * 0.05, 100 + 2 * (i * 0.05 - 0.1), 2));
        }
        closeTo(d.vs(), 2, 1e-9, 'valid samples after malformed ones still read the trend');
    }

    // 10. reset() forgets the history.
    {
        const d = new StateDerivatives();
        for (let i = 0; i <= 20; i += 1) {
            d.push(makeSample(i * 0.05, 100 + 4 * i * 0.05, 4));
        }
        ok(d.vs() !== null, 'before reset the trend is readable');
        d.reset();
        ok(d.vs() === null, 'after reset the vertical speed is null again');
        ok(d.g() === null, 'after reset the load factor is null again');
    }

    // 11. The history is bounded: samples beyond the window drop out.
    {
        const d = new StateDerivatives();
        for (let i = 0; i < 400; i += 1) {
            d.push(makeSample(i * 0.05, 100, 0));
        }
        closeTo(d.vs(), 0, 1e-9, 'a long history still reads the current trend');
    }

    ok(true, 'derivatives module loaded');
}
