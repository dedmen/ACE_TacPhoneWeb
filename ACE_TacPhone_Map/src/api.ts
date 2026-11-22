/**
 * Map service API for inter-app communication.
 *
 * This is the app's public type surface and the entry point of
 * `tacphone-build bundle-api-types`, which emits a self-contained
 * `dist/ace_tacphone_map.d.ts` from it. Keep it free of host imports.
 *
 * Other apps can use this to move the map view or focus a marker. The
 * implementation is built on OpenLayers but the public interface is
 * framework-free: callbacks and methods close over the component instance.
 */

export interface MapViewState {
    /** Map center in map/world coordinates (same units as marker dialog). */
    x: number;
    /** Map center in map/world coordinates. */
    y: number;
    /** View resolution in map units per pixel. */
    resolution: number;
}

/** World-space box: [minX, minY, maxX, maxY]. */
export type MapBoundingBox = [number, number, number, number];

export interface MapFlyToOptions {
    /** Target center X coordinate (map/world units). Ignored when `bbox` is set. */
    x?: number;
    /** Target center Y coordinate (map/world units). Ignored when `bbox` is set. */
    y?: number;
    /**
     * Optional world-space box to fit. The view centers on the box and picks a
     * resolution that shows the whole box with a small screen margin.
     */
    bbox?: MapBoundingBox;
    /** Optional target resolution; when omitted, the current/fit resolution is used. */
    resolution?: number;
    /** If true (default), animate the transition. Set to false for instant. */
    animate?: boolean;
    /**
     * Temporarily draw a glowing box (with `bbox`) or circle (center only)
     * around the flown-to area. `highlightSizePx` shrinks a bbox highlight to a
     * screen-space box around the center (used for marker icons).
     */
    highlight?: boolean;
    /** Screen-space size of the highlight box around the final center. */
    highlightSizePx?: number;
}

/** Options for {@link GpsApi.startRouteTo}. */
export interface GpsStartRouteOptions {
    /**
     * Replace the current GPS waypoints (default) or append the target to the
     * existing list.
     */
    replace?: boolean;
    /** Start following the route immediately. Default true. */
    start?: boolean;
}

/**
 * Why the active route was replaced.
 *
 * `offRoute` is the automatic recovery after the player left the route,
 * `vehicleChange` is a replan for a new travel mode/performance, and `manual`
 * covers a user recalculation or a new planning result.
 */
export type GpsReplanReason = 'offRoute' | 'vehicleChange' | 'manual';

/** Kind of the next maneuver ahead, for {@link GpsJunctionTakenEvent}. */
export type GpsManeuverKind =
    | 'left'
    | 'right'
    | 'straight'
    | 'enter-road'
    | 'leave-road';

/** Next maneuver ahead after a junction was taken. */
export interface GpsNextManeuver {
    kind: GpsManeuverKind;
    /** Distance to the maneuver in metres. */
    distance: number;
    /** Estimated time to the maneuver in seconds; null without a usable ETA. */
    eta: number | null;
    /** World position of the junction or surface transition, when known. */
    position?: [number, number];
}

/** Fields every GPS routing event carries. */
interface GpsRoutingEventBase {
    /**
     * Revision of the active route. It changes whenever the route is replaced,
     * so a consumer can ignore events from a route that is no longer active.
     */
    revision: number;
    /** When the event happened, Unix milliseconds. */
    at: number;
}

/** A route waypoint was reached. */
export interface GpsWaypointReachedEvent extends GpsRoutingEventBase {
    kind: 'waypointReached';
    /** Zero-based index of the reached waypoint. */
    waypointIndex: number;
    /** Waypoints still ahead, including the destination. */
    remainingWaypoints: number;
    /** Full route distance in metres. */
    distance: number;
    /** Full route ETA in seconds; null when unknown. */
    eta: number | null;
    /** Distance left to the destination in metres. */
    remainingDistance: number;
    /** Estimated time left to the destination in seconds; null when unknown. */
    remainingEta: number | null;
}

/** The final waypoint was reached and navigation ended. */
export interface GpsRouteCompletedEvent extends GpsRoutingEventBase {
    kind: 'routeCompleted';
    /** Full route distance in metres. */
    distance: number;
    /** Full route ETA in seconds; null when unknown. */
    eta: number | null;
}

/** The active route was replaced by a new one. */
export interface GpsRouteReplannedEvent extends GpsRoutingEventBase {
    kind: 'routeReplanned';
    /** Why the route was replaced. */
    reason: GpsReplanReason;
    /** Revision of the route that was replaced. */
    previousRevision: number;
    /** Summary of the replaced route. */
    previous: { distance: number; eta: number | null };
    /** Full distance of the new route in metres. */
    distance: number;
    /** Full ETA of the new route in seconds; null when unknown. */
    eta: number | null;
}

