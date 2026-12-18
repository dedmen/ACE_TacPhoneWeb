// The single non-React owner of the Logistics app's runtime state.
//
// One page-wide singleton (`logisticsModule`) holds:
//
// - the `ACE_TacPhone_Logistics.requests` interest (one shared resource: the
//   queue), acquired while at least one panel is mounted;
// - the queue snapshot (`requests`, newest first) and the server role map;
// - the local player's server-confirmed role (`'player'` until known);
// - the transport connection state and the last send error for the banner;
// - the notification dispatch of plan §7.4 (requester state-change toasts,
//   worker new-request toasts).
//
// The server is authoritative for the queue and the roles: every command
// answers `{ ok: true, pending: true }` and the result reconciles through the
// `Logistics.*` pushes. No `window`/`document` access at import time, only
// inside methods.
//
// The React views render through the `LogisticsSnapshot` published in
// `notify()` (see `useLogistics.ts`): the snapshot gets a new identity on
// every change, which is what invalidates the rendered subtree. Views must
// never read the mutable fields directly during render — the React Compiler
// memoizes on the local values it sees and freezes subtrees whose values did
// not change identity (the boot-banner bug). Event-time reads (handlers,
// effects, the inter-app API closures) stay on the live fields.
//
// The game-to-page wiring (`OnMessageFromGame` ->
// `logisticsModule.handleGameMessage`) lives in `main.tsx`.

import { createExternalStore, type NotificationOptions } from '@ace-tacphone/api';

import type { LogisticsApi } from './api';
import { LOGISTICS_PANEL_ID, LOGISTICS_SERVICE } from './api';
import { t } from './i18n';
import { openChat } from './MapLink';
import { LOGISTICS_OPTION_KEYS } from './options';
import { STATE_LABEL_KEYS, sortNewestFirst } from './requestModel';
import type {
    LogisticsLocation,
    LogisticsRequestInfo,
    LogisticsRole,
    LogisticsState,
    LogisticsStateEntry,
} from './types';
import { APP_NAME, PUSH_COMMANDS, REQUEST_COMMANDS } from './types';

/**
 * Read-only view of the module state that the React tree renders from
 * (`useLogistics` / `useSyncExternalStore`). Replaced (new identity) on every
 * `notify()`, so every module change invalidates the rendered subtree — the
 * views must never read the mutable fields directly during render (the React
 * Compiler memoizes on the local values it sees, and a field that keeps its
 * value/identity across a notify would freeze the subtree).
 */
export interface LogisticsSnapshot {
    connected: boolean;
    requests: LogisticsRequestInfo[];
    localRole: LogisticsRole;
    sendError: string | null;
}

/** Game-side interest of the shared queue; must match the game add-on. */
export const LOGISTICS_INTEREST = 'ACE_TacPhone_Logistics.requests';

const LOGISTICS_STATES: readonly LogisticsState[] = [
    'queued',
    'packing',
    'waiting_delivery',
    'delivering',
    'done',
    'cancelled',
];

// ---------------------------------------------------------------------------
// Push sanitization (the game is trusted, but a malformed push must not crash
// the module).
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function readState(value: unknown): LogisticsState | undefined {
    return typeof value === 'string' && (LOGISTICS_STATES as readonly string[]).includes(value)
        ? (value as LogisticsState)
        : undefined;
}

function readRole(value: unknown): LogisticsRole | undefined {
    return value === 'player' || value === 'worker' ? value : undefined;
}

function readPosition(value: unknown): [number, number] | undefined {
    if (!Array.isArray(value) || value.length < 2) return undefined;
    const [x, y] = value;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
        return undefined;
    }

    return [x, y];
}

function sanitizeLocation(value: unknown): LogisticsLocation | null {
    if (!isRecord(value)) return null;
    const position = readPosition(value.position);
    if (!position) return null;
    if (value.kind === 'marker') {
        const marker = readString(value.marker);
        return marker === '' ? null : { kind: 'marker', marker, position };
    }
    if (value.kind === 'position') {
        return { kind: 'position', marker: '', position };
    }

    return null;
}

