/**
 * Unit tests for radio identity (`RadioId.ts`): decode/encode round-trip
 * and the rejections of `PLAN_RADIO.md` §9.1.
 */

import { deepEqual, equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    decodeRadioId,
    encodeRadioId,
    isLrId,
    isLrObjectGone,
} from '../../src/RadioId.ts';

export const name = 'radio-id';
export const description = 'radio id decode/encode round-trip and rejections';

export async function run() {
    // 1. An SR id is the class string; it never contains a space.
    {
        const sr = decodeRadioId('tf_anprc152');
        ok(sr, 'an SR class string decodes');
        equal(sr.kind, 'sr', 'the SR id decodes to kind sr');
        deepEqual(sr, { kind: 'sr', id: 'tf_anprc152' }, 'the SR id is the class string');
        equal(isLrId('tf_anprc152'), false, 'an SR id is not LR');
    }

    // 2. An LR id is "<netId> <qualifier>".
    {
        const lr = decodeRadioId('1234 16');
        deepEqual(lr, { kind: 'lr', netId: '1234', qualifier: '16' }, 'the LR id splits into netId and qualifier');
        equal(isLrId('1234 16'), true, 'an id with a space is LR');
    }

    // 3. encode is the exact inverse of decode.
    {
        const ids = ['tf_anprc152', 'tf_spr344', '1234 16', '5678 0', '9 31', '42 007'];

        for (const id of ids) {
            const decoded = decodeRadioId(id);
            ok(decoded, `${id} decodes`);
            equal(encodeRadioId(decoded), id, `encode(decode(${JSON.stringify(id)})) is the round-trip`);
        }
    }

    // 4. Empty, whitespace-only and padded ids are rejected.
    {
        const rejected = ['', '   ', ' ', '\t', ' tf_anprc152', 'tf_anprc152 ', ' 1234 16', '1234 16 '];

        for (const id of rejected) {
            equal(decodeRadioId(id), null, `decodeRadioId(${JSON.stringify(id)}) is rejected`);
            equal(isLrObjectGone(id), true, `isLrObjectGone(${JSON.stringify(id)}) reports gone`);
        }
    }

    // 5. The object-gone helper only flags unusable ids.
    {
        equal(isLrObjectGone('tf_anprc152'), false, 'a valid SR id is alive');
        equal(isLrObjectGone('1234 16'), false, 'a valid LR id is alive');
        equal(isLrObjectGone(null), true, 'a non-string handle is gone');
        equal(isLrObjectGone(42), true, 'a non-string value is gone');
    }
}
