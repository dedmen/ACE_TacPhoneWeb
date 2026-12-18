/**
 * Cross-app links of the Logistics app.
 *
 * The Map app (location pick, "show on map") and the Messenger app (the
 * request's chat room) are reached exclusively through the host registry,
 * `window.TacPhone.interApp.resolveAsync()` (pattern of
 * `MessagingApp/src/objectActions.ts`). Their service types below are local
 * structural copies of the parts of the `map` and `messenger` APIs this app
 * uses; keep them in sync with those contracts, never import the app folders.
 *
 * Everything is defensive: a missing app, a rejected promise or a bad result
 * degrades to `null`/`false`, never to a broken panel.
 */

import type { LogisticsLocation, LogisticsRequestInfo } from './types';

/** Panel id of the Map app, persisted in saved layouts. */
const MAP_PANEL_ID = 'ACE_TacPhone_Map';

/** Service name registered by a Map panel. */
const MAP_SERVICE = 'map';

/** Panel id of the Messenger panel, persisted in saved layouts. */
const MESSENGER_PANEL_ID = 'Messaging';

/** Service name registered by the Messenger panel. */
const MESSENGER_SERVICE = 'messenger';

// ---------------------------------------------------------------------------
// Structural copies of the other apps' service types
// ---------------------------------------------------------------------------

/** World-space box: [minX, minY, maxX, maxY] (copy of Map `MapBoundingBox`). */
type MapBoundingBox = [number, number, number, number];

/** Result of Map `pickPosition()` (plan section 8, additive to MapApi v1). */
type MapPickPositionResult =
    | { kind: 'marker'; marker: string; name: string; position: [number, number] }
    | { kind: 'position'; position: [number, number] };

/** The parts of the Map API this app uses (copy of `ACE_TacPhone_Map/src/api.ts`). */
interface MapApi {
    flyTo(options: {
        x?: number;
        y?: number;
        bbox?: MapBoundingBox;
        animate?: boolean;
        highlight?: boolean;
        highlightSizePx?: number;
    }): void;
    focusMarker(
        name: string,
        options?: {
            bbox?: MapBoundingBox;
            highlight?: boolean;
            fallbackPosition?: [number, number];
        },
    ): Promise<boolean>;
    /** Added by the Map change of plan section 8; absent until it lands. */
    pickPosition?(options?: {
        initial?: [number, number];
        allowMarkers?: boolean;
    }): Promise<MapPickPositionResult | null>;
}

