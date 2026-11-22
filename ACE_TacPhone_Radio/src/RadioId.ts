/**
 * Radio identity of `PLAN_RADIO.md` §2.3.
 *
 * The stable protocol id of an SR radio is its class string (which never
 * contains a space); the id of an LR radio is `"<netId> <qualifier>"`,
 * captured at enumeration time because the LR object can become `objNull`
 * later and its `netId` cannot be read then. Browser-free.
 */

/** A decoded SR radio id: the class string is the id. */
export interface SrRadioId {
    kind: 'sr';
    /** The SR class string, e.g. `"tf_anprc152"`. */
    id: string;
}

/** A decoded LR radio id. */
export interface LrRadioId {
    kind: 'lr';
    /** `netId` of the LR object at enumeration time. */
    netId: string;
    /** The `[radioObject, qualifier]` qualifier. */
    qualifier: string;
}

export type RadioIdInfo = SrRadioId | LrRadioId;

/** True when the id is an LR id: it contains a space. */
export function isLrId(id: string): boolean {
    return typeof id === 'string' && id.includes(' ');
}

/**
 * Splits a protocol id into its parts. Returns null for empty,
 * whitespace-only or padded ids (which can never be stable ids).
 */
export function decodeRadioId(id: string): RadioIdInfo | null {
    if (typeof id !== 'string' || id === '' || id.trim() === '') {
        return null;
    }

    // A padded id would not survive the encode/decode round-trip.
    if (id !== id.trim()) {
        return null;
    }

    if (!id.includes(' ')) {
        return { kind: 'sr', id };
    }

    const separator = id.indexOf(' ');
    const netId = id.slice(0, separator);
    const qualifier = id.slice(separator + 1);

    if (netId === '' || qualifier === '') {
        return null;
    }

    return { kind: 'lr', netId, qualifier };
}

/**
 * Rebuilds the protocol id; the exact inverse of {@link decodeRadioId}, so
 * `encodeRadioId(decodeRadioId(id)) === id` for every id that decodes.
 */
export function encodeRadioId(info: RadioIdInfo): string {
    if (info.kind === 'sr') {
        return info.id;
    }

    return `${info.netId} ${info.qualifier}`;
}

/**
 * Web-side stand-in for the SQF "LR object became `objNull`" check. The page
 * never holds TFAR object handles: a dropped LR radio simply disappears from
 * the next snapshot, so this reduces to id validation. It reports true when
 * the value is not a well-formed protocol id — which is what an
 * unresolvable, dropped radio looks like to the web.
 */
export function isLrObjectGone(idOrHandle: unknown): boolean {
    return typeof idOrHandle !== 'string' || decodeRadioId(idOrHandle) === null;
}
