/**
 * Unit tests for frequency parsing, formatting and channel math
 * (`Frequency.ts`).
 */

import { equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    FREQUENCY_INPUT_PATTERN,
    NEAR_CHANNEL_EPSILON,
    clampChannel,
    compareFrequency,
    formatFrequency,
    frequencyInRange,
    frequencyRange,
    initialTuneChannel,
    nearestChannel,
    parseFrequency,
    roundFrequency,
} from '../../src/Frequency.ts';

export const name = 'frequency';
export const description = 'frequency parse/format, bands, channel clamp, nearestChannel and tune preselect';

export async function run() {
    // 1. parse accepts plain decimals with up to 3 decimals.
    {
        equal(parseFrequency('43.5'), 43.5, 'a plain decimal parses');
        equal(parseFrequency('43.500'), 43.5, 'three decimals parse');
        equal(parseFrequency('146'), 146, 'an integer parses');
        equal(parseFrequency(' 43.5 '), 43.5, 'surrounding whitespace is trimmed');
    }

    // 2. parse accepts game-supplied numbers (written channels arrive as numbers).
    {
        equal(parseFrequency(85.9), 85.9, 'a number parses');
        equal(parseFrequency(316), 316, 'an integer number parses');
        equal(parseFrequency(43.500000000000004), 43.5, 'float representation noise normalises to 3 decimals');
        equal(parseFrequency(43.12345), 43.123, 'a number with more than 3 decimals rounds to 3');

        for (const input of [NaN, Infinity, -1]) {
            equal(parseFrequency(input), null, `parseFrequency(${String(input)}) is rejected`);
        }
    }

    // 3. parse rejects everything the plan names.
    {
        const rejected = [
            '',
            'abc',
            '43,5',
            '-1',
            '1e3',
            '43.1234',
            '43.',
            '.5',
            '43.5e1',
            'NaN',
            'Infinity',
            '+43.5',
        ];

        for (const input of rejected) {
            equal(parseFrequency(input), null, `parseFrequency(${JSON.stringify(input)}) is rejected`);
        }
    }

    // 4. format renders one decimal with a collapsed zero, '--' for non-finite.
    {
        equal(formatFrequency(43.5), '43.5', '43.5 formats to 43.5');
        equal(formatFrequency(123.0), '123', '123.0 collapses to 123 like the game');
        equal(formatFrequency(123), '123', 'an integer formats without a decimal point');
        equal(formatFrequency(146.58), '146.6', 'more than one decimal rounds to one');
        equal(formatFrequency(146.42), '146.4', 'a value below half rounds down');
        equal(formatFrequency(0), '0', 'zero formats to 0');
        equal(formatFrequency(NaN), '--', 'NaN formats to --');
        equal(formatFrequency(Infinity), '--', 'Infinity formats to --');
    }

    // 4b. roundFrequency matches TFAR's one-decimal contract.
    {
        equal(roundFrequency(123.04), 123, '0.04 rounds away to the integer');
        equal(roundFrequency(43.25), 43.3, 'a half rounds up');
        equal(roundFrequency(43.5), 43.5, 'an exact decimal survives');
    }

    // 4c. the per-kind bands mirror TFAR's defines.hpp.
    {
        equal(frequencyRange('sr').min, 30, 'the SR band starts at 30');
        equal(frequencyRange('sr').max, 512, 'the SR band ends at 512');
        equal(frequencyRange('lr').min, 30, 'the LR band starts at 30');
        equal(frequencyRange('lr').max, 87, 'the LR band ends at 87');

        ok(frequencyInRange('sr', 30) && frequencyInRange('sr', 512), 'the SR band includes its bounds');
        ok(!frequencyInRange('sr', 29.9) && !frequencyInRange('sr', 512.1), 'outside the SR band is rejected');
        ok(frequencyInRange('lr', 87) && !frequencyInRange('lr', 87.1), 'the LR band tops out at 87');
        ok(!frequencyInRange('sr', NaN), 'a non-finite frequency is never in range');
    }

    // 4d. typed input allows at most one decimal.
    {
        ok(FREQUENCY_INPUT_PATTERN.test('43.1'), 'one decimal passes the input pattern');
        ok(FREQUENCY_INPUT_PATTERN.test('43'), 'an integer passes the input pattern');
        ok(!FREQUENCY_INPUT_PATTERN.test('43.12'), 'two decimals fail the input pattern');
        ok(!FREQUENCY_INPUT_PATTERN.test('43.1234'), 'four decimals fail the input pattern');
        ok(!FREQUENCY_INPUT_PATTERN.test('-43.1'), 'a sign fails the input pattern');
    }

    // 5. clamp rounds and clamps into 1..8.
    {
        equal(clampChannel(0), 1, '0 clamps to 1');
        equal(clampChannel(9), 8, '9 clamps to 8');
        equal(clampChannel(3), 3, 'a valid channel is kept');
        equal(clampChannel(3.4), 3, '3.4 rounds down');
        equal(clampChannel(3.6), 4, '3.6 rounds up');
        equal(clampChannel(NaN), 1, 'NaN clamps to 1');
    }

    // 6. compareFrequency is a sort comparator.
    {
        ok(compareFrequency(146.5, 146.6) < 0, 'smaller compares before');
        ok(compareFrequency(146.6, 146.5) > 0, 'larger compares after');
        equal(compareFrequency(146.5, 146.5), 0, 'equal frequencies compare equal');
    }

    // 7. nearestChannel picks the closest match within the epsilon.
    {
        const frequencies = ['100.000', '', '146.525', '150.000', '155.000', '160.000', '165.000', '170.000'];

        equal(nearestChannel(frequencies, 146.525), 3, 'an exact match finds its channel');
        equal(
            nearestChannel(frequencies, 146.525 + NEAR_CHANNEL_EPSILON / 2),
            3,
            'a frequency inside the epsilon matches',
        );
        equal(
            nearestChannel(frequencies, 146.525 + NEAR_CHANNEL_EPSILON + 1e-4),
            null,
            'a frequency beyond the epsilon matches nothing',
        );
        equal(nearestChannel(frequencies, 100.2), null, 'an empty or far channel is not matched');

        const twoClose = ['150.000', '150.001', '', '', '', '', '', ''];
        equal(
            nearestChannel(twoClose, 150.0008),
            2,
            'the closest of two matching channels wins',
        );

        equal(nearestChannel([], 146.5), null, 'no channels means no match');
        equal(nearestChannel(frequencies, NaN), null, 'a non-finite target matches nothing');

        // Game snapshots mix strings (config defaults) and numbers (written channels).
        const mixed = ['100.000', 146.525, 150.000, '', '', '', '', ''];
        equal(nearestChannel(mixed, 146.525), 2, 'a numeric entry matches');
        equal(nearestChannel(mixed, 150.0007), 3, 'a numeric entry wins over an empty one');
    }

    // 8. initialTuneChannel preselects the tune dialog's channel.
    {
        const radio = (mainChannel, extra = {}) => ({
            frequencies: ['100.000', '', '146.525', '150.000', '155.000', '160.000', '165.000', '170.000'],
            mainChannel,
            ...extra,
        });

        equal(initialTuneChannel(radio(1), 146.525), 3, 'a matching channel preselects itself');
        equal(initialTuneChannel(radio(1), 123.456), 1, 'no match falls back to the main channel');
        equal(initialTuneChannel(radio(5), 123.456), 5, 'the fallback follows the main channel');
        equal(
            initialTuneChannel(radio(1, { frequencies: ['100.000', '146.525', '', '', '', '', '', ''] }), 146.525),
            2,
            'the matching channel wins regardless of the main channel',
        );
        equal(
            initialTuneChannel(radio(0, { frequencies: ['', '', '', '', '', '', '', ''] }), 146.525),
            1,
            'an unknown main channel (0) clamps to 1',
        );
    }
}
