/**
 * Bridge from the Map app to the TacPhone Messenger app.
 *
 * The Messenger app is optional: its source is never imported here. Everything
 * is reached through the host registry, and the shapes below are local
 * structural copies of the parts of `MessagingApp/src/api.ts` this app uses.
 * Keep them in sync with that contract; do not import it across app folders.
 *
 * Flows that live here:
 * - `shareMarkerToMessenger()` turns an icon marker into a `map.marker` chat
 *   object and hands it to `MessengerApi.shareObject()`.
 * - `registerMarkerObjectRenderer()` registers a renderer for `map.marker`
 *   while a Messenger panel is mounted, so clicking such a card focuses the
 *   marker through `MapApi.focusMarker()`.
 * - `shareGpsRouteToMessenger()` + `registerGpsRouteObjectRenderer()` own the
 *   `map.gps_route` and `map.position` cards; their renderers are registered
 *   with the GPS panel only, so the route actions are unavailable without it.
 */

import { GPS_SERVICE, MAP_SERVICE, type GpsApi, type MapFocusMarkerOptions } from './api';
import { t } from './i18n';
import { formatSharedSummary } from './MapGps/GpsFormat';
import {
    GPS_ROUTE_OBJECT_KIND,
    GPS_ROUTE_OBJECT_VERSION,
    buildGpsRouteAction,
    readGpsRouteObjectData,
    type GpsRouteObjectData,
} from './MapGps/GpsRouteChatObject';
import {
    POSITION_OBJECT_KIND,
    formatPosition,
    readPositionObjectData,
} from './MapGps/PositionChatObject';

/** App name in `ace_tacphone_apps`; key of `window.TacPhone.apps.knownApps`. */
export const MESSENGER_APP_NAME = 'Messaging';

/** Panel id of the Messenger panel, persisted in saved layouts. */
export const MESSENGER_PANEL_ID = 'Messaging';

/** Service name registered by the Messenger panel. */
export const MESSENGER_SERVICE = 'messenger';

/** App name of this app, used for notification icons. */
export const MAP_APP_NAME = 'ACE_TacPhone_Map';

/** Panel id of this app, used as the routing target of a marker action. */
export const MAP_PANEL_ID = 'ACE_TacPhone_Map';

/** Chat object kind of a shared map marker. */
export const MARKER_OBJECT_KIND = 'map.marker';

/** Version of the `map.marker` payload produced here. */
export const MARKER_OBJECT_VERSION = 1;

// ---------------------------------------------------------------------------
// Local structural copy of the Messenger contract
// ---------------------------------------------------------------------------

/** Persisted display snapshot of a chat object. */
export interface ChatObjectPreview {
    title: string;
    subtitle?: string;
    /** Game texture path or data URL. */
    icon?: string;
    color?: string;
    /**
     * Optional label of the card's activation action, rendered instead of the
     * generic open icon. The `map.position` renderer supplies it while a GPS
     * panel is mounted.
     */
    actionLabel?: string;
}

/** Generic click action of a chat object, routed through the host. */
export interface ChatObjectAction {
    service: string;
    panelId?: string;
    method: string;
    args?: unknown[];
    policy?: 'auto' | 'focused' | 'largest' | 'first' | 'ask';
}

/** Serializable object carried by a message. */
export interface ChatObject {
    kind: string;
    version: number;
    data: unknown;
    preview?: ChatObjectPreview;
    action?: ChatObjectAction;
}

/** Renderer of one chat object kind, registered with Messenger. */
export interface MessengerObjectRenderer {
    kind: string;
    describe(
        data: unknown,
        storedPreview: ChatObjectPreview | undefined,
    ): ChatObjectPreview | Promise<ChatObjectPreview> | undefined;
    activate?(data: unknown): void | Promise<void>;
}

/** Result of `MessengerApi.shareObject()`. */
export interface ShareResult {
    /** False when the user cancelled or nothing was sent. */
    ok: boolean;
    cancelled?: boolean;
    roomId?: string;
    error?: string;
}

/** The parts of the Messenger API used by the Map app. */
export interface MessengerApi {
    shareObject(object: ChatObject): Promise<ShareResult>;
    registerObjectRenderer(renderer: MessengerObjectRenderer): () => void;
}