/** Tolerates unknown extras and malformed entries (they are skipped). */
function sanitizeHistory(value: unknown): LogisticsStateEntry[] | null {
    if (!Array.isArray(value)) return null;
    const entries: LogisticsStateEntry[] = [];
    for (const item of value) {
        if (!isRecord(item)) continue;
        const state = readState(item.state);
        if (!state) continue;
        entries.push({
            state,
            byUid: readString(item.byUid),
            byName: readString(item.byName),
            at: readString(item.at),
        });
    }

    return entries;
}

function sanitizeRequest(value: unknown): LogisticsRequestInfo | null {
    if (!isRecord(value)) return null;
    const id = readString(value.id);
    if (id === '') return null;
    const location = sanitizeLocation(value.location);
    if (!location) return null;
    const state = readState(value.state);
    if (!state) return null;
    const history = sanitizeHistory(value.history);
    if (!history) return null;

    return {
        id,
        description: readString(value.description),
        location,
        requesterUid: readString(value.requesterUid),
        requesterName: readString(value.requesterName),
        created: readString(value.created),
        state,
        history,
        roomId: readString(value.roomId),
    };
}

function sanitizeRoles(value: unknown): Record<string, LogisticsRole> {
    const roles: Record<string, LogisticsRole> = {};
    if (!isRecord(value)) return roles;
    for (const [uid, role] of Object.entries(value)) {
        const confirmed = readRole(role);
        if (confirmed) roles[uid] = confirmed;
    }

    return roles;
}

/** The role stored in the app options, default `player`. */
function readStoredRole(): LogisticsRole {
    try {
        return readRole(window.TacPhone.options.get<unknown>(APP_NAME, LOGISTICS_OPTION_KEYS.role)) ?? 'player';
    } catch {
        return 'player';
    }
}

/**
 * Brings the Logistics panel to the front and opens one request.
 *
 * Routing goes through `resolveAsync()` (pattern of `openMessengerRoom` in
 * `MessagingApp/src/notifications.ts`): the panel activates, registers its
 * service, and the request is selected through the inter-app API.
 */
function openLogisticsRequest(requestId: string): void {
    void (async () => {
        try {
            const target = await window.TacPhone.interApp.resolveAsync({
                service: LOGISTICS_SERVICE,
                panelId: LOGISTICS_PANEL_ID,
                openIfMissing: true,
            });
            const api = target?.api as Partial<LogisticsApi> | undefined;
            if (api && typeof api.openRequest === 'function') {
                void api.openRequest(requestId);
            }
        } catch (error) {
            console.warn('Logistics: failed to open the request detail:', error);
        }
    })();
}

/**
 * Current UTC epoch seconds as a string. The web stamps `created` on
 * CreateRequest and `at` on state changes; the server stores the values
 * as-is (no SQF time math).
 */
function epochSecondsNow(): string {
    return String(Math.floor(Date.now() / 1000));
}

// ---------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------

/**
 * Single owner of the interest, the queue snapshot, the roles and the
 * notification dispatch. Create once per page (`logisticsModule`);
 * StrictMode-safe: `start()`/`stop()` are idempotent and balanced by the
 * panel mount effect.
 */
export class LogisticsModule {
    // Mutable, always re-read after a `notify()` (the fields are replaced,
    // never patched in place, and `subscribe()` is the change signal).
    /** Queue snapshot, newest first, unfiltered. */
    requests: LogisticsRequestInfo[] = [];
    /** Server role map (uid -> role; absent = player). */
    roles: Record<string, LogisticsRole> = {};
    /** Server-confirmed role of the local player; `'player'` until known. */
    localRole: LogisticsRole = 'player';
    /** True while the page believes the game transport is usable. */
    connected: boolean = false;
    /** Last rejected-command message for the error banner; null when none. */
    sendError: string | null = null;
    /** Command (`c`) of the rejected command in `sendError`; null when none. */
    sendErrorRequest: string | null = null;
    /**
     * The client token of the newest create upsert (H-4). Set by the top-level
     * `clientToken` of a `Logistics.Request.Upsert`; survives `applyState`
     * (snapshots carry no token) and is cleared by the dialog on close.
     */
    lastCreatedToken: string | null = null;

