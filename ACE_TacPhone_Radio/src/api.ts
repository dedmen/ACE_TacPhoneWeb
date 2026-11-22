/**
 * Radio service API for inter-app communication.
 *
 * This is the app's public type surface and the entry point of
 * `tacphone-build bundle-api-types`, which emits a self-contained
 * `dist/ace_tacphone_radio.d.ts` from it. Keep it import-free: the emitted
 * declaration file must stand alone.
 */

/** One radio held by the local player, as reported by the game. */
export interface RadioDevice {
    /** Stable protocol id: the SR class string, or `"<netId> <qualifier>"` for LR. */
    id: string;
    kind: 'sr' | 'lr';
    /** Game-supplied config displayName (falls back to the id); never translated. */
    displayName: string;
    /** Main channel, 1..8; 0 when unknown. */
    mainChannel: number;
    /** Alt channel, 1..8; 0 when none. */
    altChannel: number;
    /**
     * Channel frequencies in 1..8 order. Config-default channels arrive as
     * strings, channels written through `SetFrequency` (or TFAR's own
     * setters) as numbers; `""` when unreadable. Parse through
     * `parseFrequency`, which accepts both.
     */
    frequencies: (string | number)[];
    /** Radio volume, 0..10. */
    volume: number;
    /** Stereo of the main channel: 0 centre, 1 left, 2 right. */
    mainStereo: 0 | 1 | 2;
    /** Stereo of the alt channel: 0 centre, 1 left, 2 right. */
    altStereo: 0 | 1 | 2;
    /** External speakers enabled. */
    speakers: boolean;
    /** 1..8 while this radio transmits, 0 otherwise. */
    txChannel: number;
    /** True while transmitting on the alt channel. */
    txAdditional: boolean;
}

/** One state push (`Radio.State`) of the radio interest. */
export interface RadioSnapshot {
    /** True when the player has at least one usable radio. */
    ready: boolean;
    radios: RadioDevice[];
    /** The radio currently transmitting, if any. */
    tx: {
        radioId: string;
        channel: number;
        additional: boolean;
        source: 'web' | 'game' | 'remote';
    } | null;
    /** Monotonically increasing snapshot revision. */
    revision: number;
}

/** One `Radio.Transmit` push: every transmit transition, never coalesced. */
export interface RadioTransmitMessage {
    a: 'ACE_TacPhone_Radio';
    c: 'Radio.Transmit';
    radioId: string;
    channel: number;
    additional: boolean;
    active: boolean;
    source: 'web' | 'game' | 'remote';
    token?: string;
}

/** Push command names the game sends to interested clients. */
export type RadioCommand =
    | 'Radio.State'
    | 'Radio.Transmit'
    | 'Radio.ExternalTransmit';

/** Reply of every `Set*` write request; carries the fresh snapshot. */
export interface RadioWriteReply {
    ok: boolean;
    radios?: RadioDevice[];
    revision?: number;
    error?: RadioError;
}

/** Constant error strings of the game side; translated on the web. */
export type RadioError =
    | 'radioGone'
    | 'unable'
    | 'inGameTransmit'
    | 'forbidden'
    | 'notHoldingInterest'
    | 'badChannel';

/** The `radio` service a mounted panel registers. */
export interface RadioApi {
    /** Latest snapshot, or undefined before the first `Radio.State` arrived. */
    getState(): RadioSnapshot | undefined;
    /** True while the local player's radio is transmitting. */
    isTransmitting(): boolean;
    /**
     * Tune a radio to a frequency (from a `radio.frequency` object).
     * The radio is the given `radioId`, else the selected one, else the
     * first SR, else the first. With `channel` (1..8) the frequency is
     * written to that channel directly; without it the panel opens a
     * channel-selection dialog (showing the channel's current frequency)
     * and resolves with the user's choice. Resolves false when no radio
     * could be tuned (no snapshot yet, radio gone) or the user cancelled.
     */
    tuneTo(target: { frequency: number; radioId?: string; channel?: number }): Promise<boolean>;
}

export const RADIO_SERVICE = 'radio';
export const RADIO_SERVICE_VERSION = 2;
export const RADIO_PANEL_ID = 'ACE_TacPhone_Radio';
