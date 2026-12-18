/**
 * The `radio.frequency` chat object of `PLAN_RADIO.md` §6.5: produced by the
 * Radio app (sharing a frequency) and rendered by the Radio app (opening it
 * tunes a radio through `RadioApi.tuneTo`).
 *
 * `readFrequencyObjectData()` is browser-free; the build path needs the host
 * page (`t()` for the subtitle, {@link previewColor} for the card colour).
 */

import { RADIO_PANEL_ID, RADIO_SERVICE } from './api';
import { formatFrequency } from './Frequency';
import { t } from './i18n';

export const FREQUENCY_OBJECT_KIND = 'radio.frequency';
export const FREQUENCY_OBJECT_VERSION = 1;

/** Payload of a `radio.frequency` chat object. */
export interface RadioFrequencyData {
    v: 1;
    /** The frequency in MHz, 1..3 decimals. */
    frequency: number;
    /** Sender hint only; the receiver may have the other band. */
    band?: 'sr' | 'lr';
    /** The 1-based channel when the author had it on one. */
    channel?: number;
    label?: string;
    /** The sharer's DirectPlay playerId (the game exposes no display name yet), shown as sent. */
    author: string;
    /** Wall-clock seconds since the epoch, like the GPS route object; the game mission time has no public web getter. */
    createdAt: number;
}

/** The chat object as handed to `MessengerApi.shareObject()`. */
export interface RadioFrequencyChatObject {
    kind: typeof FREQUENCY_OBJECT_KIND;
    version: typeof FREQUENCY_OBJECT_VERSION;
    data: RadioFrequencyData;
    preview: {
        title: string;
        subtitle?: string;
        color: string;
    };
    action: {
        service: typeof RADIO_SERVICE;
        panelId: typeof RADIO_PANEL_ID;
        method: 'tuneTo';
        args: [RadioFrequencyData];
        policy: 'ask';
    };
}

/** The theme accent of the object card (`palette().accent`); empty outside a host page (unit tests). */
export function previewColor(): string {
    return typeof window === 'undefined'
        ? ''
        : window.TacPhone?.theme?.palette?.().accent ?? '';
}

/** Builds the chat object for one shared frequency. */
export function buildFrequencyChatObject(data: RadioFrequencyData): RadioFrequencyChatObject {
    const band = data.band === 'lr' ? 'LR' : 'SR';

    return {
        kind: FREQUENCY_OBJECT_KIND,
        version: FREQUENCY_OBJECT_VERSION,
        data,
        preview: {
            title: formatFrequency(data.frequency),
            subtitle: t('STR_ACE_Tacphone_Radio_Object_Frequency_Subtitle', band, data.author),
            color: previewColor(),
        },
        action: {
            service: RADIO_SERVICE,
            panelId: RADIO_PANEL_ID,
            method: 'tuneTo',
            args: [data],
            policy: 'ask',
        },
    };
}

/**
 * Validates the `data` of an incoming `radio.frequency` object.
 * Rejects a missing/wrong version, a non-finite frequency and a missing
 * author; everything else is tolerated or dropped to undefined.
 */
export function readFrequencyObjectData(value: unknown): RadioFrequencyData | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }

    const candidate = value as Partial<RadioFrequencyData>;

    if (candidate.v !== 1) {
        return null;
    }

    if (typeof candidate.frequency !== 'number' || !Number.isFinite(candidate.frequency)) {
        return null;
    }

    if (typeof candidate.author !== 'string' || candidate.author === '') {
        return null;
    }

    // Absent optional keys stay absent, so a round-trip is structurally exact.
    const result: RadioFrequencyData = {
        v: 1,
        frequency: candidate.frequency,
        author: candidate.author,
        createdAt: typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
            ? candidate.createdAt
            : 0,
    };

    if (candidate.band === 'sr' || candidate.band === 'lr') {
        result.band = candidate.band;
    }

    if (typeof candidate.channel === 'number' && Number.isFinite(candidate.channel)) {
        result.channel = candidate.channel;
    }

    if (typeof candidate.label === 'string' && candidate.label !== '') {
        result.label = candidate.label;
    }

    return result;
}