    /**
     * The render-facing external store (see `LogisticsSnapshot`).
     * `notify()` commits a snapshot with a new identity; the state fields are
     * replaced, never patched, so the snapshot reference is stable between
     * commits.
     */
    private readonly store = createExternalStore<LogisticsSnapshot>(() => this.makeSnapshot());

    private started = false;
    private releaseInterest: (() => void) | undefined;
    private unsubscribeConnection: (() => void) | undefined;
    /** Locally known player UID (`gameInfo.playerUid`), cached once known. */
    private localPlayerUid: string | undefined;

    // -- subscriptions --------------------------------------------------------

    /** Subscribes to the module's `notify()` signal (the panel, the dialog). */
    subscribe(listener: () => void): () => void {
        return this.store.subscribeToSnapshot(listener);
    }

    /** `useSyncExternalStore` subscription: the module's `notify()` signal. */
    subscribeToSnapshot = (listener: () => void): (() => void) =>
        this.store.subscribeToSnapshot(listener);

    /** `useSyncExternalStore` snapshot (new identity on every `notify()`). */
    getSnapshot = (): LogisticsSnapshot => this.store.getSnapshot();

    // -- lifecycle --------------------------------------------------------------

    /**
     * Idempotent start (panel mount): subscribes to the transport; the
     * connection callback performs the first sync, and every later reconnect
     * re-syncs (re-acquire the interest, re-request the snapshot, re-assert
     * the stored role option). A started module that is NOT connected is
     * desynced (the in-game transport fires its catch-up once, at subscribe
     * time, and never again): re-subscribing replays the catch-up and
     * heals the flag, so `start()` doubles as the recovery path.
     */
    start(): void {
        if (typeof window === 'undefined') return;
        // Healthy: subscribed and connected.
        if (this.started && this.connected) return;

        this.started = true;
        // Drop a stale subscription from a desynced start first (the WS
        // transport would otherwise double-fire the listener).
        this.unsubscribeConnection?.();
        // The transport fires the current state on subscribe (immediate catch-
        // up), so the first sync runs here when already connected.
        this.unsubscribeConnection = window.TacPhone.networking.OnConnectionChange(this.handleConnectionChange);
    }

    /**
     * Idempotent stop (panel unmount): reverses `start()` and clears the
     * mission-scoped state (L-8), so a re-mount after a mission change starts
     * from an empty queue instead of flashing the previous mission's requests
     * and roles until the new snapshot arrives. `started`, the subscriptions
     * and the interest release are kept intact; the first connection callback
     * after the next `start()` re-syncs (the transport fires the current
     * state on subscribe).
     */
    stop(): void {
        if (!this.started) return;

        this.started = false;
        this.unsubscribeConnection?.();
        this.unsubscribeConnection = undefined;
        this.releaseInterest?.();
        this.releaseInterest = undefined;
        // L-8: mission-scoped state does not survive a stop. `lastCreatedToken`
        // is not cleared here on purpose: a mounted dialog is a child of the
        // panel and clears it in its own unmount.
        this.requests = [];
        this.roles = {};
        this.localRole = 'player';
        this.sendError = null;
        this.sendErrorRequest = null;
        this.localPlayerUid = undefined;
        // Reset so the next `start()` re-syncs on its first connection callback.
        this.connected = false;
        this.notify();
    }

    private readonly handleConnectionChange = (connected: boolean): void => {
        if (!this.started || this.connected === connected) return;

        this.connected = connected;
        this.notify();
        if (connected) {
            this.refreshGameInfoIfIdentityMissing();
            this.syncWithServer();
        }
    };

    /**
     * M-13: a `GetGameInfo` that failed at page load leaves `playerUid` empty,
     * and neither ownership nor the local role can ever resolve. Ask the host
     * to re-request the snapshot on reconnect; nothing waits on it (the
     * `gameInfo` hook and the next `Role.Changed`/snapshot reconcile).
     */
    private refreshGameInfoIfIdentityMissing(): void {
        try {
            if (window.TacPhone.gameInfo.get()?.playerUid) return;

            void window.TacPhone.gameInfo.refresh();
        } catch (error) {
            console.warn('Logistics: could not refresh the game info:', error);
        }
    }

