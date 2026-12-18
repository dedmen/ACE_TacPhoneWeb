// Pure helpers for the Logistics queue: sorting, filtering, validation,
// excerpts and UTC epoch-string -> viewer-local time formatting.
//
// The game stores every time as UTC epoch seconds in a string (SQF floats
// cannot hold them exactly); the web converts them to the viewer's local
// time here. Browser-free by contract: the unit tier loads this module
// through `ACE_TacPhone_Main/test/lib/ts-module.mjs`, so nothing may touch
// `window`/`document` at import time (type-only imports are erased).

import type {
    LogisticsLocation,
    LogisticsRequestInfo,
    LogisticsState,
} from './types';

/** Queue filters; `done` is the terminal filter (`done` + `cancelled`). */
export type LogisticsFilter = 'all' | 'open' | 'done';

/** Localized label key of each state (plan §9). */
export const STATE_LABEL_KEYS: Readonly<Record<LogisticsState, string>> = {
    queued: 'STR_ACE_Tacphone_Logistics_State_Queued',
    packing: 'STR_ACE_Tacphone_Logistics_State_Packing',
    waiting_delivery: 'STR_ACE_Tacphone_Logistics_State_WaitingDelivery',
    delivering: 'STR_ACE_Tacphone_Logistics_State_Delivering',
    done: 'STR_ACE_Tacphone_Logistics_State_Done',
    cancelled: 'STR_ACE_Tacphone_Logistics_State_Cancelled',
};

/** A request is open until it reaches a terminal state. */
export function isOpenRequest(request: LogisticsRequestInfo): boolean {
    return request.state !== 'done' && request.state !== 'cancelled';
}

// H-4: the dialog correlates its own create with the server's echo through a
// per-send client token instead of a description match.
let tokenCounter = 0;

/**
 * One unique client token per dialog send. The server echoes it in the
 * create's `Logistics.Request.Upsert` (top-level `clientToken`), so the dialog
 * can tell its own request from an older queued one with the same description.
 * Do not use `crypto.randomUUID()`: the in-game page is not guaranteed to be a
 * secure context.
 */