/** A real road junction was passed. */
export interface GpsJunctionTakenEvent extends GpsRoutingEventBase {
    kind: 'junctionTaken';
    /** World position of the junction that was just passed. */
    junction: [number, number];
    /** Leg the player just left (zero-based). */
    legIndex: number;
    /** Turn taken at that junction. */
    turn: 'left' | 'right';
    /** Next maneuver ahead; null when none is known or the route ends. */
    next: GpsNextManeuver | null;
}

/** Progress events published by the GPS service. */
export type GpsRoutingEvent =
    | GpsWaypointReachedEvent
    | GpsRouteCompletedEvent
    | GpsRouteReplannedEvent
    | GpsJunctionTakenEvent;

/** Receives {@link GpsRoutingEvent}s from a GPS panel. */
export type GpsRoutingEventListener = (event: GpsRoutingEvent) => void;

/** Options for {@link MapApi.focusMarker}. */
export interface MapFocusMarkerOptions {
    /** Optional world-space box; defaults to a box around the marker. */
    bbox?: MapBoundingBox;
    /** Show the temporary glowing highlight. */
    highlight?: boolean;
    /**
     * Position to show when the marker no longer exists. Used by shared chat
     * objects: the Map opens the stored position and tells the user that the
     * marker itself is gone.
     */
    fallbackPosition?: [number, number];
}

/** Options for {@link MapApi.pickPosition}. */
export interface MapPickPositionOptions {
    /** Center the view here before entering pick mode. */
    initial?: [number, number];
    /** When true, clicking an existing marker resolves with that marker
     * instead of requiring a raw position tap. Default: false. */
    allowMarkers?: boolean;
}

/**
 * The outcome of a resolved {@link MapApi.pickPosition} call: either an
 * existing marker the user picked, or the tapped position in world
 * coordinates.
 */
export type MapPickPositionResult =
    | { kind: 'marker'; marker: string; name: string; position: [number, number] }
    | { kind: 'position'; position: [number, number] };

export interface MapApi {
    /** Move the map view to the given center, bounding box and/or resolution. */
    flyTo(options: MapFlyToOptions): void;
    /** Get the current view state, or undefined if the map is not ready. */
    getView(): MapViewState | undefined;
    /** True when the map instance exists and terrain view is ready. */
    isReady(): boolean;
    /**
     * True when a marker with this internal name is currently on the map.
     *
     * Marker names come from the game (`_USER_DEFINED…` for player markers) and
     * are the `data.name` of a shared `map.marker` chat object.
     */
    hasMarker(name: string): boolean;
    /**
     * Move the view to a marker position and zoom so the marker is readable.
     *
     * Resolves `false` when the marker does not exist (for example it was
     * deleted) or the marker layer is not ready yet. It waits for the initial
     * marker snapshot before deciding, so a call shortly after opening the Map
     * panel does not report a false negative.
     */
    focusMarker(name: string, options?: MapFocusMarkerOptions): Promise<boolean>;
    /**
     * Enter pick mode and resolve with a marker (when `allowMarkers` and the
     * user clicks one) or the tapped [x, y] (world coordinates), or null when
     * the user cancels (Esc), the pick times out, or the map unmounts. Only
     * one pick is active at a time; concurrent callers share the pending
     * promise.
     */
    pickPosition(options?: MapPickPositionOptions): Promise<MapPickPositionResult | null>;
}

/**
 * GPS-panel-only API. Registered only by `ACE_TacPhone_Map_GPS`, never by Map.
 *
 * A GPS is also a Map: it inherits every {@link MapApi} method and adds the
 * route commands. A Map panel does not inherit the GPS commands.
 */
export interface GpsApi extends MapApi {
    /** Shows a shared `map.gps_route` preview and lets the player start it. */
    openSharedRoute(route: unknown): Promise<boolean>;
    /**
     * Plans a GPS route to a world position and, by default, starts following
     * it. This is the entry point for "Show me how to get there" actions in
     * other apps (for example a Messenger position message).
     *
     * Resolves false when the point is outside the terrain or planning fails.
     * The caller does not need to know the player's travel mode: the GPS plans
     * for the currently detected mode.
     */
    startRouteTo(position: [number, number], options?: GpsStartRouteOptions): Promise<boolean>;
    /**
     * Subscribes to route progress events (waypoint reached, route completed,
     * route replanned and junction taken). Each event carries the route
     * revision so consumers can ignore events from a replaced route.
     *
     * The subscription lives on this GPS panel: the API is only registered
     * while the panel is mounted, and no events are produced without it.
     * Returns an idempotent unsubscribe function.
     */
    subscribeRouteEvents(listener: GpsRoutingEventListener): () => void;
    /** Revision of the active route, or 0 while no route is active. */
    getRouteRevision(): number;
}

export const MAP_SERVICE = "map";
export const MAP_SERVICE_VERSION = 1;
export const GPS_SERVICE = "gps";
export const GPS_SERVICE_VERSION = 1;
