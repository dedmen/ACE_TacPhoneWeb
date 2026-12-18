/**
 * Pure `map.gps_route` chat-object contract.
 *
 * The Messenger bridge (`MessagingBridge.ts`) wraps this with the preview and
 * the send flow. The payload shape and the decoder live in `SharedRoute.ts`
 * (the producer); this module re-exports the kind and version under the
 * chat-object names, delegates validation to `decodeSharedRoute`, and carries
 * the travel-mode label the previews share. Stays free of browser imports
 * (`t()` is only called at call time), so the unit tier can assert the real
 * producer instead of mirroring it as a literal.
 */

import {
    decodeSharedRoute,
    SHARED_ROUTE_KIND,
    SHARED_ROUTE_VERSION,
    type SharedRouteData,
} from './SharedRoute';
import { GPS_SERVICE } from '../api';
import { t } from '../i18n';
import type { TravelMode } from '../routing/RouteTypes';

/** Chat object kind of a shared GPS route (the one `map.gps_route` constant). */
export const GPS_ROUTE_OBJECT_KIND = SHARED_ROUTE_KIND;

/** Version of the `map.gps_route` payload. */
export const GPS_ROUTE_OBJECT_VERSION = SHARED_ROUTE_VERSION;

/** Payload of a `map.gps_route` chat object (the shared-route data). */
export type GpsRouteObjectData = SharedRouteData;

/** Accepts a payload the Map app produced; null when it cannot be decoded. */
export function readGpsRouteObjectData(value: unknown): SharedRouteData | null {
    const result = decodeSharedRoute(value);
    return result.ok ? result.data : null;
}

/** Localized label of one travel mode; the single mapping both previews use. */
export function travelModeLabel(mode: TravelMode): string {
    switch (mode) {
        case 'foot':
            return t('STR_ACE_Tacphone_Map_Gps_Mode_Foot');
        case 'ground':
            return t('STR_ACE_Tacphone_Map_Gps_Mode_Ground');
        case 'boat':
            return t('str_a3_cfgvehicles_abandonedboats_base_f0');
        case 'air':
            return t('str_dn_aircraft');
    }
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
