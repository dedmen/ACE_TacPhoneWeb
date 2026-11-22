/**
 * TacControl marker file schema: parse, map and serialize.
 *
 * TacControl exports one JSON object keyed by marker id; every value carries
 * the marker's properties with the exact field names and types below (the
 * reference layout is `H:\TacControlDev\MarkerExportInsurgencyTakistan.txt` and
 * TacControl's `ModuleMarker.cs`). The format is deliberately byte-compatible:
 * a file exported here opens in TacControl and vice versa.
 *
 * This module is pure (no DOM, no game requests) so the mapping is unit
 * testable in the game-free tier. Import routes through the normal
 * `MarkerModule.createMarker` / `MarkerApi.createMarker` path; nothing in here
 * touches `window`.
 */

import type { MarkerCreationData } from './MarkerApi';

/** Default download name; TacControl's own default is `MarkerExport.txt`. */
export const TACPHONE_MARKERS_FILENAME = 'tacphone-markers.json';

/** One marker entry as stored in a TacControl marker file. */
export interface TacControlMarker {
    /** Marker id; doubles as the marker name on import. */
    id: string;
    /** CfgMarkers class name; `''` lets the game pick its default. */
    type: string;
    /** CfgMarkerColors class name. */
    color: string;
    /** Marker direction in degrees. */
    dir: number;
    /** First two entries of the file's [x, y, z] position; z is dropped. */
    pos: [number, number];
    /** Marker text (icon label). */
    text: string;
    /** `ICON`, `POLYLINE`, `RECTANGLE` or `ELLIPSE`. */
    shape: string;
    /** Opacity 0..1. */
    alpha: number;
    /** CfgMarkerBrushes class name; TacControl's default is `Solid`. */
    brush: string;
    /** TacControl writes the size as a `"width,height"` string. */
    size: string;
    /** TacControl channel id; `-1` means its default (maps to 0 here). */
    channel: number;
    /** Polyline vertices as [x, y] pairs; empty for point markers. */
    polyline: Array<[number, number]>;
}

/** Why one file entry was skipped during a parse. */
export type TacControlSkipReason =
    | 'invalid-entry'
    | 'invalid-id'
    | 'invalid-position';

export interface TacControlParseResult {
    /** False only for file-level errors (invalid JSON / not an object). */
    ok: boolean;
    /** File-level failure, or null when the file is a marker object. */
    error: 'invalid-json' | 'not-an-object' | null;
    /** Valid marker entries, in file order. */
    markers: TacControlMarker[];
    /** Entries that were present but unusable, in file order. */
    skipped: Array<{ id: string; reason: TacControlSkipReason }>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback: string): string {
    return typeof value === 'string' ? value : fallback;
}

function asFiniteNumber(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Parses a TacControl `"width,height"` size string into a finite pair. */
export function parseTacControlSize(size: unknown): [number, number] {
    if (typeof size === 'number' && size > 0) {
        return [size, size];
    }

    if (typeof size !== 'string') {
        return [1, 1];
    }

    const parts = size.split(',').map((part) => part.trim());
    const values = parts.map((part) => Number(part));
    const valid = (value: number): boolean => Number.isFinite(value) && value > 0;

    if (parts.length === 1 && valid(values[0])) {
        return [values[0], values[0]];
    }

    if (parts.length === 2 && valid(values[0]) && valid(values[1])) {
        return [values[0], values[1]];
    }

    return [1, 1];
}

function isFinitePair(value: unknown): value is [number, number] {
    return (
        Array.isArray(value)
        && value.length === 2
        && typeof value[0] === 'number'
        && Number.isFinite(value[0])
        && typeof value[1] === 'number'
        && Number.isFinite(value[1])
    );
}

/** Validates one file entry; returns null plus a skip reason when invalid. */
function parseMarkerEntry(idKey: string, raw: unknown): { marker: TacControlMarker | null; reason: TacControlSkipReason | null } {
    if (!isPlainObject(raw)) {
        return { marker: null, reason: 'invalid-entry' };
    }

    const id = asString(raw['id'], '');
    if (id === '') {
        // The key is the fallback id TacControl uses in the same case.
        if (idKey === '') {
            return { marker: null, reason: 'invalid-id' };
        }
    }

    if (!Array.isArray(raw['pos']) || raw['pos'].length < 2) {
        return { marker: null, reason: 'invalid-position' };
    }
    const posX = raw['pos'][0];
    const posY = raw['pos'][1];
    if (typeof posX !== 'number' || !Number.isFinite(posX)
        || typeof posY !== 'number' || !Number.isFinite(posY)) {
        return { marker: null, reason: 'invalid-position' };
    }

    const rawPolyline = Array.isArray(raw['polyline']) ? raw['polyline'] : [];
    const polyline: Array<[number, number]> = [];
    for (const point of rawPolyline) {
        if (!isFinitePair(point)) {
            return { marker: null, reason: 'invalid-entry' };
        }

        polyline.push([point[0], point[1]]);
    }

    const sizeString = asString(raw['size'], '');

    return {
        marker: {
            id: id !== '' ? id : idKey,
            type: asString(raw['type'], ''),
            color: asString(raw['color'], 'Default'),
            dir: asFiniteNumber(raw['dir'], 0),
            pos: [posX, posY],
            text: asString(raw['text'], ''),
            shape: asString(raw['shape'], 'ICON'),
            alpha: Math.min(1, Math.max(0, asFiniteNumber(raw['alpha'], 1))),
            brush: asString(raw['brush'], 'Solid'),
            size: sizeString !== '' ? sizeString : '1,1',
            channel: Number.isInteger(asFiniteNumber(raw['channel'], -1))
                ? asFiniteNumber(raw['channel'], -1)
                : -1,
            polyline,
        },
        reason: null,
    };
}

/**
 * Parses a TacControl marker file. Per-entry problems are reported in
 * `skipped`; only a file that is not JSON or not an object fails as a whole.
 */
export function parseTacControlMarkers(text: string): TacControlParseResult {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return { ok: false, error: 'invalid-json', markers: [], skipped: [] };
    }

    if (!isPlainObject(parsed)) {
        return { ok: false, error: 'not-an-object', markers: [], skipped: [] };
    }

    const markers: TacControlMarker[] = [];
    const skipped: Array<{ id: string; reason: TacControlSkipReason }> = [];

    for (const [idKey, raw] of Object.entries(parsed)) {
        const { marker, reason } = parseMarkerEntry(idKey, raw);
        if (marker === null) {
            skipped.push({ id: idKey, reason: reason ?? 'invalid-entry' });
            continue;
        }

        markers.push(marker);
    }

    return { ok: true, error: null, markers, skipped };
}

