/**
 * Frequency parsing, formatting and channel math.
 *
 * Browser-free; every rule the frequency editor and the `tuneTo` flow need
 * lives here so the unit tier can reach it. Frequencies are MHz as plain
 * decimals; TFAR only stores one decimal place (`TFAR_FREQ_ROUND_POWER 10`).
 */

import type { RadioDevice } from './api';

/**
 * Plain decimal for game-supplied state entries: up to 3 decimals; no sign,
 * no exponent, no grouping. State parsing stays lenient about extra decimals
 * (config defaults, other writers); typed input is checked against
 * {@link FREQUENCY_INPUT_PATTERN} instead.
 */
const FREQUENCY_PATTERN = /^\d+(\.\d{1,3})?$/;

/** Plain decimal for typed input: at most 1 decimal, like TFAR stores. */
export const FREQUENCY_INPUT_PATTERN = /^\d+(\.\d)?$/;

/** A channel frequency counts as a match within this many MHz. */
export const NEAR_CHANNEL_EPSILON = 1e-3;

/**
 * The frequency band of one radio kind, MHz. TFAR exposes these only as
 * preprocessor constants (`defines.hpp`: SW 30–512, LR/ASIP 30–87) and has
 * no per-radio config override, so both sides of the app keep the same
 * table.
 */
export function frequencyRange(kind: RadioDevice['kind']): { min: number; max: number } {
    return kind === 'sr' ? { min: 30, max: 512 } : { min: 30, max: 87 };
}

/** True when `frequency` is finite and inside `kind`'s band (bounds inclusive). */
export function frequencyInRange(kind: RadioDevice['kind'], frequency: number): boolean {
    if (!Number.isFinite(frequency)) {
        return false;
    }

    const { min, max } = frequencyRange(kind);
    return frequency >= min && frequency <= max;
}

/** Rounds to TFAR's one-decimal contract (`TFAR_FREQ_ROUND_FREQUENCY`). */
export function roundFrequency(frequency: number): number {
    return Math.round(frequency * 10) / 10;
}

/**
 * Parses a user-entered or game-supplied frequency.
 *
 * Game snapshots carry a mix: config-default channels are strings, channels
 * written through `SetFrequency` are numbers. Both are normalised to plain
 * decimals (at most 3 places) and rejected in the same shape: the empty
 * string, letters, comma decimals, negatives, exponents, more than three
 * decimals and anything non-finite. Returns null on reject.
 */
export function parseFrequency(input: string | number): number | null {
    let text: string;
    if (typeof input === 'number') {
        if (!Number.isFinite(input)) {
            return null;
        }
        // Normalise float representation noise to the 3-decimal contract
        text = input.toFixed(3);
    } else if (typeof input === 'string') {
        text = input.trim();
    } else {
        return null;
    }

    if (text === '' || !FREQUENCY_PATTERN.test(text)) {
        return null;
    }

    const value = Number(text);
    return Number.isFinite(value) ? value : null;
}

/**
 * Formats a frequency the way the game displays it: one decimal place with
 * a trailing zero collapsed (`formatFrequency(43.5)` is `"43.5"`,
 * `formatFrequency(43.0)` is `"43"`). Non-finite input renders as `"--"`.
 */
export function formatFrequency(frequency: number): string {
    if (typeof frequency !== 'number' || !Number.isFinite(frequency)) {
        return '--';
    }

    const rounded = roundFrequency(frequency);
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * The number of channels a radio reports: the length of its state array.
 * The panel clamps and renders against this, not a fixed count.
 */
export function radioChannelCount(radio: Pick<RadioDevice, 'frequencies'>): number {
    return radio.frequencies.length;
}

/**
 * Clamps a channel number into 1..`maxChannel`, rounding first. The default
 * bound is the TFAR radio's channel count; the panel passes
 * {@link radioChannelCount} once a state snapshot has arrived.
 * `clampChannel(0) === 1`, `clampChannel(9) === 8`.
 */
export function clampChannel(channel: number, maxChannel = 8): number {
    if (!Number.isFinite(channel)) {
        return 1;
    }

    return Math.min(maxChannel, Math.max(1, Math.round(channel)));
}

/**
 * Sort comparator for frequencies; non-finite values sort first.
 */
export function compareFrequency(a: number, b: number): number {
    const aFinite = Number.isFinite(a);
    const bFinite = Number.isFinite(b);

    if (aFinite && bFinite) {
        return a < b ? -1 : a > b ? 1 : 0;
    }

    if (!aFinite && !bFinite) {
        return 0;
    }

    return aFinite ? 1 : -1;
}

/**
 * Finds the channel (1-based) whose frequency matches `target` within
 * {@link NEAR_CHANNEL_EPSILON}; the closest one wins. Returns null when no
 * channel matches. `""` entries (unreadable) are skipped.
 */
export function nearestChannel(frequencies: readonly (string | number)[], target: number): number | null {
    if (typeof frequencies !== 'object' || frequencies === null || !Number.isFinite(target)) {
        return null;
    }

    let best: number | null = null;
    let bestDistance = Infinity;

    for (let index = 0; index < frequencies.length; index += 1) {
        const parsed = parseFrequency(frequencies[index] ?? '');
        if (parsed === null) {
            continue;
        }

        const distance = Math.abs(parsed - target);
        if (distance <= NEAR_CHANNEL_EPSILON && distance < bestDistance) {
            best = index + 1;
            bestDistance = distance;
        }
    }

    return best;
}

/**
 * Preselects the channel of one radio for a shared frequency (the tune
 * dialog's initial selection): the channel that already carries the
 * frequency within {@link NEAR_CHANNEL_EPSILON}, else the radio's main
 * channel, else 1.
 */
export function initialTuneChannel(
    radio: Pick<RadioDevice, 'frequencies' | 'mainChannel'>,
    frequency: number,
): number {
    const match = nearestChannel(radio.frequencies, frequency);
    return match !== null ? match : clampChannel(radio.mainChannel, radioChannelCount(radio));
}
