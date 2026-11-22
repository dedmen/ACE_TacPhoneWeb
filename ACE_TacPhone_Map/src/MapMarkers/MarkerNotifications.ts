// Map marker notifications.
//
// The game pushes `Marker.Upsert` for every new or moved marker. Two paths raise
// the notification, and exactly one of them runs per update:
//
// - A mounted MarkerLayerManager owns the marker features and knows that an
//   update created a marker (the initial `GetAllMarkers` snapshot seeds the
//   known names), so it calls notifyMarkerUpsert() itself. It also knows the local
//   player ID from SQF, so it filters out markers created by the same player.
// - When no marker layer is mounted (Map panel closed), the module-scope backup
//   handler below raises the notification. It only checks for an active layer
//   and notifies; it never creates marker features or loads icons.
//
// Tapping a notification routes to the Map service and calls MapApi.flyTo(), so
// the marker is focused in an already open, or newly opened, Map panel.

import { mapCommandRegistry } from '../CommandRegistry';
import type { TacPhoneNotification } from '@ace-tacphone/api';
import type { MapApi } from '../api';
import type { MarkerUpdate } from './MarkerLayer';
import { t } from '../i18n';

/** Marker names the app already knows about; a repeat upsert is only a move. */
const knownMarkerNames = new Set<string>();

/** Number of mounted MarkerLayerManager instances. */
let activeMarkerLayers = 0;

/**
 * Returns true if the marker is created by the local player (when playerId is provided).
 * Only the mounted MarkerLayerManager knows the local player ID via SQF API call.
 * The module-scope backup handler calls this with no playerId, so it treats all markers
 * as non-player markers and notifies them (intentional limitation; see TODO.md).
 */
function isLocalPlayerMarker(name: string, localPlayerId: string | undefined): boolean {
    if (!localPlayerId) return false;
    const match = /^_USER_DEFINED #([^/]+)(?:\/|$)/.exec(name);
    return match?.[1] === localPlayerId;
}

/**
 * Registers a mounted marker layer, which suppresses the backup handler.
 *
 * @returns An idempotent release function for destroy().
 */
export function registerMarkerLayer(): () => void {
    activeMarkerLayers++;

    let released = false;
    return () => {
        if (released) {
            return;
        }

        released = true;
        activeMarkerLayers = Math.max(0, activeMarkerLayers - 1);
    };
}

/** True while a mounted marker layer handles marker updates itself. */
export function hasActiveMarkerLayer(): boolean {
    return activeMarkerLayers > 0;
}

/**
 * Seeds the known marker names, e.g. from the initial `GetAllMarkers` snapshot,
 * so markers that already exist never raise a notification.
 */
export function markKnownMarkerNames(names: Iterable<string>): void {
    for (const name of names) {
        if (typeof name === 'string' && name !== '') {
            knownMarkerNames.add(name);
        }
    }
}

/** Notification body: the marker text, else what kind of marker it is. */
function markerLabel(type: unknown, text: unknown, shape: unknown): string {
    // Polyline marker text is data-only (it carries the measurement tag) and
    // must never leak into a user-facing notification.
    if (shape === 'POLYLINE') {
        return t('STR_ACE_Tacphone_Map_Marker_Polyline');
    }

    if (typeof text === 'string' && text !== '') {
        return text;
    }

    if (typeof type === 'string' && type !== '') {
        return type;
    }

    return t('STR_3DEN_Marker_textSingular');
}

/**
 * Forgets a deleted marker name, so a marker recreated under the same name
 * raises its notification again. Without this the set would grow unbounded
 * over long sessions with marker churn.
 */
export function forgetMarkerName(name: string): void {
    if (typeof name === 'string' && name !== '') {
        knownMarkerNames.delete(name);
    }
}

/**
 * Shows a notification for a newly created marker. Repeated upserts of a marker
 * that is already known (position updates) are ignored.
 */
export function notifyMarkerUpsert(marker: MarkerUpdate, localPlayerId?: string): void {
    if (!marker) {
        return;
    }

    // [name, type, color, dir, pos, text, shape, alpha, size, channel, polyline, brush]
    const [name, type, , , position, text, shape] = marker;

    if (typeof name !== 'string' || name === '') {
        return;
    }

    if (knownMarkerNames.has(name)) {
        return;
    }

    // The name is recorded even for own markers, so their updates stay quiet.
    knownMarkerNames.add(name);

    if (isLocalPlayerMarker(name, localPlayerId)) {
        return;
    }

    if (!position || !Number.isFinite(position[0]) || !Number.isFinite(position[1])) {
        return;
    }

    const [x, y] = position;
    const label = markerLabel(type, text, shape);

    window.TacPhone.notifications.show({
        title: t('STR_ACE_Tacphone_Map_Marker_NewTitle'),
        body: label,
        app: "ACE_TacPhone_Map",
        data: { position: [x, y] },
        action: async (notification: TacPhoneNotification) => {
            const data = notification.data as { position?: [number, number] } | undefined;
            const position = data?.position;
            if (!position) return;

            try {
                // "ask" lets the host chooser pick between several open Map panels;
                // openIfMissing covers a notification tapped with the Map closed.
                const target = await window.TacPhone.interApp.resolveAsync(
                    {
                        service: "map",
                        panelId: "ACE_TacPhone_Map",
                        openIfMissing: true,
                        policy: "ask",
                    },
                    t('STR_ACE_Tacphone_Map_Marker_FocusReason'),
                );

                const api = target?.api as Partial<MapApi> | undefined;
                if (typeof api?.flyTo !== "function") return;

                api.flyTo({ x: position[0], y: position[1] });
            } catch (error) {
                console.error("TacPhone failed to focus the map marker:", error);
            }
        },
    });
}

// Backup path: runs when no marker layer is mounted, so a marker still notifies
// with the Map panel closed. Registered at import time for that reason; it must
// stay free of marker features, icon loading and marker type requests.
// 
// Limitation: this handler has no access to MarkerLayerManager's player ID, so it
// calls notifyMarkerUpsert() without a localPlayerId argument. The isLocalPlayerMarker
// check returns false for unknown playerId, meaning local markers are still notified.
// This will be addressed once the Map panel is opened and the player ID can be loaded.
mapCommandRegistry.register("Marker.Upsert", payload => {
    if (hasActiveMarkerLayer()) return;

    notifyMarkerUpsert((payload as { marker: MarkerUpdate }).marker);
});

// Runs with or without a mounted marker layer: the known-name set is shared,
// so a deleted name is pruned either way.
mapCommandRegistry.register("Marker.Delete", payload => {
    forgetMarkerName((payload as { marker: string }).marker);
});