    /**
     * Brings the server back in sync after a (re)connection: re-announce the
     * interest, request the snapshot, re-assert the stored role. Request
     * order is preserved, so the snapshot cannot miss a push that follows it.
     */
    private syncWithServer(): void {
        this.releaseInterest?.();
        this.releaseInterest = window.TacPhone.interests.acquire(LOGISTICS_INTEREST);
        void this.send({ a: APP_NAME, c: REQUEST_COMMANDS.GetState });
        void this.send({ a: APP_NAME, c: REQUEST_COMMANDS.SetRole, role: readStoredRole() });
    }

    // -- identity ----------------------------------------------------------------

    /**
     * Records the local player UID once the host knows it (H-1). The panel
     * calls this after `useLocalPlayerUid()` resolves, so a snapshot that
     * arrived before the identity re-derives the local role without waiting
     * for another push. An empty UID keeps the last known role.
     */
    setLocalPlayerUid(uid: string): void {
        if (uid === '' || this.localPlayerUid === uid) return;

        this.localPlayerUid = uid;
        this.deriveLocalRole();
        this.notify();
    }

    /**
     * Recomputes `localRole` from the stored role map. A no-op while the UID
     * is unknown: `localRole` keeps its last value and the snapshot's role map
     * becomes the source of truth once the identity arrives.
     */
    private deriveLocalRole(): void {
        const uid = this.getLocalPlayerUid();
        if (uid === '') return;

        const next = this.roles[uid] ?? 'player';
        if (next !== this.localRole) this.localRole = next;
    }

    // -- game pushes -------------------------------------------------------------

    /**
     * Handles one routed game push; unknown or malformed pushes are ignored.
     * `main.tsx` routes every `PUSH_COMMANDS` value here.
     */
    handleGameMessage(payload: object): void {
        if (!isRecord(payload)) return;

        // A push arriving proves the game transport is live. A started module
        // that is still disconnected is desynced (its one-shot subscribe
        // catch-up was missed); re-subscribe so the transport's catch-up
        // flips `connected` and re-syncs the server state.
        if (this.started && !this.connected) {
            this.start();
        }

        switch (readString(payload.c)) {
            case PUSH_COMMANDS.State:
                this.applyState(payload);
                break;
            case PUSH_COMMANDS.RequestUpsert:
                this.applyRequestUpsert(payload);
                break;
            case PUSH_COMMANDS.RequestRemove:
                this.applyRequestRemove(payload);
                break;
            case PUSH_COMMANDS.RoleChanged:
                this.applyRoleChanged(payload);
                break;
            case PUSH_COMMANDS.Error:
                this.applyError(payload);
                break;
            default:
                break;
        }
    }

    /** Snapshot: replaces the queue and the role map wholesale. */
    private applyState(payload: Record<string, unknown>): void {
        if (!Array.isArray(payload.requests)) return;

        const requests: LogisticsRequestInfo[] = [];
        for (const entry of payload.requests) {
            const request = sanitizeRequest(entry);
            if (request) requests.push(request);
        }

        const roles = sanitizeRoles(payload.roles);
        this.requests = sortNewestFirst(requests);
        this.roles = roles;

        this.deriveLocalRole();

        this.notify();
    }

    private applyRequestUpsert(payload: Record<string, unknown>): void {
        const request = sanitizeRequest(payload.request);
        if (!request) return;

        // H-4: the create's upsert echoes the client token that triggered it
        // (top-level, never stored on the record). Later upserts and snapshots
        // carry none, so once set the token survives until the dialog clears it.
        const token = readString(payload.clientToken);
        if (token !== '') this.lastCreatedToken = token;

        const existing = this.requests.find((entry) => entry.id === request.id);
        const isNew = existing === undefined;
        const previousState = existing?.state;

        this.requests = sortNewestFirst(
            isNew ? [request, ...this.requests] : this.requests.map((entry) => (entry.id === request.id ? request : entry)),
        );

        // Plan §7.4: the requester hears about state changes of their own
        // request, workers about every new request.
        if (!isNew && previousState !== undefined && previousState !== request.state) {
            this.notifyStateChange(request);
        } else if (isNew && this.localRole === 'worker') {
            this.notifyNewRequest(request);
        }

        this.notify();
    }

