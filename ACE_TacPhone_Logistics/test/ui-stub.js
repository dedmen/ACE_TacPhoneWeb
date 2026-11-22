// Deterministic `window.TacPhone` stub for the Logistics UI test page.
//
// Installed by `ui-entry.js` BEFORE the app's `main.tsx` is imported, so the
// app's module-scope `new window.TacPhone.utils.CommandRegistry()` and every
// `window.TacPhone.*` call hit the stub. It implements exactly the contract
// the Logistics app reads (`packages/tacphone-api`):
//
// - localization: the English strings of plan §9 (plus the base-game keys the
//   app preloads), with `%1`..`%9` substitution.
// - networking: connected from the start; every `Request()` is recorded on
//   `window.__LOGISTICS_TEST__.requests` and answered `{ ok: true, pending:
//   true }` like the real game. Outcomes arrive as pushes injected by the
//   tests through `__LOGISTICS_TEST__.push()` (the app's OnMessageFromGame).
// - interApp: `register` stores the panel's `logistics` service;
//   `resolveAsync` returns a controllable stub `map` service (its
//   `pickPosition()` resolves `__LOGISTICS_TEST__.pickResult`) and a stub
//   `messenger` service (call recording).
// - gameInfo: a local player **UID** (`uid-1` by default; the id the server
//   stores as `requesterUid` and keys roles by) plus a separate session-local
//   `playerId` (`local-1`), so "mine" badges and owner permissions are
//   deterministic and cannot accidentally match on the wrong namespace.
//   `whenReady()` settles as soon as the UID is known, so a page started with
//   `playerUid: ''` (see below) exercises the "identity arrives late" path.
//
// The defaults above can be changed per page through a global set BEFORE the
// page loads (`page.addInitScript`), read once here:
//
//   window.__LOGISTICS_STUB_CONFIG__ = { playerUid: '', playerId: '0', mapAvailable: false, mapFocusRejects: true }
//
// The test hooks live on `window.__LOGISTICS_TEST__`; the scenario files read
// them through `page.evaluate`:
//
// - `setPlayerUid(id)` — replaces the local player UID; `gameInfo.whenReady()`
//   waiters settle on the first non-empty UID.
// - `setPlayerId(id)` — replaces the session-local DirectPlay id only; it
//   never changes the UID (they are different namespaces).
// - `setConnected(value)` — flips the transport connection and fires the
//   `OnConnectionChange` listeners (the module re-syncs on reconnect).
// - `setRequestResult(result)` — what `networking.Request()` resolves with
//   from now on (default `{ ok: true, pending: true }`); `{ reject: true }`
//   makes it throw (a transport failure: no server Error push follows).
// - `setMapAvailable(value)` / `setMessengerAvailable(value)` — hide a stub
//   app from `interApp.resolveAsync()`, like a mission without that app.
// - `setJoinRoomResult(result)` — what the stub messenger's `joinRoom()`
//   resolves with (default `{ ok: true }`); `{ ok: false }` simulates a
//   denied join.
// - `setMessengerRooms(rooms)` — the stub's `getRooms()` list.

export const LOCAL_PLAYER_ID = 'local-1';
/** Stable per-account id: the value the server uses for ownership and roles. */
export const LOCAL_PLAYER_UID = 'uid-1';

