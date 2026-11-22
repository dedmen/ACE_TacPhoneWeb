/**
 * Unit tests for the gzip/base64 payload helpers.
 *
 * `Compression.ts` is the only pure part of the terrain/layout pipeline:
 * strings in, base64 out, and back. Node provides Blob, the compression
 * streams, Response and data-URL fetch, but not FileReader, so the tests
 * install the same FileReader shim the relay-manager suite uses.
 */

import { Buffer } from 'node:buffer';

import { assert, isString, matchString } from '../lib/assertions.mjs';
import { compressAndToBase64, decompressFromBase64 } from '../../src/Backend/Compression.ts';

export const name = 'compression';
export const description = 'gzip round-trip, size sanity and malformed-payload rejection';

// Node has no FileReader global; the shim mirrors the browser API the helpers
// rely on (readAsDataURL / readAsArrayBuffer on a Blob).
if (typeof globalThis.FileReader === 'undefined') {
    globalThis.FileReader = class FileReader {
        result = null;
        onloadend = null;
        onerror = null;

        readAsDataURL(blob) {
            blob.arrayBuffer()
                .then(buffer => {
                    this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`;
                    this.onloadend?.();
                })
                .catch(error => this.onerror?.(error));
        }

        readAsArrayBuffer(blob) {
            blob.arrayBuffer()
                .then(buffer => {
                    this.result = buffer;
                    this.onloadend?.();
                })
                .catch(error => this.onerror?.(error));
        }
    };
}

export async function run() {
    // ------------------------------------------------------------------
    // Round trips: the decoded payload must equal the original string.
    // ------------------------------------------------------------------
    {
        const text = 'The quick brown fox jumps over the lazy dog.';
        const base64 = await compressAndToBase64(text);
        isString(base64, 'compressAndToBase64 resolves a string');
        matchString(base64, /^[A-Za-z0-9+/]+={0,2}$/, 'the payload is plain base64');
        assert(
            (await decompressFromBase64(base64)) === text,
            'ASCII round trip loses no data',
        );
    }

    {
        const text = 'Кa32 中文 🚁 terrain layer with ünïcödé';
        const base64 = await compressAndToBase64(text);
        assert(
            (await decompressFromBase64(base64)) === text,
            'multibyte UTF-8 round trip loses no data',
        );
    }

    {
        const base64 = await compressAndToBase64('');
        assert(
            (await decompressFromBase64(base64)) === '',
            'the empty string survives the round trip',
        );
    }

    // ------------------------------------------------------------------
    // Repeated text must actually shrink: the helpers are only worth the
    // stream machinery if gzip earns its keep on terrain-sized payloads.
    // ------------------------------------------------------------------
    {
        const text = 'terrain-layer-svg '.repeat(1024); // 16 KiB
        const base64 = await compressAndToBase64(text);
        const rawBase64 = Math.ceil(text.length / 3) * 4;

        assert(
            base64.length < rawBase64 / 2,
            `repeated 16 KiB payload should compress to well under half its base64 size `
            + `(got ${base64.length} of ${rawBase64})`,
        );
    }

    // ------------------------------------------------------------------
    // Malformed input rejects instead of throwing or resolving garbage.
    // ------------------------------------------------------------------
    {
        let rejected = false;
        try {
            await decompressFromBase64('!!!definitely-not-base64!!!');
        } catch {
            rejected = true;
        }
        assert(rejected, 'invalid base64 must reject');
    }

    {
        // Valid base64, but the bytes are not a gzip stream.
        const notGzip = Buffer.from('plain text, no gzip here').toString('base64');
        let rejected = false;
        try {
            await decompressFromBase64(notGzip);
        } catch {
            rejected = true;
        }
        assert(rejected, 'non-gzip bytes must reject');
    }
}
