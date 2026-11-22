/**
 * Unit tests for the engine text decoder.
 *
 * The game page decodes base64 one UTF-16 code unit per byte, so non-ASCII
 * text arrives as a UTF-8 byte stream stored in a JS string ("Кa32" ->
 * "Ð\u009aa32"). `decodeGameText` must reverse that for real UTF-8, keep
 * pure ASCII (and already-decoded text) untouched, and never damage bytes
 * that are not valid UTF-8.
 */

import { assert, equal } from '../lib/assertions.mjs';
import { decodeGameText, decodeGameTextDeep } from '../../src/Backend/GameText.ts';

export const name = 'game-text';
export const description = 'engine text decoding: UTF-8 byte runs, ASCII passthrough, deep decode';

/** Replicates the engine's base64 -> JS string decode for `text`. */
function mangle(text) {
    const bytes = new TextEncoder().encode(text);
    let out = '';
    for (const byte of bytes)
        out += String.fromCharCode(byte);
    return out;
}

export async function run() {
    // ------------------------------------------------------------------
    // Pure ASCII is returned unchanged, without even copying.
    // ------------------------------------------------------------------
    {
        const text = 'plain ascii 123 {json: true}';
        const decoded = decodeGameText(text);
        assert(decoded === text, 'pure ASCII returns the same string, not a copy');
    }

    // ------------------------------------------------------------------
    // Mangled UTF-8 is recovered, including mixed ASCII/high-byte runs.
    // ------------------------------------------------------------------
    {
        equal(decodeGameText(mangle('Кa32')), 'Кa32', 'Cyrillic byte run is decoded');
        equal(decodeGameText(mangle('a b')), 'a b', 'ASCII text round-trips unchanged');

        const mixed = 'prefix-Кa32-middle-ßü-Кa32-suffix';
        equal(decodeGameText(mangle(mixed)), mixed, 'several UTF-8 runs among ASCII');

        const cjk = '位置消息';
        equal(decodeGameText(mangle(cjk)), cjk, 'multi-byte (3-byte) UTF-8 sequence');
    }

    // ------------------------------------------------------------------
    // Text that is already decoded correctly is not damaged.
    // ------------------------------------------------------------------
    {
        // A real non-latin1 code point (U+20AC > 0xFF) is not produced by the
        // byte path, so it must pass through even next to a byte run.
        equal(decodeGameText(mangle('К') + '€' + mangle('32')), 'К€32', 'high code point next to a byte run');

        const lone = String.fromCharCode(0x80); // invalid UTF-8 on its own
        equal(decodeGameText(lone), lone, 'a byte run that is not UTF-8 is kept as-is');
    }

    // ------------------------------------------------------------------
    // A large mostly-ASCII payload decodes correctly in one pass.
    // ------------------------------------------------------------------
    {
        const payload = 'A'.repeat(1 << 20) + 'Кa32' + 'B'.repeat(1 << 20);
        equal(decodeGameText(mangle(payload)), payload, 'a 2 MB mostly-ASCII payload');
    }

    // ------------------------------------------------------------------
    // Deep decode walks arrays and objects, leaves everything else alone.
    // ------------------------------------------------------------------
    {
        const message = {
            a: mangle('Кa32'),
            b: [mangle('ß'), { c: 'plain', d: mangle('К') }],
            e: 42,
            f: null,
            g: true,
        };

        const decoded = decodeGameTextDeep(message);
        equal(decoded.a, 'Кa32', 'object string');
        equal(decoded.b[0], 'ß', 'array string');
        equal(decoded.b[1].c, 'plain', 'nested object string unchanged');
        equal(decoded.b[1].d, 'К', 'nested object string decoded');
        equal(decoded.e, 42, 'number untouched');
        assert(decoded.f === null, 'null untouched');
        assert(decoded.g === true, 'boolean untouched');
    }
}
