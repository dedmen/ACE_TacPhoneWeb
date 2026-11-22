/**
 * The `map.position` chat object and the composer's position pick flow.
 *
 * The Map app owns the kind; the shapes below are a local structural copy of
 * `ACE_TacPhone_Map/src/MapGps/PositionChatObject.ts`. Keep them in sync; do
 * not import Map source from this app.
 *
 * The object carries no serialized `action` on purpose: its one action
 * ("show me how to get there") is only granted while a GPS panel is mounted,
 * which is exactly when the Map app registers its `map.position` renderer with
 * an `activate()`.
 */

import type { ChatObject, ChatObjectPreview } from './api';
import { t } from './i18n';

/** Chat object kind of a shared map position. */
export const POSITION_OBJECT_KIND = 'map.position';

/** Version of the `map.position` payload. */
export const POSITION_OBJECT_VERSION = 1;

/** App name of the Map app in `window.TacPhone.apps.knownApps`. */
export const MAP_APP_NAME = 'ACE_TacPhone_Map';

/** Panel id of a plain Map panel, opened on demand for the pick. */
const MAP_PANEL_ID = 'ACE_TacPhone_Map';

/** Payload stored in a `map.position` chat object. */
export interface PositionObjectData {
    position: [number, number];
}

/**
 * Crosshair icon of position cards and the composer chip. A data URL because
 * the object must render without the Map app mounted; it is masked to the
 * card accent, so the stroke colour is irrelevant.
 */
export const POSITION_ICON =
    'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%2016%2016%22%3E%3Cg%20fill=%22none%22%20stroke=%22%23000%22%20stroke-width=%221.6%22%20stroke-linecap=%22round%22%3E%3Ccircle%20cx=%228%22%20cy=%228%22%20r=%223.4%22/%3E%3Cpath%20d=%22M8%201.5v3M8%2011.5v3M1.5%208h3M11.5%208h3%22/%3E%3C/g%3E%3C/svg%3E';

/** True when the Map app is installed (loaded into this page). */
export function isMapAppAvailable(): boolean {
    try {
        return window.TacPhone.apps.knownApps.has(MAP_APP_NAME);
    } catch {
        return false;
    }
}

/** Compact card text of a world position, for example `1234 5678`. */
export function formatPosition(position: [number, number]): string {
    return `${Math.round(position[0])} ${Math.round(position[1])}`;
}

/**
 * Builds the `map.position` chat object the composer attaches to a message.
 *
 * The preview persists with the object so the card renders after a reconnect
 * without the Map app; it carries no `actionLabel`, because the route action
 * is only offered while a GPS panel is mounted (see the module header).
 */
export function buildPositionChatObject(position: [number, number]): ChatObject {
    const data: PositionObjectData = {
        position: [position[0], position[1]],
    };

    const preview: ChatObjectPreview = {
        title: formatPosition(data.position),
        subtitle: t('STR_ACE_Tacphone_Map_Position_ObjectSubtitle'),
        icon: POSITION_ICON,
        // The sender's accent at pick time; the recipient keeps it, like the
        // shared GPS route cards.
        color: window.TacPhone.theme.palette().accent,
    };

    return {
        kind: POSITION_OBJECT_KIND,
        version: POSITION_OBJECT_VERSION,
        data,
        preview,
    };
}

interface MapPickApi {
    pickPosition(options?: { allowMarkers?: boolean }):
        Promise<{ position: [number, number] } | null>;
}

/**
 * Enters pick mode on a mounted Map or GPS panel and resolves with the picked
 * world position, or `null` when the user cancels.
 *
 * A mounted panel is reused (a GPS panel is also a map, and picking works on
 * its read-only view); only when no panel exists at all is one opened. Throws
 * when the Map app cannot provide `pickPosition`.
 */
export async function pickMapPosition(): Promise<[number, number] | null> {
    const existing = window.TacPhone.interApp.list('map');

    const info = await window.TacPhone.interApp.resolveAsync(
        existing.length > 0
            ? { service: 'map' }
            : { service: 'map', panelId: MAP_PANEL_ID, openIfMissing: true },
    );

    const api = info?.api as MapPickApi | undefined;
    if (!api || typeof api.pickPosition !== 'function') {
        throw new Error('The Map app did not provide pickPosition().');
    }

    // Markers are allowed: a tapped marker resolves its own position, which is
    // all the message stores.
    const result = await api.pickPosition({ allowMarkers: true });

    return result ? [result.position[0], result.position[1]] : null;
}
