/**
 * Pure `map.position` chat-object contract.
 *
 * The Messenger composer produces the object; this app owns the kind and the
 * card behaviour. The kind/version/data shape and the card text live here,
 * free of browser imports, so the unit tier can assert the real contract.
 *
 * The object carries no serialized `action`: its one action (plan and start a
 * route to the position) is only granted while a GPS panel is mounted. The
 * `map.position` renderer registered by the GPS panel (see
 * `MessagingBridge.ts`) supplies both the card preview and the `activate()`
 * that calls `GpsApi.startRouteTo`; without the renderer the card stays a
 * plain, non-interactive position display.
 */

/** Chat object kind of a shared map position. */
export const POSITION_OBJECT_KIND = 'map.position';

/** Version of the `map.position` payload. */
export const POSITION_OBJECT_VERSION = 1;

/** Payload stored in a `map.position` chat object. */
export interface PositionObjectData {
    position: [number, number];
}

/** Accepts a payload the composer produced; null when it cannot be decoded. */
export function readPositionObjectData(value: unknown): PositionObjectData | null {
    if (!value || typeof value !== 'object') return null;

    const position = (value as Partial<PositionObjectData>).position;
    if (!Array.isArray(position) || position.length < 2) return null;
    if (!Number.isFinite(position[0]) || !Number.isFinite(position[1])) return null;

    return { position: [position[0], position[1]] };
}

/** Compact card text of a world position, for example `1234 5678`. */
export function formatPosition(position: [number, number]): string {
    return `${Math.round(position[0])} ${Math.round(position[1])}`;
}
