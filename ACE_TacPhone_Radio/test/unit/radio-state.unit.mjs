/**
 * Unit tests for the panel state reducer (`RadioState.ts`): revision
 * ordering, transmit application, selection and visibility.
 */

import { deepEqual, equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    findRadio,
    initialRadioAppState,
    radioReducer,
    visibleRadios,
} from '../../src/RadioState.ts';

function srRadio(overrides = {}) {
    return {
        id: 'tf_anprc152',
        kind: 'sr',
        displayName: 'AN/PRC-152',
        mainChannel: 3,
        altChannel: 0,
        frequencies: ['100.000', '100.500', '150.000', '', '', '', '', ''],
        volume: 7,
        mainStereo: 0,
        altStereo: 0,
        speakers: false,
        txChannel: 0,
        txAdditional: false,
        ...overrides,
    };
}

function lrRadio(overrides = {}) {
    return {
        id: '1234 16',
        kind: 'lr',
        displayName: 'TFAR LR Radio',
        mainChannel: 1,
        altChannel: 2,
        frequencies: ['8.331', '9.500', '', '', '', '', '', ''],
        volume: 5,
        mainStereo: 0,
        altStereo: 1,
        speakers: true,
        txChannel: 0,
        txAdditional: false,
        ...overrides,
    };
}

function snapshot(radios, revision = 1, tx = null) {
    return { ready: true, radios, tx, revision };
}

function transmitMessage(overrides = {}) {
    return {
        a: 'ACE_TacPhone_Radio',
        c: 'Radio.Transmit',
        radioId: 'tf_anprc152',
        channel: 3,
        additional: false,
        active: true,
        source: 'web',
        token: 't1',
        ...overrides,
    };
}

export const name = 'radio-state';
export const description = 'snapshot reducer, transmit application and visibility';

export async function run() {
    // 1. An incoming snapshot with an older revision is dropped.
    {
        const state = radioReducer(initialRadioAppState, {
            type: 'snapshot',
            snapshot: snapshot([srRadio()], 5),
        });

        const stale = radioReducer(state, {
            type: 'snapshot',
            snapshot: snapshot([srRadio({ mainChannel: 1 })], 4),
        });
        equal(stale, state, 'an older revision does not move the state');
        equal(state.snapshot.radios[0].mainChannel, 3, 'the previous snapshot is kept');

        const newer = radioReducer(state, {
            type: 'snapshot',
            snapshot: snapshot([srRadio({ mainChannel: 4 })], 6),
        });
        equal(newer.snapshot.revision, 6, 'a newer revision is applied');
        equal(newer.snapshot.radios[0].mainChannel, 4, 'the newer radio data wins');
    }

    // 2. applyTransmit sets txChannel on the matching radio and clears it elsewhere.
    {
        const state = radioReducer(initialRadioAppState, {
            type: 'snapshot',
            snapshot: snapshot([srRadio(), lrRadio({ txChannel: 5, txAdditional: true })], 1),
        });

        const transmitting = radioReducer(state, { type: 'transmit', message: transmitMessage() });
        const sr = findRadio(transmitting.snapshot, 'tf_anprc152');
        equal(sr.txChannel, 3, 'the transmitting radio gets the channel');
        equal(sr.txAdditional, false, 'the transmitting radio gets the additional flag');
        const lr = findRadio(transmitting.snapshot, '1234 16');
        equal(lr.txChannel, 0, 'every other radio is cleared');
        equal(lr.txAdditional, false, 'the other radio additional flag is cleared');
        deepEqual(
            transmitting.snapshot.tx,
            { radioId: 'tf_anprc152', channel: 3, additional: false, source: 'web' },
            'snapshot.tx mirrors the push',
        );

        const stopped = radioReducer(transmitting, {
            type: 'transmit',
            message: transmitMessage({ active: false }),
        });
        equal(findRadio(stopped.snapshot, 'tf_anprc152').txChannel, 0, 'active:false clears the channel');
        equal(stopped.snapshot.tx, null, 'active:false clears snapshot.tx');
    }

    // 3. A removed radio clears the selection.
    {
        let state = radioReducer(initialRadioAppState, {
            type: 'snapshot',
            snapshot: snapshot([srRadio(), lrRadio()], 1),
        });

        state = radioReducer(state, { type: 'select', radioId: 'tf_anprc152' });
        equal(state.selectedRadioId, 'tf_anprc152', 'the radio is selected');

        state = radioReducer(state, { type: 'snapshot', snapshot: snapshot([lrRadio()], 2) });
        equal(state.selectedRadioId, null, 'a removed radio clears the selection');

        state = radioReducer(state, { type: 'select', radioId: 'tf_anprc152' });
        equal(state.selectedRadioId, null, 'selecting a radio the snapshot does not list is a no-op');
    }

    // 4. visibleRadios honours both/sr/lr.
    {
        const state = radioReducer(initialRadioAppState, {
            type: 'snapshot',
            snapshot: snapshot([srRadio(), lrRadio()], 1),
        });

        equal(visibleRadios(state.snapshot, 'both').length, 2, 'both shows every radio');
        deepEqual(visibleRadios(state.snapshot, 'sr').map(radio => radio.kind), ['sr'], 'sr shows only SR');
        deepEqual(visibleRadios(state.snapshot, 'lr').map(radio => radio.kind), ['lr'], 'lr shows only LR');
        deepEqual(visibleRadios(null, 'both'), [], 'no snapshot shows no radios');
    }

    // 5. altChannel 0 stays "none" through every action.
    {
        const state = radioReducer(initialRadioAppState, {
            type: 'snapshot',
            snapshot: snapshot([srRadio({ altChannel: 0 })], 1),
        });
        equal(findRadio(state.snapshot, 'tf_anprc152').altChannel, 0, 'altChannel 0 means none');

        const ptt = radioReducer(state, { type: 'ptt', ptt: { status: 'transmitting', token: 't1', startedAt: 42 } });
        equal(ptt.ptt.status, 'transmitting', 'the ptt action drives the ptt view');
        ok(ptt.snapshot === state.snapshot, 'the ptt action does not touch the snapshot');
        equal(findRadio(ptt.snapshot, 'tf_anprc152').altChannel, 0, 'the ptt view leaves altChannel 0 alone');
    }
}
