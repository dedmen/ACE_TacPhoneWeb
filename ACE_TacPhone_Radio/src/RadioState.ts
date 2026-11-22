/**
 * Panel state of the Radio app: the latest snapshot, the selected radio and
 * the PTT view.
 *
 * The snapshot and tx fields are authoritative: they come from the game. The
 * PTT view is driven separately by `ptt` actions (see `PttMachine.ts`);
 * `Radio.Transmit` pushes never write it, they only keep the snapshot and
 * `snapshot.tx` consistent. Browser-free.
 */

import type { RadioDevice, RadioSnapshot, RadioTransmitMessage } from './api';

/** The PTT view state of one panel. */
export interface RadioPttState {
    status: 'idle' | 'transmitting' | 'latched' | 'releasing';
    token?: string;
    startedAt?: number;
}

/** Everything the Radio panel renders. */
export interface RadioAppState {
    snapshot: RadioSnapshot | null;
    selectedRadioId: string | null;
    ptt: RadioPttState;
}

export const initialRadioAppState: RadioAppState = {
    snapshot: null,
    selectedRadioId: null,
    ptt: { status: 'idle' },
};

export type RadioStateAction =
    | { type: 'snapshot'; snapshot: RadioSnapshot }
    | { type: 'transmit'; message: RadioTransmitMessage }
    | { type: 'select'; radioId: string | null }
    | { type: 'ptt'; ptt: RadioPttState };

/** True when `snapshot` still lists the radio `id` refers to. */
function snapshotHasRadio(snapshot: RadioSnapshot | null, id: string): boolean {
    return snapshot?.radios.some(radio => radio.id === id) ?? false;
}

/** Clears the per-radio tx markers; only one radio transmits at a time. */
function withTxMarkers(radios: readonly RadioDevice[], radioId: string, channel: number, additional: boolean): RadioDevice[] {
    return radios.map(radio => (radio.id === radioId
        ? { ...radio, txChannel: channel, txAdditional: additional }
        : radio.txChannel !== 0 || radio.txAdditional
            ? { ...radio, txChannel: 0, txAdditional: false }
            : radio));
}

export function radioReducer(state: RadioAppState, action: RadioStateAction): RadioAppState {
    switch (action.type) {
        case 'snapshot': {
            // An out-of-order push with an older revision never moves state backwards.
            if (state.snapshot !== null && action.snapshot.revision < state.snapshot.revision) {
                return state;
            }

            const snapshot = action.snapshot;
            const selectedRadioId = state.selectedRadioId !== null
                && snapshotHasRadio(snapshot, state.selectedRadioId)
                ? state.selectedRadioId
                : null;

            return { ...state, snapshot, selectedRadioId };
        }

        case 'transmit': {
            const message = action.message;

            if (state.snapshot === null) {
                return state;
            }

            const tx = message.active
                ? {
                    radioId: message.radioId,
                    channel: message.channel,
                    additional: message.additional,
                    source: message.source,
                }
                : null;

            const radios = message.active
                ? withTxMarkers(state.snapshot.radios, message.radioId, message.channel, message.additional)
                : withTxMarkers(state.snapshot.radios, '', 0, false);

            return {
                ...state,
                snapshot: { ...state.snapshot, radios, tx },
            };
        }

        case 'select': {
            // Selecting a radio the snapshot no longer lists is a stale click;
            // the selection stays where it is valid (or stays cleared).
            const selectedRadioId = action.radioId !== null
                && (state.snapshot === null || snapshotHasRadio(state.snapshot, action.radioId))
                ? action.radioId
                : null;

            return { ...state, selectedRadioId };
        }

        case 'ptt':
            return { ...state, ptt: action.ptt };
    }
}

/** The radios the list shows for the `showRadios` option. */
export function visibleRadios(snapshot: RadioSnapshot | null, showRadios: 'both' | 'sr' | 'lr'): RadioDevice[] {
    if (snapshot === null) {
        return [];
    }

    if (showRadios === 'both') {
        return [...snapshot.radios];
    }

    return snapshot.radios.filter(radio => radio.kind === showRadios);
}

/** Finds one radio by its protocol id, or undefined. */
export function findRadio(snapshot: RadioSnapshot | null, id: string): RadioDevice | undefined {
    return snapshot?.radios.find(radio => radio.id === id);
}
