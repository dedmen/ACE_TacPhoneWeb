/**
 * Unit tests for the `map.position` chat-object contract
 * (`src/MapGps/PositionChatObject.ts`).
 *
 * The Messenger composer produces the object; this app owns the kind and the
 * card. The object carries no serialized `action` on purpose: the route action
 * is only granted while a GPS panel is mounted, which is when the
 * `MessagingBridge` renderer registers an `activate()`.
 */

import { deepEqual, equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    POSITION_OBJECT_KIND,
    POSITION_OBJECT_VERSION,
    formatPosition,
    readPositionObjectData,
} from '../../src/MapGps/PositionChatObject.ts';

export const name = 'position-chat-object';
export const description = 'map.position payload contract: kind, reader, card text';

export async function run() {
    // 1. The contract constants.
    equal(POSITION_OBJECT_KIND, 'map.position', 'the chat object kind is the documented one');
    equal(POSITION_OBJECT_VERSION, 1, 'the chat object version is the documented one');

    // 2. A payload the composer produces is accepted.
    {
        const data = readPositionObjectData({ position: [1234.6, 5678.2] });
        ok(data !== null, 'a valid payload is accepted');
        deepEqual(data, { position: [1234.6, 5678.2] }, 'the accepted payload keeps the position');
    }

    // 3. Extra fields are ignored; the payload stays a position.
    {
        const data = readPositionObjectData({ position: [1, 2], label: 'somewhere', version: 1 });
        ok(data !== null, 'extra fields do not break acceptance');
        deepEqual(Object.keys(data).sort(), ['position'], 'only the position survives');
    }

    // 4. Malformed payloads are rejected.
    for (const [name, value] of [
        ['null', null],
        ['undefined', undefined],
        ['string', '1234 5678'],
        ['object without position', {}],
        ['empty position', { position: [] }],
        ['one coordinate', { position: [1] }],
        ['non-numeric coordinate', { position: [1, 'a'] }],
        ['NaN coordinate', { position: [Number.NaN, 2] }],
        ['infinite coordinate', { position: [Number.POSITIVE_INFINITY, 2] }],
    ]) {
        equal(readPositionObjectData(value), null, `${name} is rejected`);
    }

    // 5. The card text rounds to whole metres.
    equal(formatPosition([1234.4, 5678.6]), '1234 5679', 'whole-metre card text');
    // Math.round rounds halves toward +Infinity: -12.5 -> -12.
    equal(formatPosition([-12.5, 0.4]), '-12 0', 'negative and sub-metre coordinates');
}