// ---------------------------------------------------------------------------
// map.marker payload
// ---------------------------------------------------------------------------

/** Marker data the Map layer hands to {@link shareMarkerToMessenger}. */
export interface MarkerChatPayload {
    name: string;
    type: string;
    color: string;
    text: string;
    label: string;
    position: [number, number];
    typeIcon: string;
    resolvedColor: string;
}

/** Marker data as stored in a `map.marker` chat object. */
interface MarkerObjectData {
    name: string;
    type: string;
    color: string;
    text: string;
    label: string;
    position: [number, number];
}

/** Survives a game reconnect: the card renders without the Map being mounted. */
function buildMarkerPreview(data: MarkerChatPayload): ChatObjectPreview {
    return {
        title: data.text || data.label || t('STR_3DEN_Marker_textSingular'),
        subtitle: t('STR_ACE_Tacphone_Map_Marker_ObjectSubtitle'),
        icon: data.typeIcon || undefined,
        color: data.resolvedColor || undefined,
    };
}

/** Builds the chat object of one marker. Coordinates stay in `data` only. */
export function buildMarkerChatObject(marker: MarkerChatPayload): ChatObject {
    const data: MarkerObjectData = {
        name: marker.name,
        type: marker.type,
        color: marker.color,
        text: marker.text,
        label: marker.label,
        position: [marker.position[0], marker.position[1]],
    };

    return {
        kind: MARKER_OBJECT_KIND,
        version: MARKER_OBJECT_VERSION,
        data,
        preview: buildMarkerPreview(marker),
        action: {
            service: MAP_SERVICE,
            panelId: MAP_PANEL_ID,
            method: 'focusMarker',
            args: [
                marker.name,
                {
                    highlight: true,
                    fallbackPosition: data.position,
                },
            ],
            // Several Map panels: let the host target chooser pick the instance.
            policy: 'ask',
        },
    };
}

/** Validates the `data` of an incoming `map.marker` object. */
function readMarkerObjectData(value: unknown): MarkerObjectData | null {
    if (!value || typeof value !== 'object') {
        return null;
    }

    const candidate = value as Partial<MarkerObjectData>;
    const position = candidate.position;

    if (typeof candidate.name !== 'string' || candidate.name === '') {
        return null;
    }

    if (
        !Array.isArray(position) ||
        position.length < 2 ||
        !Number.isFinite(position[0]) ||
        !Number.isFinite(position[1])
    ) {
        return null;
    }

    return {
        name: candidate.name,
        type: typeof candidate.type === 'string' ? candidate.type : '',
        color: typeof candidate.color === 'string' ? candidate.color : '',
        text: typeof candidate.text === 'string' ? candidate.text : '',
        label: typeof candidate.label === 'string' ? candidate.label : '',
        position: [position[0], position[1]],
    };
}

// ---------------------------------------------------------------------------
// Messenger access
// ---------------------------------------------------------------------------

/** True when the Messenger app is installed (loaded into this page). */
export function isMessengerInstalled(): boolean {
    try {
        return window.TacPhone.apps.knownApps.has(MESSENGER_APP_NAME);
    } catch {
        return false;
    }
}

/**
 * Synchronous lookup of an already mounted Messenger panel. A background tab is
 * not mounted, so this is only used for renderer registration.
 */
export function getMessengerApi(): MessengerApi | undefined {
    try {
        // `list()` does not warn when no Messenger panel is mounted; Map panels
        // commonly exist while Messenger is closed or in the background.
        const info = window.TacPhone.interApp.list(MESSENGER_SERVICE)[0];
        return info?.api as MessengerApi | undefined;
    } catch (error) {
        console.warn('Could not resolve the messenger service', error);
        return undefined;
    }
}

/**
 * Routes to a mounted Messenger panel (opening it when needed) and returns its
 * API. Resolves undefined when the app is missing or never registers.
 */
async function resolveMessengerForShare(): Promise<MessengerApi | undefined> {
    const info = await window.TacPhone.interApp.resolveAsync({
        service: MESSENGER_SERVICE,
        panelId: MESSENGER_PANEL_ID,
        openIfMissing: true,
    });

    return info?.api as MessengerApi | undefined;
}

