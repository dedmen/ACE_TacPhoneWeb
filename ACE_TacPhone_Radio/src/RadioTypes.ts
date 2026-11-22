/**
 * Wire protocol of the Radio app: the interest, the request and push command
 * names (`c` fields) and the request payload shapes of `PLAN_RADIO.md` §4.
 *
 * Browser-free. Re-exports the public `api.ts` types so the UI imports the
 * whole protocol from one place.
 */

export type {
    RadioApi,
    RadioCommand,
    RadioDevice,
    RadioError,
    RadioSnapshot,
    RadioTransmitMessage,
    RadioWriteReply,
} from './api';

/** The single data interest of the radio; transmit requires holding it. */
export const RADIO_INTEREST = 'ACE_TacPhone_Radio.radios';

/** Request command names (`c` of `window.TacPhone.networking.Request`). */
export const RADIO_REQUESTS = {
    GetState: 'GetState',
    SetChannel: 'SetChannel',
    SetFrequency: 'SetFrequency',
    SetVolume: 'SetVolume',
    SetStereo: 'SetStereo',
    SetSpeakers: 'SetSpeakers',
    Transmit: 'Transmit',
    StopTransmit: 'StopTransmit',
} as const;

export type RadioRequestCommand = (typeof RADIO_REQUESTS)[keyof typeof RADIO_REQUESTS];

/** Push command names the game sends to the clients holding the interest. */
export const RADIO_PUSHES = {
    State: 'Radio.State',
    Transmit: 'Radio.Transmit',
    ExternalTransmit: 'Radio.ExternalTransmit',
} as const;

export type RadioPushCommand = (typeof RADIO_PUSHES)[keyof typeof RADIO_PUSHES];

/** `GetState` — the snapshot after acquiring the interest. */
export interface GetStateRequest {
    /** Requested state push floor in ms; the game clamps 100..2000. */
    pushMs?: number;
    /** Per-client options; the game stores them for this client. */
    allowRemoteTransmit?: boolean;
    notifyRemoteTransmit?: boolean;
}

/** `SetChannel` — select the main or alt channel. */
export interface SetChannelRequest {
    radioId: string;
    main: boolean;
    /** 1..8. */
    channel: number;
}

/** `SetFrequency` — write one channel frequency, then re-read from TFAR. */
export interface SetFrequencyRequest {
    radioId: string;
    /** 1..8. */
    channel: number;
    /**
     * Plain decimal string, at most one decimal, the way TFAR stores
     * channel frequencies (a Number in that slot breaks the game dialog).
     * The web is the type authority: it always sends this shape, and the
     * game side stays type-strict.
     */
    frequency: string;
}

/** `SetVolume` — radio volume 0..10. */
export interface SetVolumeRequest {
    radioId: string;
    /** 0..10. */
    volume: number;
}

/** `SetStereo` — stereo of the main or alt channel. */
export interface SetStereoRequest {
    radioId: string;
    main: boolean;
    /** 0 centre, 1 left, 2 right. */
    mode: 0 | 1 | 2;
}

/** `SetSpeakers` — toggle the external speakers when the state differs. */
export interface SetSpeakersRequest {
    radioId: string;
    enabled: boolean;
}

/**
 * `Transmit` — start (and keep alive) a transmission.
 * `active: true` is both start and keepalive; `active: false` ends it.
 */
export interface TransmitRequest {
    radioId: string;
    /** 1..8. */
    channel: number;
    /** Transmit on the alt channel. */
    additional: boolean;
    active: boolean;
    /** PTT token; an empty token forces the end. */
    token: string;
}

/** `StopTransmit` — force-end the current transmission. */
export interface StopTransmitRequest {
    /** Empty token forces. */
    token?: string;
}