    private applyRequestRemove(payload: Record<string, unknown>): void {
        const id = readString(payload.id);
        if (id === '' || !this.requests.some((entry) => entry.id === id)) return;

        this.requests = this.requests.filter((entry) => entry.id !== id);
        this.notify();
    }

    private applyRoleChanged(payload: Record<string, unknown>): void {
        const uid = readString(payload.uid);
        if (uid === '') return;

        const role = readRole(payload.role);
        const isLocal = uid === this.getLocalPlayerUid();
        // Only a real map/local-role change notifies: the server re-asserts the
        // stored role on every reconnect, and those repeats must not re-render
        // the panel (M-8 removes most of them server-side anyway).
        let changed = false;

        if (role === undefined) {
            // `"left"` (or malformed): the player left the mission.
            if (uid in this.roles) {
                this.roles = { ...this.roles };
                delete this.roles[uid];
                changed = true;
            }
        } else if (this.roles[uid] !== role) {
            this.roles = { ...this.roles, [uid]: role };
            changed = true;
        }

        if (isLocal) {
            // Reconcile even when the map already had the value (H-2): an
            // identity that arrived late can leave `localRole` stale.
            const next = role ?? 'player';
            if (next !== this.localRole) changed = true;
            this.localRole = next;
        }

        if (changed) this.notify();
    }

    private applyError(payload: Record<string, unknown>): void {
        const message = payload.message;
        if (typeof message !== 'string') return;

        // An empty message is the wire-level "clear" (the debug reset sends
        // it so test-induced banners do not outlive the suite).
        if (message === '') {
            this.clearSendError();
            return;
        }

        if (this.sendError === message) return;

        this.sendError = message;
        // M-10: the command the rejection belongs to, so the dialog can claim
        // only its own CreateRequest errors (the panel banner shows every one).
        this.sendErrorRequest = readString(payload.request);
        this.notify();
    }

    // -- commands -----------------------------------------------------------------

    /**
     * Sends `SetRole` and flips the local role optimistically; the
     * `Role.Changed` push for the local UID reconciles it. A failed send
     * never gets that push, so the flip rolls back to the previous role
     * (while it is still current): the control keeps showing the role the
     * server actually has.
     */
    setRole(role: LogisticsRole): void {
        const previous = this.localRole;

        if (previous !== role) {
            this.localRole = role;
            this.notify();
        }

        void (async () => {
            const sent = await this.send({ a: APP_NAME, c: REQUEST_COMMANDS.SetRole, role });
            if (!sent && previous !== role && this.localRole === role) {
                this.localRole = previous;
                this.notify();
            }
        })();
    }

    /**
     * Sends `CreateRequest` with one dialog-sent `clientToken`; the server
     * echoes it in the create's upsert so the dialog can correlate (H-4).
     */
    createRequest(description: string, location: LogisticsLocation, clientToken: string): void {
        void this.send({ a: APP_NAME, c: REQUEST_COMMANDS.CreateRequest, description, location, created: epochSecondsNow(), clientToken });
    }

    changeState(requestId: string, state: LogisticsState): void {
        void this.send({ a: APP_NAME, c: REQUEST_COMMANDS.SetRequestState, requestId, state, at: epochSecondsNow() });
    }

    cancelRequest(requestId: string): void {
        void this.send({ a: APP_NAME, c: REQUEST_COMMANDS.CancelRequest, requestId, at: epochSecondsNow() });
    }

    clearSendError(): void {
        if (this.sendError === null && this.sendErrorRequest === null) return;

        this.sendError = null;
        this.sendErrorRequest = null;
        this.notify();
    }

    /** Drops the echoed create token (the dialog closed, M-9/H-4). */
    clearCreatedToken(): void {
        this.lastCreatedToken = null;
    }

    // -- notifications (plan §7.4) ---------------------------------------------------