/**
 * Shares one icon marker through Messenger. Messenger opens its target
 * selector and this resolves when the user sends or cancels.
 *
 * Throws when Messenger is unavailable, so the caller can notify the user.
 */
export async function shareMarkerToMessenger(marker: MarkerChatPayload): Promise<ShareResult> {
    const api = await resolveMessengerForShare();

    if (!api || typeof api.shareObject !== 'function') {
        throw new Error('Messenger is not available.');
    }

    return api.shareObject(buildMarkerChatObject(marker));
}

// ---------------------------------------------------------------------------
// map.marker renderer
// ---------------------------------------------------------------------------

const markerObjectRenderer: MessengerObjectRenderer = {
    kind: MARKER_OBJECT_KIND,
    describe(data, storedPreview): ChatObjectPreview | undefined {
        const marker = readMarkerObjectData(data);
        if (!marker) {
            // Fall back to the preview stored in the message.
            return storedPreview;
        }

        return {
            title: marker.text || marker.label || t('STR_3DEN_Marker_textSingular'),
            subtitle: t('STR_ACE_Tacphone_Map_Marker_ObjectSubtitle'),
            // The icon and color are not stored in `data`; the persisted preview
            // keeps them and is the best source once the sending Map is gone.
            icon: storedPreview?.icon,
            color: storedPreview?.color,
        };
    },
    /**
     * The Map app owns how a `map.marker` object is opened. Messenger only
     * invokes this callback; it never contains map-specific routing.
     */
    async activate(data): Promise<void> {
        const marker = readMarkerObjectData(data);
        if (!marker) {
            throw new Error('This marker object has no usable data.');
        }

        const info = await window.TacPhone.interApp.resolveAsync({
            service: MAP_SERVICE,
            panelId: MAP_PANEL_ID,
            openIfMissing: true,
        });

        const api = info?.api as {
            focusMarker?: (name: string, options?: MapFocusMarkerOptions) => Promise<boolean>;
        } | undefined;

        if (!api || typeof api.focusMarker !== 'function') {
            throw new Error('The Map app is not available.');
        }

        const focused = await api.focusMarker(marker.name, {
            highlight: true,
            fallbackPosition: marker.position,
        });

        if (focused === false) {
            throw new Error('This marker was deleted.');
        }
    },
};

/** Mounted Messenger API the renderer is currently registered with. */
let registeredApi: MessengerApi | undefined;
let unregisterRenderer: (() => void) | undefined;

/** Registers the renderer with a mounted Messenger panel, if there is one. */
function attachRenderer(): void {
    const api = getMessengerApi();

    // The guard must not depend on the unregister function: when
    // registerObjectRenderer returns falsy, keying on it would re-register the
    // renderer on every registry change.
    if (registeredApi === api) {
        return;
    }

    detachRenderer();

    if (!api || typeof api.registerObjectRenderer !== 'function') {
        return;
    }

    registeredApi = api;
    unregisterRenderer = api.registerObjectRenderer(markerObjectRenderer);
}

/** Removes the renderer from the Messenger panel it was registered with. */
function detachRenderer(): void {
    const unregister = unregisterRenderer;
    unregisterRenderer = undefined;
    registeredApi = undefined;

    if (!unregister) {
        return;
    }

    try {
        unregister();
    } catch (error) {
        console.warn('Could not unregister the map marker object renderer', error);
    }
}

/** Reference count so several Map panels share one registration. */
let rendererUsers = 0;
let stopWatching: (() => void) | undefined;

/**
 * Registers the `map.marker` renderer while at least one Map panel is mounted.
 *
 * A Messenger panel may mount later (or be closed and reopened), so the
 * registration follows `interApp.onDidChange` instead of running once. Returns
 * the release function; call it on unmount.
 */
export function registerMarkerObjectRenderer(): () => void {
    rendererUsers += 1;

    if (rendererUsers === 1) {
        try {
            stopWatching = window.TacPhone.interApp.onDidChange(() => {
                attachRenderer();
            });
        } catch (error) {
            console.warn('Could not watch the inter-app registry', error);
        }

        attachRenderer();
    }

    let active = true;

    return () => {
        if (!active) {
            return;
        }

        active = false;
        rendererUsers -= 1;

        if (rendererUsers > 0) {
            return;
        }

        rendererUsers = 0;
        stopWatching?.();
        stopWatching = undefined;
        detachRenderer();
    };
}