export function makeClientToken(): string {
    tokenCounter += 1;

    return `${Date.now().toString(36)}-${tokenCounter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * True when the given player (by stable player UID, as sent in
 * `requesterUid`; `''` while the identity is unknown) is the requester.
 */
export function isOwnRequest(request: LogisticsRequestInfo, playerUid: string): boolean {
    return playerUid !== '' && request.requesterUid === playerUid;
}

/**
 * The numeric part of an `L-<n>` id, or `undefined` when the id is malformed
 * (the server always issues `L-<n>` ids with a monotonically increasing
 * counter, so the number is the creation order).
 */
function requestOrder(id: string): number | undefined {
    const match = /^L-(\d+)$/.exec(id);

    return match ? Number(match[1]) : undefined;
}

/**
 * Newest first: the numeric `L-<n>` id descending. A malformed id ranks
 * below every well-formed id (fixed rank -1), with the `created` epoch as
 * the tie-break among malformed (or equal) ids: the comparator is total and
 * transitive, and a wrong client clock can only misdisplay a time, never
 * reorder the queue (L-3, M-1).
 */
export function sortNewestFirst(requests: readonly LogisticsRequestInfo[]): LogisticsRequestInfo[] {
    return [...requests].sort((a, b) => {
        const ai = requestOrder(a.id) ?? -1;
        const bi = requestOrder(b.id) ?? -1;
        if (ai !== bi) return bi - ai;

        return (epochSeconds(b.created) ?? 0) - (epochSeconds(a.created) ?? 0);
    });
}

/** Applies one queue filter; `done` means the terminal states. */
export function filterRequests(
    requests: readonly LogisticsRequestInfo[],
    filter: LogisticsFilter,
): LogisticsRequestInfo[] {
    switch (filter) {
        case 'open':
            return requests.filter(isOpenRequest);
        case 'done':
            return requests.filter((request) => !isOpenRequest(request));
        default:
            return [...requests];
    }
}

/** Truncates to `maxLength` and appends an ellipsis when it was cut. */
export function excerpt(description: string, maxLength: number): string {
    if (description.length <= maxLength) return description;

    return `${description.slice(0, maxLength)}…`;
}

/**
 * Placeholder shown for a stored time that cannot be parsed, so a malformed
 * `created`/`at` renders visibly instead of an empty span.
 */
export const TIME_PLACEHOLDER = '—';

// Formatters are allocated once: `formatTimeOfDay` runs for every queue row on
// every push, and constructing a DateTimeFormat is comparatively expensive.
// `hourCycle: 'h23'` pins the 24-hour clock on every ICU build (some render
// local midnight as "24:00" with only `hour12: false`).
const TIME_OF_DAY_FORMAT = new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    hourCycle: 'h23',
});

const DATE_TIME_FORMAT = new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    hourCycle: 'h23',
});

/** Viewer-local time of day (HH:MM) of a UTC epoch-seconds string. */
export function formatTimeOfDay(utcEpochSeconds: string): string {
    const date = parseEpoch(utcEpochSeconds);
    if (!date) return TIME_PLACEHOLDER;

    return TIME_OF_DAY_FORMAT.format(date);
}

/** Viewer-local full date + time of a UTC epoch-seconds string. */
export function formatDateTime(utcEpochSeconds: string): string {
    const date = parseEpoch(utcEpochSeconds);
    if (!date) return TIME_PLACEHOLDER;

    // Explicit date components rather than `dateStyle`: some ICU builds reject
    // mixing a date style with explicit hour/minute options.
    return DATE_TIME_FORMAT.format(date);
}

/** Marker name for marker locations, otherwise the grid position "x y". */
export function locationLabel(location: LogisticsLocation): string {
    if (location.kind === 'marker') return location.marker;

    return `${location.position[0]} ${location.position[1]}`;
}

/**
 * Validates the new-request dialog input and returns the localization key of
 * the first problem (L-15: a field-level message the dialog renders under the
 * matching field, not the §9 field label), or `null` when the request can be
 * sent.
 */
export function validateCreateRequest(
    description: string,
    location: LogisticsLocation | null,
): string | null {
    const trimmed = description.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_DESCRIPTION_LENGTH) return DESCRIPTION_REQUIRED_KEY;
    if (location === null) return LOCATION_REQUIRED_KEY;
    // The pick result always carries `marker`; the guard only keeps a
    // malformed value from throwing.
    const marker = typeof location.marker === 'string' ? location.marker : '';
    if (location.kind === 'marker' && marker.trim() === '') return LOCATION_REQUIRED_KEY;

    return null;
}

// -- internals ---------------------------------------------------------------

/**
 * Max accepted description length; the server enforces the same cap in
 * `fnc_serverCreateRequest.sqf`.
 */
export const MAX_DESCRIPTION_LENGTH = 500;

// L-15: field-level validation message keys (the dialog renders
// `t(validationError)` under the first invalid field while Send stays
// disabled, so the user always sees why).
export const DESCRIPTION_REQUIRED_KEY = 'STR_ACE_Tacphone_Logistics_DescriptionRequired';
export const LOCATION_REQUIRED_KEY = 'STR_ACE_Tacphone_Logistics_LocationRequired';

/** Epoch seconds of the value, or undefined when it is not a number string. */
function epochSeconds(value: string): number | undefined {
    // Number('') is 0, which would render an empty `created` as 1970-01-01.
    if (value.trim() === '') return undefined;

    const seconds = Number(value);

    return Number.isFinite(seconds) ? seconds : undefined;
}

/** The viewer-local `Date` of a UTC epoch-seconds string, or undefined. */
function parseEpoch(utcEpochSeconds: string): Date | undefined {
    const seconds = epochSeconds(utcEpochSeconds);
    if (seconds === undefined) return undefined;

    const date = new Date(seconds * 1000);

    return Number.isNaN(date.getTime()) ? undefined : date;
}
