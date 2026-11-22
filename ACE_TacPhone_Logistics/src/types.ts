/**
 * Wire types of the Logistics app.
 *
 * The server stores the request records (plan section 4.1) and pushes the flat
 * payloads below. Every time is UTC epoch seconds as a string (SQF floats
 * cannot hold large epoch values exactly); the web renders them in the
 * viewer's local time.
 */

export type LogisticsState = 'queued' | 'packing' | 'waiting_delivery' | 'delivering' | 'done' | 'cancelled';
export type LogisticsRole = 'player' | 'worker';

export interface LogisticsLocation {
    kind: 'marker' | 'position';
    /** Internal marker name; "" for position kind. */
    marker: string;
    /** [x, y] world coordinates, snapshotted at creation. */
    position: [number, number];
}

export interface LogisticsStateEntry {
    state: LogisticsState;
    byUid: string;
    byName: string;
    /** UTC epoch seconds as a string. */
    at: string;
}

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

export const APP_NAME = 'ACE_TacPhone_Logistics';
export const REQUEST_COMMANDS = { GetState: 'GetLogisticsState', CreateRequest: 'CreateRequest', SetRequestState: 'SetRequestState', CancelRequest: 'CancelRequest', SetRole: 'SetRole' } as const;
export const PUSH_COMMANDS = { State: 'Logistics.State', RequestUpsert: 'Logistics.Request.Upsert', RequestRemove: 'Logistics.Request.Remove', RoleChanged: 'Logistics.Role.Changed', Error: 'Error' } as const;