// ---------------------------------------------------------------------------
// map.gps_route
// ---------------------------------------------------------------------------
// The kind/version/data/action contract lives in
// MapGps/GpsRouteChatObject.ts (browser-free, unit-tested against the real
// producer); this file adds the preview and the Messenger send flow.

function modeLabel(mode: string): string {
    if (mode === 'foot') return t('STR_ACE_Tacphone_Map_Gps_Mode_Foot');
    if (mode === 'boat') return t('str_a3_cfgvehicles_abandonedboats_base_f0');
    if (mode === 'air') return t('str_dn_aircraft');
    return t('STR_ACE_Tacphone_Map_Gps_Mode_Ground');
}

function buildGpsRoutePreview(data: GpsRouteObjectData): ChatObjectPreview {
    const waypointCount = Math.floor(data.waypoints.length / 2);
    const waypoints = waypointCount === 1
        ? t('STR_ACE_Tacphone_Map_Gps_Shared_Waypoints_One', waypointCount)
        : t('STR_ACE_Tacphone_Map_Gps_Shared_Waypoints_Other', waypointCount);
    const mode = modeLabel(data.legs[0]?.mode ?? 'ground');
    return {
        title: data.label || t('STR_ACE_Tacphone_Map_Gps_Shared_Title'),
        subtitle: formatSharedSummary(mode, data.distance, waypoints),
        // Card data, persisted with the object: this is the sender's accent, so
        // a recipient on another display variant keeps the sender's colour.
        color: window.TacPhone.theme.palette().accent,
    };
}

export function buildGpsRouteChatObject(data: unknown, author: string): ChatObject {
    const route = readGpsRouteObjectData(data);
    const payload: GpsRouteObjectData = route ?? {
        v: 1,
        origin: [0, 0],
        waypoints: [],
        legs: [],
        distance: 0,
        eta: null,
        author,
        createdAt: 0,
    };
    const preview = route ? buildGpsRoutePreview(route) : {
        title: t('STR_ACE_Tacphone_Map_Gps_Shared_Unavailable'),
    };

    return {
        kind: GPS_ROUTE_OBJECT_KIND,
        version: GPS_ROUTE_OBJECT_VERSION,
        data: payload,
        preview,
        action: buildGpsRouteAction(payload),
    };
}

export async function shareGpsRouteToMessenger(data: unknown, author: string): Promise<ShareResult> {
    // A route that does not validate here would be stored as an empty card, so
    // the share fails instead of sending a broken object.
    if (!readGpsRouteObjectData(data)) {
        throw new Error('This route cannot be shared.');
    }

    const api = await resolveMessengerForShare();
    if (!api || typeof api.shareObject !== 'function') {
        throw new Error('Messenger is not available.');
    }

    return api.shareObject(buildGpsRouteChatObject(data, author));
}

const gpsRouteObjectRenderer: MessengerObjectRenderer = {
    kind: GPS_ROUTE_OBJECT_KIND,
    describe(data, storedPreview): ChatObjectPreview | undefined {
        const route = readGpsRouteObjectData(data);
        return route ? buildGpsRoutePreview(route) : storedPreview;
    },
    async activate(data): Promise<void> {
        const route = readGpsRouteObjectData(data);
        if (!route) throw new Error('This GPS route object has no usable data.');

        const info = await window.TacPhone.interApp.resolveAsync({
            service: GPS_SERVICE,
            panelId: 'ACE_TacPhone_Map_GPS',
            openIfMissing: true,
        });

        const api = info?.api as GpsApi | undefined;
        if (!api || typeof api.openSharedRoute !== 'function') {
            throw new Error('The GPS panel is not available.');
        }

        if ((await api.openSharedRoute(route)) === false) {
            throw new Error('The GPS panel could not open this route.');
        }
    },
};

// ---------------------------------------------------------------------------
// map.position
// ---------------------------------------------------------------------------
// The kind/version/data contract lives in MapGps/PositionChatObject.ts
// (browser-free, unit-tested). The composer of the Messenger app produces the
// object; the renderer below is registered with the GPS panel only, so the
// "show me how to get there" action is never granted while no GPS panel is
// mounted — the object carries no serialized action, and without this
// renderer Messenger renders a plain, non-interactive position card.

