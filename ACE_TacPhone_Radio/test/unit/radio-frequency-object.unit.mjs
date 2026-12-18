/**
 * Unit tests for the `radio.frequency` chat object
 * (`RadioFrequencyObject.ts`): build, action shape, round-trip and the
 * validation rejections of `PLAN_RADIO.md` §9.1.
 */

import { deepEqual, equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    FREQUENCY_OBJECT_KIND,
    FREQUENCY_OBJECT_VERSION,
    buildFrequencyChatObject,
    readFrequencyObjectData,
} from '../../src/RadioFrequencyObject.ts';

// `buildFrequencyChatObject()` localizes its subtitle through t(), which needs
// the host. The unit tier gives it a minimal, deterministic table: the key
// with its %1/%2 placeholders filled in.
function windowStub() {
    return {
        TacPhone: {
            localization: {
                t: (key, ...args) => {
                    let text = key;
                    args.forEach((arg, index) => {
                        text = text.replace(`%${index + 1}`, String(arg));
                    });
                    return text;
                },
            },
            // The preview accent follows the host palette; the radio amber is
            // the field-variant accent.
            theme: {
                palette: () => ({ accent: '#d5a13c' }),
            },
        },
    };
}

export const name = 'radio-frequency-object';
export const description = 'radio.frequency chat object build and validation';

export async function run() {
    // The stub is installed inside run() and removed again: the unit runner
    // imports every module into one Node process, so a module-scope
    // `globalThis.window` would leak into the modules that run after this one.
    const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
    const previousWindow = globalThis.window;
    globalThis.window = windowStub();

    try {
        // 1. The object round-trips through its own validator.
        {
            const data = { v: 1, frequency: 43.5, band: 'sr', channel: 3, author: 'Alpha', createdAt: 123 };
            const object = buildFrequencyChatObject(data);

            equal(object.kind, FREQUENCY_OBJECT_KIND, 'the object kind is radio.frequency');
            equal(object.version, FREQUENCY_OBJECT_VERSION, 'the object version is 1');
            equal(object.data, data, 'the payload is carried by identity');
            deepEqual(readFrequencyObjectData(object.data), data, 'the payload survives a round-trip');
        }

        // 2. The action routes through the radio service and panel.
        {
            const object = buildFrequencyChatObject({ v: 1, frequency: 150.125, author: 'Bravo', createdAt: 1 });

            deepEqual(
                object.action,
                {
                    service: 'radio',
                    panelId: 'ACE_TacPhone_Radio',
                    method: 'tuneTo',
                    args: [object.data],
                    policy: 'ask',
                },
                'the action routes through the radio service',
            );
            equal(object.preview.title, '150.1', 'the preview title is the frequency at one decimal');
            equal(object.preview.color, '#d5a13c', 'the preview color is the host amber accent');
            ok(typeof object.preview.subtitle === 'string' && object.preview.subtitle !== '', 'the preview subtitle is localized');
        }

        // 3. Validation rejects a wrong version, a non-finite frequency,
        // a missing author and non-objects.
        {
            const valid = { v: 1, frequency: 43.5, author: 'Alpha', createdAt: 1 };
            ok(readFrequencyObjectData(valid), 'a valid payload is accepted');

            equal(readFrequencyObjectData({ ...valid, v: 2 }), null, 'a wrong version is rejected');
            equal(readFrequencyObjectData({ ...valid, v: undefined }), null, 'a missing version is rejected');
            equal(readFrequencyObjectData({ ...valid, frequency: NaN }), null, 'a NaN frequency is rejected');
            equal(readFrequencyObjectData({ ...valid, frequency: Infinity }), null, 'an infinite frequency is rejected');
            equal(readFrequencyObjectData({ ...valid, frequency: '43.5' }), null, 'a string frequency is rejected');
            equal(readFrequencyObjectData({ ...valid, frequency: undefined }), null, 'a missing frequency is rejected');
            equal(readFrequencyObjectData({ ...valid, author: undefined }), null, 'a missing author is rejected');
            equal(readFrequencyObjectData({ ...valid, author: '' }), null, 'an empty author is rejected');
            equal(readFrequencyObjectData(null), null, 'null is rejected');
            equal(readFrequencyObjectData('43.5'), null, 'a non-object is rejected');
        }
    } finally {
        if (hadWindow) {
            globalThis.window = previousWindow;
        } else {
            delete globalThis.window;
        }
    }
}
