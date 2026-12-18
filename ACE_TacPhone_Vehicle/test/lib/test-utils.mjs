/**
 * Small helpers shared by the Vehicle test tiers.
 *
 * The shared host test library (`ACE_TacPhone_Main/test/lib`) does not export
 * these yet, so the Vehicle tiers keep them here until it does.
 */

import { ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

/** Small deterministic wait (the live game is a flaky target). */
export function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Prefixes every line, for readable multi-line error output. */
export function indent(text, prefix = '  ') {
    return String(text).split('\n').map((line) => `${prefix}${line}`).join('\n');
}

/** Asserts a float within an absolute epsilon. */
export function closeTo(actual, expected, epsilon, message = 'Value is not close to the expected value') {
    ok(
        typeof actual === 'number' && Number.isFinite(actual) && Math.abs(actual - expected) <= epsilon,
        `${message}\n  expected: ~${expected}\n  actual:   ${actual}`,
    );
}