const positionObjectRenderer: MessengerObjectRenderer = {
    kind: POSITION_OBJECT_KIND,
    describe(data, storedPreview): ChatObjectPreview | undefined {
        const position = readPositionObjectData(data);
        if (!position) return storedPreview;

        // The renderer exists only while a GPS panel is mounted, so the card
        // may offer the route action. The icon and the sender accent come from
        // the stored preview, exactly like the marker renderer.
        return {
            ...storedPreview,
            title: formatPosition(position.position),
            subtitle: t('STR_ACE_Tacphone_Map_Position_ObjectSubtitle'),
            actionLabel: t('STR_ACE_Tacphone_Map_Position_RouteAction'),
        };
    },
    /**
     * Plans a route to the position and starts following it (the GPS panel's
     * default Replace/Start behaviour). This is the shared-route
     * confirmation/activation path with the preview step replaced by the
     * panel's own default: no separate confirmation UI.
     */
    async activate(data): Promise<void> {
        const position = readPositionObjectData(data);
        if (!position) throw new Error('This position object has no usable data.');

        const info = await window.TacPhone.interApp.resolveAsync({
            service: GPS_SERVICE,
            panelId: 'ACE_TacPhone_Map_GPS',
            openIfMissing: true,
        });

        const api = info?.api as GpsApi | undefined;
        if (!api || typeof api.startRouteTo !== 'function') {
            throw new Error('The GPS panel is not available.');
        }

        if ((await api.startRouteTo(position.position)) === false) {
            throw new Error('The GPS panel could not start a route to this position.');
        }
    },
};

let gpsRegisteredApi: MessengerApi | undefined;
let gpsUnregisterGpsRouteRenderer: (() => void) | undefined;
let gpsUnregisterPositionRenderer: (() => void) | undefined;

/**
 * Registers the GPS-panel renderers (`map.gps_route` and `map.position`) with
 * a mounted Messenger panel. Both are owned by the GPS panel: the route
 * preview/activation and the position route action are unavailable without it.
 */
function attachGpsRenderer(): void {
    const api = getMessengerApi();
    // Same guard rule as the marker renderer: a falsy unregister function must
    // not turn every registry change into a re-registration.
    if (gpsRegisteredApi === api) return;

    detachGpsRenderer();
    if (!api || typeof api.registerObjectRenderer !== 'function') return;

    gpsRegisteredApi = api;
    gpsUnregisterGpsRouteRenderer = api.registerObjectRenderer(gpsRouteObjectRenderer);
    gpsUnregisterPositionRenderer = api.registerObjectRenderer(positionObjectRenderer);
}

function detachGpsRenderer(): void {
    const unregisterRoute = gpsUnregisterGpsRouteRenderer;
    const unregisterPosition = gpsUnregisterPositionRenderer;
    gpsUnregisterGpsRouteRenderer = undefined;
    gpsUnregisterPositionRenderer = undefined;
    gpsRegisteredApi = undefined;

    for (const unregister of [unregisterRoute, unregisterPosition]) {
        if (!unregister) continue;

        try {
            unregister();
        } catch (error) {
            console.warn('Could not unregister the GPS object renderer', error);
        }
    }
}

let gpsRendererUsers = 0;
let gpsStopWatching: (() => void) | undefined;

/**
 * Registers the `map.gps_route` and `map.position` renderers while at least
 * one GPS panel is mounted. See {@link attachGpsRenderer}.
 */
export function registerGpsRouteObjectRenderer(): () => void {
    gpsRendererUsers += 1;

    if (gpsRendererUsers === 1) {
        try {
            gpsStopWatching = window.TacPhone.interApp.onDidChange(() => {
                attachGpsRenderer();
            });
        } catch (error) {
            console.warn('Could not watch the inter-app registry', error);
        }

        attachGpsRenderer();
    }

    let active = true;
    return () => {
        if (!active) return;
        active = false;
        gpsRendererUsers -= 1;
        if (gpsRendererUsers > 0) return;

        gpsRendererUsers = 0;
        gpsStopWatching?.();
        gpsStopWatching = undefined;
        detachGpsRenderer();
    };
}