// English texts of plans/PLAN_LOGISTICS.md §9 (the stringtable entries are
// added separately). The base-game keys come from the app's
// LOGISTICS_BASE_GAME_STRINGS list.
const STRINGS = {
    STR_ACE_Tacphone_Logistics_PanelTitle: 'Logistics',
    STR_ACE_Tacphone_Logistics_RolePlayer: 'Normal player',
    STR_ACE_Tacphone_Logistics_RoleWorker: 'Logistics worker',
    STR_ACE_Tacphone_Logistics_NewRequest: 'New request',
    str_a3_rscattributetaskdescription_titledescription: 'Description',
    STR_ACE_Tacphone_Logistics_DescriptionPlaceholder: 'What do you need?',
    STR_ACE_Tacphone_Logistics_Location: 'Delivery location',
    STR_ACE_Tacphone_Logistics_PickLocation: 'Pick location',
    STR_ACE_Tacphone_Logistics_QueueTitle: 'LOGISTICS // QUEUE',
    STR_ACE_Tacphone_Logistics_MapMissing: 'The Map app is not available',
    STR_ACE_Tacphone_Logistics_Send: 'Send request',
    str_word_all: 'All',
    STR_DISP_OPT_OPEN: 'Open',
    str_support_done: 'Done',
    STR_ACE_Tacphone_Logistics_Empty: 'No logistics requests yet',
    STR_ACE_Tacphone_Logistics_Mine: 'Mine',
    str_a3_cfgvehicles_modulezoneprotection_f_arguments_show: 'Show on map',
    STR_ACE_Tacphone_Logistics_OpenChat: 'Open chat',
    STR_ACE_Tacphone_Logistics_CancelRequest: 'Cancel request',
    STR_ACE_Tacphone_Logistics_ChatUnavailable: 'No chat room for this request',
    STR_ACE_Tacphone_Logistics_CommandFailed: 'Could not reach the game',
    STR_ACE_Tacphone_Logistics_ErrorAlreadyClosed: 'The request is already closed',
    STR_ACE_Tacphone_Logistics_ErrorDebugDisabled: 'Debug commands are disabled',
    STR_ACE_Tacphone_Logistics_ErrorDescriptionTooLong: 'The description is too long',
    STR_ACE_Tacphone_Logistics_ErrorEmptyDescription: 'The description is empty',
    STR_ACE_Tacphone_Logistics_ErrorGeneric: 'The request failed',
    STR_ACE_Tacphone_Logistics_ErrorInvalidLocation: 'The delivery location is invalid',
    STR_ACE_Tacphone_Logistics_ErrorInvalidState: 'The state change is invalid',
    STR_ACE_Tacphone_Logistics_ErrorNotYourRequest: 'This is not your request',
    STR_ACE_Tacphone_Logistics_ErrorQueueFull: 'The queue is full',
    STR_ACE_Tacphone_Logistics_ErrorRequestGone: 'The request is no longer available',
    STR_ACE_Tacphone_Logistics_ErrorWorkersOnly: 'Only logistics workers can do that',
    STR_ACE_Tacphone_Logistics_DescriptionRequired: 'Enter a description',
    STR_ACE_Tacphone_Logistics_LocationRequired: 'Pick a delivery location',
    STR_ACE_Tacphone_Logistics_StateControl: 'Progress state',
    STR_ACE_Tacphone_Logistics_WorkersOnly: 'Only logistics workers can change the state',
    STR_3DEN_Display3DEN_History: 'History',
    STR_ACE_Tacphone_Logistics_State_Queued: 'Queued',
    STR_ACE_Tacphone_Logistics_State_Packing: 'Packing',
    STR_ACE_Tacphone_Logistics_State_WaitingDelivery: 'Waiting for delivery',
    STR_ACE_Tacphone_Logistics_State_Delivering: 'Being delivered',
    STR_ACE_Tacphone_Logistics_State_Done: 'Arrived / Done',
    STR_ACE_Tacphone_Logistics_State_Cancelled: 'Cancelled',
    STR_ACE_Tacphone_Logistics_StateUpdated: 'Request %1 is now "%2"',
    STR_ACE_Tacphone_Logistics_NewRequestToast: 'New logistics request %1 from %2',
    STR_ACE_Tacphone_Logistics_Disconnected: 'Not connected to the game',
    STR_ACE_Tacphone_Logistics_SendFailed: 'No response yet',
    STR_ACE_Tacphone_Logistics_JoinDenied: 'You cannot join this room',
    str_disp_back: 'Back',
    str_disp_close: 'Close',
};

function substitute(text, args) {
    if (args.length === 0) {
        return text;
    }

    return text.replace(/%(\d)/g, (token, digit) => {
        const value = args[Number(digit) - 1];
        return value === undefined ? token : String(value);
    });
}

/** Minimal working CommandRegistry (the host's app-facing contract shape). */
export class CommandRegistry {
    #handlers = new Map();

