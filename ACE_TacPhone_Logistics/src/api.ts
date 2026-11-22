/**
 * Public service API of the Logistics app.
 *
 * This module is the app's inter-app contract: it is the entry point for
 * `tacphone-build bundle-api-types`, which emits `dist/ace_tacphone_logistics.d.ts`
 * (declared as the package `types`). Keep it free of imports so the generated
 * declaration stays self-contained; the payload types below mirror
 * `src/types.ts`, which the app code itself uses, so keep the two in sync.
 *
 * Other apps reach the implementation through the host registry:
 *
 * ```ts
 * const logistics = await window.TacPhone.interApp.resolveAsync({
 *     service: LOGISTICS_SERVICE,
 *     panelId: LOGISTICS_PANEL_ID,
 *     openIfMissing: true,
 * });
 * const api = logistics?.api as LogisticsApi | undefined;
 * console.log(api?.getRequests());
 * ```
 */

/** Panel id, persisted in saved layouts. Must stay stable after release. */
export const LOGISTICS_PANEL_ID = 'ACE_TacPhone_Logistics';

/** Service name registered by the Logistics panel. */
export const LOGISTICS_SERVICE = 'logistics';

/** Major version of {@link LogisticsApi}. */
export const LOGISTICS_SERVICE_VERSION = 1;

/** Progress state of a logistics request; `cancelled` is terminal. */
export type LogisticsState = 'queued' | 'packing' | 'waiting_delivery' | 'delivering' | 'done' | 'cancelled';

/** Role of a player: the default `player`, or a `worker` who may change states. */
export type LogisticsRole = 'player' | 'worker';

/** Where a request is delivered. */
export interface LogisticsLocation {
    kind: 'marker' | 'position';
    /** Internal marker name; "" for position kind. */
    marker: string;
    /** [x, y] world coordinates, snapshotted at creation. */
    position: [number, number];
}

/** One entry of the request's state history. */
export interface LogisticsStateEntry {
    state: LogisticsState;
    byUid: string;
    byName: string;
    /** UTC epoch seconds as a string. */
    at: string;
}

/** Flat push/snapshot payload of one logistics request. */
export interface LogisticsRequestInfo {
    id: string;
    description: string;
    location: LogisticsLocation;
    requesterUid: string;
    requesterName: string;
    /** UTC epoch seconds as a string. */
    created: string;
    state: LogisticsState;
    history: LogisticsStateEntry[];
    roomId: string;
}

/** What other apps receive from the Logistics panel. */
export interface LogisticsApi {
    /** Current queue snapshot, newest first; empty before the first push. */
    getRequests(): LogisticsRequestInfo[];
    /** Local role of the page's player. */
    getRole(): LogisticsRole;
    /** Open the request detail (activates the panel); false when unknown. */
    openRequest(requestId: string): Promise<boolean>;
    /** Open the request's chat room in the Messenger (joining first if needed). */
    openChat(requestId: string): Promise<boolean>;
}
