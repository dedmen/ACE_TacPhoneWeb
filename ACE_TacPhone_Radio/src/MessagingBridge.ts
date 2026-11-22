/**
 * Bridge from the Radio app to the TacPhone Messenger app.
 *
 * The Messenger app is optional: its source is never imported here. Everything
 * is reached through the host registry, and the shapes below are local
 * structural copies of the parts of `MessagingApp/src/api.ts` this app uses.
 * Keep them in sync with that contract; do not import it across app folders.
 *
 * Two flows live here:
 * - `shareFrequencyToMessenger()` turns a frequency into a `radio.frequency`
 *   chat object and hands it to `MessengerApi.shareObject()`.
 * - `registerFrequencyObjectRenderer()` registers a renderer for
 *   `radio.frequency` while a Messenger panel is mounted, so opening such an
 *   card opens the Radio panel's channel-selection dialog through
 *   `RadioApi.tuneTo()`.
 */

import { RADIO_PANEL_ID, RADIO_SERVICE, type RadioApi } from './api';
import {
    buildFrequencyChatObject,
    readFrequencyObjectData,
    type RadioFrequencyData,
} from './RadioFrequencyObject';
import { formatFrequency } from './Frequency';

/** App name in `ace_tacphone_apps`; key of `window.TacPhone.apps.knownApps`. */
export const MESSENGER_APP_NAME = 'Messaging';

/** Panel id of the Messenger panel, persisted in saved layouts. */
export const MESSENGER_PANEL_ID = 'Messaging';

/** Service name registered by the Messenger panel. */
export const MESSENGER_SERVICE = 'messenger';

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
    /** Optional label of the card's activation action, supplied by the renderer. */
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

/** The parts of the Messenger API used by the Radio app. */
export interface MessengerApi {
    shareObject(object: ChatObject): Promise<ShareResult>;
    registerObjectRenderer(renderer: MessengerObjectRenderer): () => void;
}

// ---------------------------------------------------------------------------
// radio.frequency preview
// ---------------------------------------------------------------------------

/** Builds the preview of a valid `radio.frequency` payload. */
function buildFrequencyPreview(data: { frequency: number; band?: 'sr' | 'lr'; author: string }): ChatObjectPreview {
    const band = data.band === 'lr' ? 'LR' : 'SR';

    return {
        title: formatFrequency(data.frequency),
        subtitle: `${band} · ${data.author}`,
        color: previewColor(),
    };
}

/** Theme amber for the object card; absent outside a host page (unit tests). */
function previewColor(): string | undefined {
    return typeof window === 'undefined'
        ? undefined
        : window.TacPhone?.theme?.palette?.().accent;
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
 * Synchronous lookup of an already mounted Messenger panel. A background tab
 * is not mounted, so this is only used for renderer registration.
 */
function getMessengerApi(): MessengerApi | undefined {
    try {
        // `list()` does not warn when no Messenger panel is mounted; Radio
        // panels commonly exist while Messenger is closed or in the background.
        const info = window.TacPhone.interApp.list(MESSENGER_SERVICE)[0];
        return info?.api as MessengerApi | undefined;
    } catch (error) {
        console.warn('Could not resolve the messenger service', error);
        return undefined;
    }
}

/**
 * Routes to a mounted Messenger panel (opening it when needed) and returns
 * its API. Resolves undefined when the app is missing or never registers.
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
 * Shares one frequency through Messenger. Messenger opens its target
 * selector and this resolves when the user sends or cancels.
 *
 * Throws when Messenger is unavailable, so the caller can notify the user.
 */
export async function shareFrequencyToMessenger(data: RadioFrequencyData): Promise<ShareResult> {
    const api = await resolveMessengerForShare();

    if (!api || typeof api.shareObject !== 'function') {
        throw new Error('Messenger is not available.');
    }

    return api.shareObject(buildFrequencyChatObject(data));
}

// ---------------------------------------------------------------------------
// radio.frequency renderer
// ---------------------------------------------------------------------------

const frequencyObjectRenderer: MessengerObjectRenderer = {
    kind: 'radio.frequency',
    describe(data, storedPreview): ChatObjectPreview | undefined {
        const frequency = readFrequencyObjectData(data);
        if (!frequency) {
            // Fall back to the preview stored in the message.
            return storedPreview;
        }

        return buildFrequencyPreview(frequency);
    },
    /**
     * The Radio app owns how a `radio.frequency` object is opened. Messenger
     * only invokes this callback; it never contains radio-specific routing.
     */
    async activate(data): Promise<void> {
        const frequency = readFrequencyObjectData(data);
        if (!frequency) {
            throw new Error('This frequency object has no usable data.');
        }

        const info = await window.TacPhone.interApp.resolveAsync({
            service: RADIO_SERVICE,
            panelId: RADIO_PANEL_ID,
            openIfMissing: true,
        });

        const api = info?.api as RadioApi | undefined;
        if (!api || typeof api.tuneTo !== 'function') {
            throw new Error('The Radio app is not available.');
        }

        // Without a channel, the panel opens the channel-selection dialog:
        // the receiver picks the radio and channel and sees the channel's
        // current frequency before the write.
        await api.tuneTo({ frequency: frequency.frequency });
    },
};

/** Mounted Messenger API the renderer is currently registered with. */
let registeredApi: MessengerApi | undefined;
let unregisterRenderer: (() => void) | undefined;

/** Registers the renderer with a mounted Messenger panel, if there is one. */
function attachRenderer(): void {
    const api = getMessengerApi();

    if (registeredApi === api && unregisterRenderer) {
        return;
    }

    detachRenderer();

    if (!api || typeof api.registerObjectRenderer !== 'function') {
        return;
    }

    registeredApi = api;
    unregisterRenderer = api.registerObjectRenderer(frequencyObjectRenderer);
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
        console.warn('Could not unregister the frequency object renderer', error);
    }
}

/** Reference count so several Radio panels share one registration. */
let rendererUsers = 0;
let stopWatching: (() => void) | undefined;

/**
 * Registers the `radio.frequency` renderer while at least one Radio panel is
 * mounted.
 *
 * A Messenger panel may mount later (or be closed and reopened), so the
 * registration follows `interApp.onDidChange` instead of running once.
 * Returns the release function; call it on unmount.
 */
export function registerFrequencyObjectRenderer(): () => void {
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
