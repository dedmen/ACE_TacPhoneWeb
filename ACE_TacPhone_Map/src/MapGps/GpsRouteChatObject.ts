/**
 * Pure `map.gps_route` chat-object contract.
 *
 * The Messenger bridge (`MessagingBridge.ts`) wraps this with the preview and
 * the send flow, but the kind/version/data/action shape lives here, free of
 * browser imports, so the unit tier can assert the real producer instead of
 * mirroring it as a literal.
 */

import { GPS_SERVICE } from '../api';

/** Chat object kind of a shared GPS route. */
export const GPS_ROUTE_OBJECT_KIND = 'map.gps_route';

/** Version of the `map.gps_route` payload. */
export const GPS_ROUTE_OBJECT_VERSION = 1;

interface GpsRouteObjectLeg {
    mode: string;
    kind: string;
    points: number[];
    eta: number;
}

export interface GpsRouteObjectData {
    v: number;
    origin: [number, number];
    waypoints: number[];
    legs: GpsRouteObjectLeg[];
    distance: number;
    eta: number | null;
    author: string;
    createdAt: number;
    label?: string;
    vehicle?: unknown;
}

/** Accepts a payload the Map app produced; null when it cannot be decoded. */
export function readGpsRouteObjectData(value: unknown): GpsRouteObjectData | null {
    if (!value || typeof value !== 'object') return null;
    const data = value as Partial<GpsRouteObjectData>;
    if (data.v !== 1) return null;
    if (!Array.isArray(data.origin) || data.origin.length < 2) return null;
    if (!Number.isFinite(data.origin[0]) || !Number.isFinite(data.origin[1])) return null;
    if (!Array.isArray(data.waypoints) || data.waypoints.length < 2) return null;
    if (!data.waypoints.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
    if (!Array.isArray(data.legs) || data.legs.length === 0) return null;
    for (const leg of data.legs) {
        if (!leg || typeof leg !== 'object') return null;
        if (!Array.isArray(leg.points) || leg.points.length < 4) return null;
        if (!leg.points.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
    }
    if (typeof data.distance !== 'number' || !Number.isFinite(data.distance)) return null;
    if (typeof data.author !== 'string') return null;
    if (typeof data.createdAt !== 'number' || !Number.isFinite(data.createdAt)) return null;
    return data as GpsRouteObjectData;
}

/**
 * The action Messenger routes on; the GPS panel implements
 * `openSharedRoute`. `args` carries the validated payload.
 */
export function buildGpsRouteAction(payload: GpsRouteObjectData): {
    service: string;
    panelId: string;
    method: string;
    args: [GpsRouteObjectData];
    policy: 'ask';
} {
    return {
        service: GPS_SERVICE,
        panelId: 'ACE_TacPhone_Map_GPS',
        method: 'openSharedRoute',
        args: [payload],
        policy: 'ask',
    };
}