/**
 * Maps a parsed TacControl marker to the data the existing CreateMarker
 * protocol path takes (`MarkerModule.createMarker` normalizes dir/channel and
 * clamps the text itself).
 *
 * Notes:
 * - `id` becomes the marker name, so importing the same file twice updates
 *   the same markers instead of duplicating them.
 * - A negative or missing channel (TacControl's `-1`) maps to 0 (Global);
 *   the game side collapses whatever channel to the session's defaults.
 * - TacControl's `Empty` type (its placeholder for custom/shape markers) is
 *   omitted like an empty type so the game applies its default icon; any
 *   other unknown type would not apply in setMarkerType anyway.
 * - Non-icon shapes the engine's setMarkerShape accepts — `RECTANGLE` and
 *   `ELLIPSE` — are passed through as `shape`; a bare `ICON` is omitted so
 *   the game applies its default.
 */
export function toMarkerCreationData(marker: TacControlMarker): MarkerCreationData {
    const size = parseTacControlSize(marker.size);
    const isPolyline = marker.polyline.length >= 2;
    const shape = marker.shape.toUpperCase();

    // TacControl writes `Empty` (and, for shape markers, the shape name) as
    // the type of custom markers; neither is a CfgMarkers class, so an
    // `Empty` type is omitted like an empty one and the game applies its
    // default icon. Any other unknown type would simply not apply in
    // setMarkerType, leaving the default icon anyway.
    const type = marker.type.toLowerCase() === 'empty' ? '' : marker.type;

    const data: MarkerCreationData = {
        name: marker.id,
        label: marker.text,
        color: marker.color !== '' ? marker.color : 'Default',
        position: [marker.pos[0], marker.pos[1]],
        dir: marker.dir,
        alpha: marker.alpha,
        size,
        channel: Number.isInteger(marker.channel) && marker.channel >= 0 ? marker.channel : 0,
    };

    if (type !== '') {
        data.type = type;
    }

    if (marker.brush !== '') {
        data.brush = marker.brush;
    }

    if (isPolyline) {
        data.shape = 'POLYLINE';
        const flat: number[] = [];
        for (const [x, y] of marker.polyline) {
            flat.push(x, y);
        }
        data.polyline = flat;
    } else if (shape === 'RECTANGLE' || shape === 'ELLIPSE') {
        data.shape = shape;
    }

    return data;
}

/** What the web side hands to {@link serializeTacControlMarkers}. */
export interface TacControlExportInput {
    id: string;
    type: string;
    color: string;
    dir: number;
    position: [number, number];
    text: string;
    shape: 'ICON' | 'RECTANGLE' | 'ELLIPSE' | 'POLYLINE';
    alpha: number;
    brush: string;
    size: number | [number, number];
    channel: number;
    /** Polyline vertices; empty for point markers. */
    polyline: Array<[number, number]>;
}

function sizeToString(size: number | [number, number]): string {
    if (typeof size === 'number') {
        return `${size}`;
    }

    return `${size[0]},${size[1]}`;
}

/**
 * Serializes markers to the TacControl file format: one JSON object keyed by
 * marker id, fields in the order TacControl writes them.
 */
export function serializeTacControlMarkers(markers: readonly TacControlExportInput[]): string {
    const document: Record<string, Record<string, unknown>> = {};

    for (const marker of markers) {
        document[marker.id] = {
            id: marker.id,
            type: marker.type,
            color: marker.color,
            dir: marker.dir,
            pos: [marker.position[0], marker.position[1], 0],
            text: marker.text,
            shape: marker.shape,
            alpha: marker.alpha,
            brush: marker.brush,
            size: sizeToString(marker.size),
            channel: marker.channel,
            polyline: marker.polyline,
        };
    }

    return JSON.stringify(document);
}