    private notifyStateChange(request: LogisticsRequestInfo): void {
        const playerUid = this.getLocalPlayerUid();
        if (playerUid === '' || request.requesterUid !== playerUid) return;

        this.showNotification({
            // M-7: the localized panel title, never a hardcoded English word.
            title: t('STR_ACE_Tacphone_Logistics_PanelTitle'),
            body: t('STR_ACE_Tacphone_Logistics_StateUpdated', request.id, t(STATE_LABEL_KEYS[request.state])),
            app: APP_NAME,
            sound: 'message',
            inGame: { style: 'info' },
            action: () => {
                void openChat(request);
            },
        });
    }

    private notifyNewRequest(request: LogisticsRequestInfo): void {
        // B7: a worker does not hear about their own new request; the toast
        // alerts workers to other players' requests (mirrors the requester
        // filter of notifyStateChange, inverted).
        const playerUid = this.getLocalPlayerUid();
        if (playerUid !== '' && request.requesterUid === playerUid) return;

        this.showNotification({
            // M-7: the localized panel title, never a hardcoded English word.
            title: t('STR_ACE_Tacphone_Logistics_PanelTitle'),
            body: t('STR_ACE_Tacphone_Logistics_NewRequestToast', request.id, request.requesterName),
            app: APP_NAME,
            sound: 'alert',
            inGame: { style: 'alert' },
            action: () => {
                openLogisticsRequest(request.id);
            },
        });
    }

    private showNotification(options: NotificationOptions): void {
        const notifications = typeof window === 'undefined' ? undefined : window.TacPhone?.notifications;
        if (!notifications) return;

        try {
            notifications.show(options);
        } catch (error) {
            console.warn('Logistics: failed to show a notification:', error);
        }
    }

    // -- internals ---------------------------------------------------------------------

    /**
     * Sends one request; the server answers through pushes. A rejected
     * command (transport down, relay error) produces no server `Error` push,
     * so the generic banner is its only user-facing surface (L-13). Resolves
     * `false` on a transport failure, so a caller can roll back an
     * optimistic state flip (`setRole`).
     */
    private async send(payload: object): Promise<boolean> {
        try {
            await window.TacPhone.networking.Request(payload);

            return true;
        } catch (error) {
            console.warn('Logistics: request failed:', error);
            this.reportSendFailure(isRecord(payload) ? readString(payload.c) : '');

            return false;
        }
    }

    /**
     * L-13: one generic banner entry per failed command, deduped so a busy
     * re-sync does not re-notify on the same error. Server `Error` pushes
     * keep their own path (`applyError`), so a real rejection message is
     * never swallowed by this one.
     *
     * L-19: the stored value is the stable raw token `command failed`, not
     * localized text, so the banner's one display rule `t(errorKey(message))`
     * maps it back to the localized CommandFailed text. Dedupe and the
     * dialog's stale-error comparison both run on the raw value.
     */
    private reportSendFailure(command: string): void {
        const message = 'command failed';
        if (this.sendError === message && this.sendErrorRequest === command) return;

        this.sendError = message;
        this.sendErrorRequest = command;
        this.notify();
    }

    /**
     * Locally known player UID (`gameInfo.playerUid`); `''` until it is known.
     * Never falls back to `playerId`: the two are different namespaces. Only a
     * non-empty UID is cached, so a late `GetGameInfo`/refresh is picked up.
     */
    private getLocalPlayerUid(): string {
        if (this.localPlayerUid !== undefined) return this.localPlayerUid;

        try {
            const uid = window.TacPhone.gameInfo.get()?.playerUid ?? '';
            if (uid !== '') this.localPlayerUid = uid;

            return uid;
        } catch {
            return '';
        }
    }

    private notify(): void {
        // `commit` publishes the fresh snapshot before the listeners run, so
        // a render triggered by any of them reads the post-change values.
        this.store.commit(() => this.makeSnapshot());
    }

    private makeSnapshot(): LogisticsSnapshot {
        return {
            connected: this.connected,
            requests: this.requests,
            localRole: this.localRole,
            sendError: this.sendError,
        };
    }
}

/** The one logistics module of this page. */
export const logisticsModule: LogisticsModule = new LogisticsModule();