/** The parts of the Messenger API this app uses (copy of `MessagingApp/src/api.ts`). */
interface MessengerApi {
    getRooms(): Array<{ id: string }>;
    openRoom(roomId: string): boolean;
    joinRoom(
        roomId: string,
        inviteKey?: string,
    ): Promise<{ ok: boolean; roomId: string; error?: string }>;
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

/**
 * Routes to a mounted Map panel (opening it when needed) and returns its API.
 * Resolves `undefined` when the app is missing or never registers.
 */
async function resolveMap(): Promise<MapApi | undefined> {
    const info = await window.TacPhone.interApp.resolveAsync({
        service: MAP_SERVICE,
        panelId: MAP_PANEL_ID,
        openIfMissing: true,
    });

    return info?.api as MapApi | undefined;
}

/**
 * Routes to a mounted Messenger panel (opening it when needed) and returns
 * its API. Resolves `undefined` when the app is missing or never registers.
 */
async function resolveMessenger(): Promise<MessengerApi | undefined> {
    const info = await window.TacPhone.interApp.resolveAsync({
        service: MESSENGER_SERVICE,
        panelId: MESSENGER_PANEL_ID,
        openIfMissing: true,
    });

    return info?.api as MessengerApi | undefined;
}

// ---------------------------------------------------------------------------
// Public helpers
// ---------------------------------------------------------------------------

/**
 * Outcome of a location pick.
 *
 * - `location` — the user picked a marker or a position.
 * - `unavailable` — the Map app is missing, the pick failed, or the Map build
 *   predates `pickPosition()` (plan section 8); the caller should surface the
 *   `MapMissing` banner.
 * - `cancelled` — the user backed out (Esc / cancel button / pick timeout);
 *   the caller just leaves the field empty.
 */
export type LocationPickResult =
    | { kind: 'location'; location: LogisticsLocation }
    | { kind: 'unavailable' }
    | { kind: 'cancelled' };

/**
 * Enters the Map's pick mode and resolves with the picked location, or with
 * `unavailable` / `cancelled` (see {@link LocationPickResult}).
 */
export async function pickLocation(): Promise<LocationPickResult> {
    let api: MapApi | undefined;

    try {
        api = await resolveMap();
    } catch (error) {
        console.warn('Logistics: could not resolve the map service:', error);

        return { kind: 'unavailable' };
    }

    if (!api || typeof api.pickPosition !== 'function') {
        console.warn('Logistics: the map service has no pickPosition() yet (plan section 8); the pick is unavailable.');

        return { kind: 'unavailable' };
    }

    let result: MapPickPositionResult | null;

    try {
        result = await api.pickPosition({ allowMarkers: true });
    } catch (error) {
        console.warn('Logistics: the position pick failed:', error);

        return { kind: 'unavailable' };
    }

    if (!result) return { kind: 'cancelled' };

    if (result.kind === 'marker' && result.marker !== '') {
        // The marker name must survive the round trip; an empty name means
        // the pick was position-only, not a missing Map app.
        return { kind: 'location', location: { kind: 'marker', marker: result.marker, position: result.position } };
    }

    return { kind: 'location', location: { kind: 'position', marker: '', position: result.position } };
}

/**
 * Shows one location in the Map app (activating it when closed).
 *
 * Marker locations focus the marker, falling back to the snapshotted position
 * when the marker is gone; position locations fly to the coordinates.
 */
export async function showLocationOnMap(location: LogisticsLocation): Promise<void> {
    let api: MapApi | undefined;

    try {
        api = await resolveMap();
    } catch (error) {
        console.warn('Logistics: could not resolve the map service:', error);

        return;
    }

    if (!api) return;

    try {
        if (location.kind === 'marker' && typeof api.focusMarker === 'function') {
            // M-6: `await` (not `void`) so a rejection is caught here instead
            // of becoming an unhandled page error.
            await api.focusMarker(location.marker, {
                highlight: true,
                fallbackPosition: location.position,
            });
        } else if (typeof api.flyTo === 'function') {
            api.flyTo({
                x: location.position[0],
                y: location.position[1],
                highlight: true,
                highlightSizePx: 48,
            });
        }
    } catch (error) {
        console.warn('Logistics: could not show the location on the map:', error);
    }
}

/**
 * Opens the request's chat room in the Messenger, joining first if needed
 * (plan section 7.5).
 *
 * The room was made public by the game (empty invite key), so the empty-key
 * join only needs the same-side check. Resolves `false` when the request has
 * no room, the Messenger app is absent, or the join was denied.
 */
export async function openChat(request: LogisticsRequestInfo): Promise<boolean> {
    if (request.roomId === '') return false;

    let api: MessengerApi | undefined;

    try {
        api = await resolveMessenger();
    } catch (error) {
        console.warn('Logistics: could not resolve the messenger service:', error);

        return false;
    }

    if (!api) return false;

    try {
        // `getRooms()` holds the local player's rooms from the chat-state sync,
        // so presence in the list means the join already happened.
        const inRoom = typeof api.getRooms === 'function'
            && api.getRooms().some(room => room.id === request.roomId);

        if (!inRoom && typeof api.joinRoom === 'function') {
            // joinRoom resolves when the join sync arrives or the game denies
            // it (Error push / 5 s timeout), mirroring the plan's wait.
            const joined = await api.joinRoom(request.roomId, '');
            if (!joined.ok) return false;
        }

        return typeof api.openRoom === 'function' && api.openRoom(request.roomId);
    } catch (error) {
        console.warn('Logistics: could not open the request room:', error);

        return false;
    }
}