    register(action, handler) {
        const handlers = this.#handlers.get(action) ?? new Set();
        handlers.add(handler);
        this.#handlers.set(action, handlers);
        return () => handlers.delete(handler);
    }

    routeMessage(packet) {
        if (!packet || typeof packet.c !== 'string') return;
        const handlers = this.#handlers.get(packet.c);
        if (!handlers) return;
        for (const handler of [...handlers]) handler(packet);
    }

    clear() {
        this.#handlers.clear();
    }
}

const STUB_PANEL_INFO = {
    tabId: 'stub-tab',
    title: 'stub',
    mounted: true,
    isSelected: true,
    isActive: true,
    isVisible: true,
    isFloating: false,
    isPoppedOut: false,
    rect: { x: 0, y: 0, width: 800, height: 600 },
    area: 800 * 600,
};

/** Installs `window.TacPhone` and `window.__LOGISTICS_TEST__`. Idempotent per page. */
export function installTacPhoneStub() {
    const requests = [];
    const notificationStore = [];
    const notificationListeners = new Set();
    const localizationChangeListeners = new Set();
    const connectionListeners = new Set();
    const interestRefs = new Map();
    const optionSchemas = new Map();
    const optionValues = new Map();
    const optionListeners = new Set();
    const serviceRegistry = new Map();
    const mapCalls = [];
    const messengerCalls = [];
    // Per-page defaults (see `__LOGISTICS_STUB_CONFIG__` above the file).
    const config = window.__LOGISTICS_STUB_CONFIG__ ?? {};

    let connected = true;
    let notificationId = 0;
    let mapAvailable = config.mapAvailable !== false;
    let messengerAvailable = config.messengerAvailable !== false;
    let joinRoomResult = { ok: true };
    let messengerRooms = [];
    let requestResult = { ok: true, pending: true };
    // L-13: `{ reject: true }` makes `Request()` throw (the transport failed,
    // so no server Error push can follow).
    let requestRejects = false;

    // The local identity. `whenReady()` mirrors the host: it settles only
    // once the player UID is known, so a page started with an empty UID stays
    // unresolved until `setPlayerUid()` supplies one. `playerId` is the
    // session-local DirectPlay id and never feeds a UID comparison.
    const identity = {
        playerId: config.playerId ?? LOCAL_PLAYER_ID,
        playerUid: config.playerUid ?? LOCAL_PLAYER_UID,
    };
    const identityWaiters = new Set();

    const gameInfoSnapshot = () => ({
        multiplayer: false,
        playerId: identity.playerId,
        playerUid: identity.playerUid,
        missionName: 'test-mission',
        terrainName: 'test-terrain',
        gameVersion: '2.22.153922',
        debug: false,
    });

    const mapApi = {
        flyTo(options) {
            mapCalls.push({ method: 'flyTo', options });
        },
        focusMarker(name, options) {
            mapCalls.push({ method: 'focusMarker', name, options });
            // M-6: simulate a Map-side failure so the unhandled-rejection path
            // is covered (Logistics must catch it, not let it escape).
            if (config.mapFocusRejects) return Promise.reject(new Error('map failure'));
            return Promise.resolve(true);
        },
        pickPosition() {
            mapCalls.push({ method: 'pickPosition' });
            return Promise.resolve(window.__LOGISTICS_TEST__.pickResult ?? null);
        },
    };

    const messengerApi = {
        getRooms() {
            return [...messengerRooms];
        },
        joinRoom(roomId, inviteKey) {
            messengerCalls.push({ method: 'joinRoom', roomId, inviteKey });
            return Promise.resolve({ roomId, ...joinRoomResult });
        },
        openRoom(roomId) {
            messengerCalls.push({ method: 'openRoom', roomId });
            return true;
        },
    };

    const stubService = (service, api) => ({ service, version: 1, instance: STUB_PANEL_INFO, api });

    const serviceFor = (target) => {
        const service = typeof target === 'string' ? target : target?.service;
        if (service === 'map') return mapAvailable ? stubService('map', mapApi) : undefined;
        if (service === 'messenger') {
            return messengerAvailable ? stubService('messenger', messengerApi) : undefined;
        }
        return serviceRegistry.get(service);
    };

    const interApp = {
        register(_instance, registration) {
            const info = {
                service: registration.service,
                version: registration.version,
                api: registration.api,
                instance: STUB_PANEL_INFO,
            };
            serviceRegistry.set(registration.service, info);

            return () => {
                if (serviceRegistry.get(registration.service)?.api === registration.api) {
                    serviceRegistry.delete(registration.service);
                }
            };
        },
        list(service) {
            const all = [...serviceRegistry.values()];
            return service ? all.filter(info => info.service === service) : all;
        },
        resolve(target) {
            return serviceFor(target);
        },
        resolveAll(target) {
            const info = serviceFor(target);
            return info ? [info] : [];
        },
        async resolveAsync(target) {
            return serviceFor(target);
        },
        getApi(service) {
            return serviceRegistry.get(service)?.api;
        },
        async call(service, method, ...args) {
            const api = serviceRegistry.get(service)?.api
                ?? (service === 'map' ? (mapAvailable ? mapApi : undefined)
                    : service === 'messenger' ? (messengerAvailable ? messengerApi : undefined)
                        : undefined);
            if (!api || typeof api[method] !== 'function') {
                throw new Error(`The stub interApp has no ${service}.${method}()`);
            }
            return api[method](...args);
        },
        setTargetChooser() {},
        onDidChange() {
            return () => {};
        },
    };

    const localization = {
        t(key, ...args) {
            return substitute(STRINGS[key] ?? key, args);
        },
        has(key) {
            return Object.hasOwn(STRINGS, key);
        },
        async load() {},
        async whenReady() {},
        async loadStringtables() {},
        language() {
            return 'English';
        },
        onDidChange(listener) {
            localizationChangeListeners.add(listener);
            return () => localizationChangeListeners.delete(listener);
        },
    };

    const networking = {
        async WhenReady() {},
        Request(params) {
            requests.push(JSON.parse(JSON.stringify(params)));
            if (requestRejects) return Promise.reject(new Error('transport failure'));
            return Promise.resolve({ ...requestResult });
        },
        OnConnectionChange(listener) {
            connectionListeners.add(listener);
            listener(connected);
            return () => connectionListeners.delete(listener);
        },
    };

    const interests = {
        acquire(interest) {
            let released = false;
            interestRefs.set(interest, (interestRefs.get(interest) ?? 0) + 1);
            return () => {
                if (released) return;
                released = true;
                interestRefs.set(interest, Math.max(0, (interestRefs.get(interest) ?? 1) - 1));
            };
        },
        isActive(interest) {
            return (interestRefs.get(interest) ?? 0) > 0;
        },
        list() {
            return [...interestRefs.entries()].filter(([, count]) => count > 0).map(([name]) => name);
        },
        onDidChange() {
            return () => {};
        },
    };

    const options = {
        register(registration) {
            optionSchemas.set(registration.app, registration);
            return () => optionSchemas.delete(registration.app);
        },
        get(app, key) {
            const stored = optionValues.get(`${app}:${key}`);
            if (stored !== undefined) return stored;
            return optionSchemas.get(app)?.options?.find(definition => definition.key === key)?.default;
        },
        set(app, key, value) {
            optionValues.set(`${app}:${key}`, value);
            for (const listener of [...optionListeners]) listener({ app, key, value });
        },
        apply(app, values) {
            for (const [key, value] of Object.entries(values)) options.set(app, key, value);
        },
        getValues(app) {
            const values = {};
            for (const definition of optionSchemas.get(app)?.options ?? []) {
                values[definition.key] = options.get(app, definition.key);
            }
            return values;
        },
        list() {
            return [...optionSchemas.values()];
        },
        reset(app, key) {
            if (key !== undefined) optionValues.delete(`${app}:${key}`);
            for (const definition of optionSchemas.get(app)?.options ?? []) {
                optionValues.delete(`${app}:${definition.key}`);
            }
        },
        onDidChange(listener) {
            optionListeners.add(listener);
            return () => optionListeners.delete(listener);
        },
    };

    const notifications = {
        getSnapshot() {
            return [...notificationStore];
        },
        subscribe(listener) {
            notificationListeners.add(listener);
            return () => notificationListeners.delete(listener);
        },
        show(options) {
            const id = `notification-${++notificationId}`;
            notificationStore.push({ ...options, id, createdAt: Date.now() });
            for (const listener of [...notificationListeners]) listener(notificationStore);
            return id;
        },
        dismiss(id) {
            const index = notificationStore.findIndex(entry => entry.id === id);
            if (index >= 0) notificationStore.splice(index, 1);
        },
        clear() {
            notificationStore.length = 0;
        },
    };

    const gameInfoApi = {
        get: () => gameInfoSnapshot(),
        // Settles only once the player UID is known (see `identity` above).
        whenReady: () => new Promise((resolve) => {
            if (identity.playerUid !== '') return resolve(gameInfoSnapshot());
            identityWaiters.add(() => resolve(gameInfoSnapshot()));
        }),
        // M-13: the stub's snapshot is always available, so a refresh is just
        // the current snapshot (the tests drive late identity via setPlayerUid).
        refresh: () => Promise.resolve(gameInfoSnapshot()),
        isDebug: () => false,
    };

    window.TacPhone = {
        apiVersion: 2,
        reactVersion: '19.2.7',
        networking,
        apps: {
            knownApps: new Map(),
            knownPanels: new Map(),
            failedApps: new Map(),
            appNameForPanel: () => undefined,
            getPanelMeta: () => undefined,
            listPanels: () => [],
            async LoadAvailableApps() {},
        },
        panels: {
            list: () => [],
            get: () => undefined,
            find: () => [],
            focused: () => undefined,
            largest: () => undefined,
            activate: () => false,
            open: () => undefined,
            onDidChange: () => () => {},
        },
        interApp,
        interests,
        notifications,
        audio: {
            play() {},
            enumerateDevices: async () => [],
            setSinkId: async () => {},
            getOutputDeviceId: () => undefined,
            speak() {},
            stopSpeaking() {},
            isSpeechAvailable: () => false,
        },
        gameInfo: gameInfoApi,
        localization,
        options,
        utils: {
            CommandRegistry,
            PanelContext: null,
            usePanel: () => undefined,
            compressAndToBase64: async text => text,
            decompressFromBase64: async base64 => base64,
        },
        components: {
            SelectMenu: () => null,
        },
    };

    window.__LOGISTICS_TEST__ = {
        ready: false,
        // Wired by ui-entry.js to the app's exported OnMessageFromGame.
        push: undefined,
        // What the stub Map's pickPosition() resolves: a marker result, a
        // position result, or null (user cancel / Map without the method).
        pickResult: null,
        get connected() {
            return connected;
        },
        get playerId() {
            return identity.playerId;
        },
        get playerUid() {
            return identity.playerUid;
        },
        get requests() {
            return requests;
        },
        get notifications() {
            return notificationStore;
        },
        get mapCalls() {
            return mapCalls;
        },
        get messengerCalls() {
            return messengerCalls;
        },
        get storedRole() {
            return options.get('ACE_TacPhone_Logistics', 'role');
        },
        setConnected(value) {
            connected = Boolean(value);
            for (const listener of [...connectionListeners]) listener(connected);
        },
        setPlayerId(value) {
            // Session-local DirectPlay id only; the UID (ownership/roles) is
            // separate and changes through setPlayerUid().
            identity.playerId = String(value);
        },
        setPlayerUid(value) {
            identity.playerUid = String(value);
            if (identity.playerUid !== '') {
                const waiters = [...identityWaiters];
                identityWaiters.clear();
                for (const settle of waiters) settle();
            }
        },
        setRequestResult(result) {
            requestResult = result ?? { ok: true, pending: true };
            requestRejects = requestResult?.reject === true;
        },
        setMapAvailable(value) {
            mapAvailable = Boolean(value);
        },
        setMessengerAvailable(value) {
            messengerAvailable = Boolean(value);
        },
        setJoinRoomResult(result) {
            joinRoomResult = result ?? { ok: true };
        },
        setMessengerRooms(rooms) {
            messengerRooms = [...rooms];
        },
        clearRequests() {
            requests.length = 0;
        },
        clearNotifications() {
            notificationStore.length = 0;
        },
    };
}
