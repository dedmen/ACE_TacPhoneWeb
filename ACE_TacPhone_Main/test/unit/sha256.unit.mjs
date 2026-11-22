/**
 * Unit tests for the dependency-free SHA-256 used in the in-game page
 * (`crypto.subtle` does not exist on the `blob:`-loaded page).
 *
 * Fixed vectors pin the implementation; everything else is checked against
 * Node's `crypto`, which is the independent reference the .NET relay's
 * `SHA256.HashData(Encoding.UTF8...)` must also match.
 */

import { createHash, randomBytes } from 'node:crypto';

import { equal } from '../lib/assertions.mjs';
import { sha256BytesHex, sha256Hex } from '../../src/Backend/Sha256.ts';

export const name = 'sha256';
export const description = 'SHA-256 fixed vectors plus cross-check against Node crypto';

function referenceHex(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

export async function run() {
    // ------------------------------------------------------------------
    // Fixed test vectors (RFC 6234 / FIPS 180-2).
    // ------------------------------------------------------------------
    {
        equal(
            sha256Hex(''),
            'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
            'empty string vector',
        );
        equal(
            sha256Hex('abc'),
            'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
            '"abc" vector',
        );
    }

    // ------------------------------------------------------------------
    // Block boundary lengths against the reference implementation.
    // 55/56/111/112/119/120 cross the 64-byte padding boundaries.
    // ------------------------------------------------------------------
    {
        for (const length of [0, 1, 54, 55, 56, 57, 110, 111, 112, 113, 119, 120, 121, 1000]) {
            const text = 'a'.repeat(length);
            equal(sha256Hex(text), referenceHex(text), `length ${length}`);
        }
    }

    // ------------------------------------------------------------------
    // UTF-8 content: the hash is over the UTF-8 bytes, not the code units.
    // ------------------------------------------------------------------
    {
        for (const text of ['Кa32', '位置消息', '€', 'a€b', 'ßüß'.repeat(100)]) {
            equal(sha256Hex(text), referenceHex(text), `utf-8 "${text.slice(0, 8)}..."`);
        }
    }

    // ------------------------------------------------------------------
    // Random bulk data, including high bytes through the byte variant.
    // ------------------------------------------------------------------
    {
        const bulk = randomBytes(1024 * 64).toString('utf8');
        equal(sha256Hex(bulk), referenceHex(bulk), '64 KB of pseudo-random text');

        for (const size of [1, 63, 64, 65, 127, 128, 1000]) {
            const bytes = randomBytes(size);
            equal(
                sha256BytesHex(bytes),
                createHash('sha256').update(bytes).digest('hex'),
                `raw bytes, ${size} bytes`,
            );
        }
    }
}
