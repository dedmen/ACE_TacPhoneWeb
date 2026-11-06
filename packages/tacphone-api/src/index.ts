// Public app-facing contract of the TacPhone host.
//
// This package is the single source of truth for the API that apps consume.
// It intentionally contains only type declarations and small runtime
// constants: it must never import host implementation code.

import './globals';

import type { ComponentType, Context, ReactNode } from 'react';

/** Version of the app-facing contract. Every app must export the same value. */
export const TACPHONE_API_VERSION = 2;

/** React component type used for panels. */
export type AppComponent = ComponentType<AppProps>;

/** Props passed to every app panel component. */
export interface AppProps {
    /** Name of the app that owns this panel, as registered in the game. */
    appId: string;
    /** Stable id of the app panel (AppPanelInfo.id). */
    panelId: string;
    /** flexlayout TabNode, intentionally opaque. */
    node: unknown;
    /** flexlayout Model, intentionally opaque. */
    model: unknown;
    /** Live handle of the panel this content is rendered in. */
    panel: PanelInstance;
}

/** One panel an app registers with GetTacPhoneApps(). */
export interface AppPanelInfo {
    /** Globally unique id, persisted in saved layouts. */
    id: string;
    /** Component rendered inside the panel. */
    appComponent: AppComponent;
    /** Default tab title; may be refined through PanelInstance.setTitle(). */
    GetDefaultTitle?(): string;
    /** Icon URL/path; may resolve asynchronously. */
    GetTacPhoneIcon?(): string | Promise<string>;
}

/** Module contract every app entry point exports. */
export interface AppModule {
    /** Required; checked for exact equality against TACPHONE_API_VERSION. */
    apiVersion: number;
    /** Optional one-time setup, called before GetTacPhoneApps(). Apps read `window.TacPhone` directly. */
    init?(): void | Promise<void>;
    /** Returns the panels this app provides. Apps read `window.TacPhone` directly. */
    GetTacPhoneApps(): Array<AppPanelInfo> | Promise<Array<AppPanelInfo>>;
    /** Exactly one message handler per app; route payloads with CommandRegistry. */
    OnMessageFromGame?(message: object): void | Promise<void>;
}

// ---------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------

/** The single app-facing host object, exposed as `window.TacPhone`. */
export interface TacPhoneHost {
    apiVersion: number;
    reactVersion: string;
    networking: Networking;
    apps: AppCatalog;
    panels: PanelDirectoryApi;
    interApp: InterAppRegistry;
    interests: InterestRegistryApi;
    notifications: NotificationCenterApi;
    audio: AudioApi;
    gameInfo: GameInfoApi;
    localization: LocalizationApi;
    options: AppOptionsApi;
    utils: TacPhoneUtils;
    components: ComponentsApi;
}

// ---------------------------------------------------------------------------
// Host components
// ---------------------------------------------------------------------------

/** One choice of the host SelectMenu component. */
export interface SelectOption {
    /** Value reported to onChange(). */
    value: string | number;
    /** Text shown in the trigger and the menu row. */
    label: string;
    /** Optional leading texture/icon (data URL), masked with `iconColor`. */
    icon?: string;
    /** Optional color overlay for `icon` (for example a marker type preview). */
    iconColor?: string;
    /** Optional color swatch shown instead of an icon. */
    swatch?: string;
    /** Disabled options are shown but cannot be selected. */
    disabled?: boolean;
}

/** Props of the host SelectMenu component (`window.TacPhone.components.SelectMenu`). */
export interface SelectMenuProps {
    /** Id of the trigger button; the menu gets `<id>-menu`. */
    id?: string;
    /** Currently selected value. */
    value: string | number | undefined;
    /** Every choice, in display order. */
    options: ReadonlyArray<SelectOption>;
    /** Called with the chosen value. */
    onChange: (value: string | number) => void;
    /** Trigger text when no option matches `value`. */
    placeholder?: string;
    /** Disables the trigger. */
    disabled?: boolean;
    /** Shows a filter field at the top of the menu. */
    searchable?: boolean;
    /** Placeholder of the filter field. */
    searchPlaceholder?: string;
    /** Compact styling for small dialog layouts. */
    size?: 'normal' | 'compact';
    /** Extra class for the wrapper. */
    className?: string;
    /** Extra class for the trigger button. */
    buttonClassName?: string;
    /** Extra class for the portaled menu. */
    menuClassName?: string;
    /** Extra class for every option row. */
    optionClassName?: string;
    /** Custom option row content (for example lazily loaded icons). */
    renderOption?: (option: SelectOption) => ReactNode;
    /** Custom trigger content for the selected option. */
    renderValue?: (option: SelectOption | undefined) => ReactNode;
    /** Stable test hook: trigger uses it verbatim, the menu appends `-menu`. */
    testId?: string;
    /** Accessible name of the listbox. */
    ariaLabel?: string;
    /** Shown when the filter matches no option. */
    emptyMessage?: string;
}

/** Reusable host UI components exposed to apps. */
export interface ComponentsApi {
    /** Listbox-style select. The opened menu is portaled to `document.body`. */
    SelectMenu: ComponentType<SelectMenuProps>;
}

/** Mission-static game information, loaded once per phone page load. */
export interface GameInfo {
    readonly multiplayer: boolean;
    /** `getPlayerID player`; used by the Map for own-marker filtering. */
    readonly playerId: string;
    readonly missionName: string;
    /** `worldName`. */
    readonly terrainName: string;
    /** Human-readable game version, e.g. "2.22.153922". */
    readonly gameVersion: string;
    /**
     * True only when both the game add-on was built with __A3_DEBUG__
     * (`-debug`) and the server/mission enabled the `allowDebug` CBA setting.
     */
    readonly debug: boolean;
}

export interface GameInfoApi {
    /** Resolves with the one-time snapshot; safe to call from any app. */
    whenReady(): Promise<GameInfo>;
    /** Loaded snapshot, or undefined before the first request finishes. */
    get(): GameInfo | undefined;
    /** Convenience: get()?.debug === true. */
    isDebug(): boolean;
}

/**
 * Host-provided translations (`window.TacPhone.localization`).
 *
 * The table is loaded from the add-on stringtable once the game is reachable;
 * before that it holds the copy bundled into the host at build time. Lookups
 * never wait on the game.
 */
export interface LocalizationApi {
    /**
     * Translated text of one key, with `%1`..`%9` replaced by `args`.
     * Returns the key itself when it is unknown; the key is then queued for an
     * on-demand lookup, so a later call may succeed.
     */
    t(key: string, ...args: Array<string | number>): string;
    /** True when the key is in the active table. */
    has(key: string): boolean;
    /**
     * Ask the game for the given keys (at most 100 per request) and resolve
     * once they were merged. Resolves immediately when every key is known or
     * the transport is unavailable.
     */
    load(keys: readonly string[]): Promise<void>;
    /** Loads the host and app stringtables. Never rejects. */
    whenReady(): Promise<void>;
    /**
     * Loads additional stringtables (apps from other add-ons) and merges them
     * into the active table. Already loaded paths are skipped; failures warn.
     */
    loadStringtables(paths: readonly string[]): Promise<void>;
    /** Active language name, e.g. "English". */
    language(): string;
    /** Fires when strings arrive or the table is replaced. Returns the unsubscribe function. */
    onDidChange(listener: () => void): () => void;
}

/** Cached display data of one registered panel. */
export interface PanelMeta {
    /** AppPanelInfo.id. */
    id: string;
    /** Name of the app that provides the panel. */
    appName: string;
    /** Resolved tab title. */
    title: string;
    /** Resolved icon URL, if the panel has one. */
    icon?: string;
}

/** Read-only view of the apps and panels the host knows about. */
export interface AppCatalog {
    /** Successfully loaded apps, keyed by app name. */
    readonly knownApps: ReadonlyMap<string, AppInfo>;
    /** All registered panels, keyed by AppPanelInfo.id. */
    readonly knownPanels: ReadonlyMap<string, AppPanelInfo>;
    /** Apps that failed to load, keyed by app name, mapped to the error message. */
    readonly failedApps: ReadonlyMap<string, string>;
    /** Name of the app that provides the given panel id, if any. */
    appNameForPanel(panelId: string): string | undefined;
    /** Cached title/icon of one panel. */
    getPanelMeta(panelId: string): PanelMeta | undefined;
    /** Every registered panel, with cached display data. */
    listPanels(): PanelMeta[];
    /** Reloads the app list from the game. */
    LoadAvailableApps(): Promise<void>;
}

/** One runtime module dependency declared by an app's game config. */
export interface AppDependency {
    /** Bare module specifier the dependency provides. */
    name: string;
    /** Packaged file inside the game PBO. */
    file: string;
}

/** One successfully loaded app. */
export interface AppInfo {
    /** Development entry file, relative to the app folder. */
    devfile: string;
    /** Packaged entry file inside the game PBO. */
    file: string;
    /** Runtime module dependencies, in game-config definition order. */
    dependencies: Array<AppDependency>;
    /**
     * Stringtable the app's keys live in, when the app ships in a different
     * add-on than the host. Empty means "share the host's stringtable".
     */
    stringtable: string;
    module: AppModule;
    panels: Array<AppPanelInfo>;
}

/** Rectangle in the coordinates of the layout that contains the panel. */
export interface PanelRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** How PanelDirectoryApi.open() places a new panel. */
export type PanelPlacement = 'float' | 'tab';

/** Options for PanelDirectoryApi.open(). */
export interface OpenPanelOptions {
    /** "float" (default) opens a floating popup, "tab" adds a docked tab. */
    placement?: PanelPlacement;
    /** Select the new tab. Default true. */
    select?: boolean;
    /** "tab" only: target tabset id. Defaults to the active tabset, then the first one. */
    tabsetId?: string;
    /** "float" only: popup rectangle; individual fields override the default placement. */
    rect?: Partial<PanelRect>;
    /** Stored in the tab config, so it is persisted with the layout. */
    config?: unknown;
}

/** Result of a successful PanelDirectoryApi.open(). */
export interface OpenPanelResult {
    /** Id of the created tab node. */
    tabId: string;
    /** Main layout id for "tab", the sub-layout id for "float". */
    layoutId: string;
    /** Id of the tabset that now holds the new tab. */
    tabSetId: string;
}

/** Snapshot of one open panel. */
export interface PanelInfo {
    /** Present only while the tab content is mounted. */
    instanceId?: string;
    /** Id of the tab node; stable across layout save/load. */
    tabId: string;
    /** Id of the tabset that holds the tab; undefined for border tabs. */
    tabSetId?: string;
    /** Main layout id or the id of a floating/window sub-layout. */
    layoutId: string;
    /** AppPanelInfo.id; undefined for an unassigned app chooser tab. */
    panelId?: string;
    /** App name that owns panelId. */
    appName?: string;
    /** Tab title (a user rename wins), falling back to the panel default title. */
    title: string;
    /** True while a PanelInstance exists for this tab. */
    mounted: boolean;
    /** True when this is the selected tab of its tabset. */
    isSelected: boolean;
    /** True when this tab's tabset is the active/focused tabset of its layout. */
    isActive: boolean;
    /** True while the tab content is rendered. */
    isVisible: boolean;
    /** True when the panel lives in a floating popup sub-layout. */
    isFloating: boolean;
    /** True when the panel lives in a native window popout sub-layout. */
    isPoppedOut: boolean;
    /** Rect of the tabset in the coordinates of its own layout. */
    rect: PanelRect;
    /** rect.width * rect.height. */
    area: number;
}

/** Live handle for one mounted app content. */
export interface PanelInstance {
    /** Host counter id, e.g. "panel-7"; new on every mount. */
    readonly instanceId: string;
    /** Tab the content is rendered in. */
    readonly tabId: string;
    /** Current snapshot of this panel. */
    getInfo(): PanelInfo;
    /** Persisted config of the tab, as stored in the saved layout. */
    getConfig(): unknown;
    /** Selects the tab and focuses its tabset (and brings a popup to the front). */
    activate(): boolean;
    /** Switches the app shown in the tab; undefined means "no app assigned". */
    setApp(panelId: string | undefined): void;
    /** Updates the tab title. */
    setTitle(title: string): void;
    /** Updates the tab icon. */
    setIcon(icon: string): void;
}

/** Directory of the open panels of the current layout. */
export interface PanelDirectoryApi {
    /** Every open panel: the main layout, its borders, and every sub-layout. */
    list(): PanelInfo[];
    /** Snapshot of the panel of one mounted instance. */
    get(instanceId: string): PanelInfo | undefined;
    /** Every panel that runs the given app panel id, in no particular order. */
    find(panelId: string): PanelInfo[];
    /** The last focused tab, following the user across layouts. */
    focused(): PanelInfo | undefined;
    /** The biggest panel of the main layout, optionally restricted to one panel id. */
    largest(panelId?: string): PanelInfo | undefined;
    /** Selects the tab of the given instance and makes its tabset active. */
    activate(instanceId: string): boolean;
    /** Opens the given app panel as a docked tab or floating popup. */
    open(panelId: string, options?: OpenPanelOptions): OpenPanelResult | undefined;
    /** Subscribes to panel changes. Returns an unsubscribe function. */
    onDidChange(listener: (panels: PanelInfo[]) => void): () => void;
}

// ---------------------------------------------------------------------------
// Networking
// ---------------------------------------------------------------------------

/** One rendered terrain layer, serialized as a standalone SVG document. */
export interface TerrainLayer {
    /** Layer title from the SVG layer id, or `Layer N` when it has none. */
    name: string;
    /** Self-contained SVG text that includes the root attributes, defs and this layer. */
    svg: string;
}

/** Terrain returned by Networking.LoadGameTerrain(). */
export interface TerrainData {
    /** Terrain width in metres. */
    width: number;
    /** Terrain height in metres. */
    height: number;
    /** Layers in document order. */
    layers: TerrainLayer[];
}

/** One terrain layer delivered before the whole terrain reply is complete. */
export interface TerrainLayerProgress {
    /** The decoded layer, ready to be rendered. */
    layer: TerrainLayer;
    /** Position of the layer in `TerrainData.layers`. */
    index: number;
    /** Total number of layers in the reply. */
    count: number;
    /** Terrain width in metres (identical for every layer). */
    width: number;
    /** Terrain height in metres (identical for every layer). */
    height: number;
}

/**
 * Receives each terrain layer as soon as it is available. Layers arrive in
 * document order; the callback is optional and may be called again for a layer
 * if a coalesced request attaches late.
 */
export type TerrainLayerListener = (progress: TerrainLayerProgress) => void;

/** Transport between the page and the game. */
export interface Networking {
    WhenReady(): Promise<void>;
    Request(params: object): Promise<object>;
    /**
     * Subscribes to transport connectivity. The listener receives true when the
     * transport becomes usable and false when it goes away. The returned function
     * unsubscribes.
     */
    OnConnectionChange(listener: (connected: boolean) => void): () => void;
    /** Loads a text file from the game filesystem. */
    LoadGameFileText(path: string): Promise<string>;
    /** Loads a texture from the game filesystem and returns it as a data URL. */
    LoadGameFileTexture(path: string, maxSize: number): Promise<string>;
    /**
     * Loads and preprocesses terrain data from the game filesystem, split into
     * standalone per-layer SVG documents.
     *
     * `onLayer` receives every layer as soon as it has been decoded, so a caller
     * can render the cheap layers while the heavy ones are still transferring.
     * The promise still resolves with the complete terrain.
     */
    LoadGameTerrain(config: object, onLayer?: TerrainLayerListener): Promise<TerrainData>;
    /**
     * Loads the terrain and streams it back to the game as compressed layer
     * chunks. Host-internal producer path used by the built-in main app; only
     * the in-game transport implements it.
     *
     * The per-layer compression diagnostic follows `gameInfo.isDebug()`.
     */
    ReplyTerrainSVG(uid: string | number, config: object): Promise<void>;
    OnMessageFromGame(message: object): void;
}

// ---------------------------------------------------------------------------
// Game message routing
// ---------------------------------------------------------------------------

export type CommandHandler = (payload: object) => void;

/** Per-app registry that routes game messages by their `c` field. */
export interface CommandRegistry {
    /**
     * Registers a callback for a specific action.
     * @returns A cleanup function to unregister this specific listener.
     */
    register(action: string, handler: CommandHandler): () => void;
    /** Routes a raw game message to all matching subscribers. */
    routeMessage(packet: { c: string }): void;
    /** Purges all subscribers across all commands. */
    clear(): void;
}

/** Constructor of CommandRegistry, provided by the host. */
export interface CommandRegistryConstructor {
    new (): CommandRegistry;
}

/** Miscellaneous host-provided helpers. */
export interface TacPhoneUtils {
    CommandRegistry: CommandRegistryConstructor;
    /** Live handle of the panel an app content is rendered in. */
    PanelContext: Context<PanelInstance | undefined>;
    /** Hook that returns the panel the calling component is rendered in. */
    usePanel(): PanelInstance | undefined;
    /** Gzip-compresses a string and returns it as base64. */
    compressAndToBase64(text: string): Promise<string>;
    /** Decompresses base64 produced by compressAndToBase64. */
    decompressFromBase64(base64: string): Promise<string>;
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

/** Runs when a notification is tapped; may be async. */
export type NotificationTapHandler = (
    notification: TacPhoneNotification,
) => void | Promise<void>;

/** The tap action of a notification. */
export type NotificationAction = NotificationTapHandler;

/** Built-in notification sound preset; the host synthesises all of them. */
export type NotificationSound = 'message' | 'alert' | 'success';

/** In-game (non-phone) rendering of one notification. */
export interface InGameNotificationOptions {
    /** Toast variant. Default 'info'. */
    style?: 'info' | 'success' | 'alert';
    /** Also write one systemChat line with the same title/body text. */
    chat?: boolean;
}

/** Options accepted by NotificationCenterApi.show(). */
export interface NotificationOptions {
    title: string;
    body?: string;
    /** App name, used to resolve the default app icon. */
    app?: string;
    /** Explicit icon URL; overrides the app icon. */
    icon?: string;
    /** Milliseconds; 0 = permanent until dismissed. Default 15000. */
    duration?: number;
    /** Arbitrary payload available to the tap handler on the stored notification. */
    data?: unknown;
    /** Runs when the notification is tapped. */
    action?: NotificationAction;
    /** Built-in sound played once when the notification is shown. */
    sound?: NotificationSound;
    /** Also render this notification in-game (outside the phone). */
    inGame?: InGameNotificationOptions;
}

/** Stored notification; what subscribers render. */
export interface TacPhoneNotification extends NotificationOptions {
    id: string;
    createdAt: number;
    /** True while the exit animation runs; the store removes it afterwards. */
    closing?: boolean;
}

/** Host notification stack (phone-style banners). */
export interface NotificationCenterApi {
    /** Current immutable snapshot; the reference changes on every change. */
    getSnapshot(): readonly TacPhoneNotification[];
    /** Subscribes to snapshot changes; returns the unsubscribe function. */
    subscribe(
        listener: (notifications: readonly TacPhoneNotification[]) => void,
    ): () => void;
    /** Shows a notification and returns its id. */
    show(options: NotificationOptions): string;
    /** Starts the exit animation of one notification and removes it afterwards. */
    dismiss(id: string): void;
    /** Removes every notification immediately, without the exit animation. */
    clear(): void;
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

/** One selectable audio output, as reported by the browser. */
export interface AudioDeviceInfo {
    /** Browser device id, usable with AudioApi.setSinkId(). */
    deviceId: string;
    /** Human-readable label; empty without the microphone permission in some browsers. */
    label: string;
    /** MediaDeviceInfo.kind; always "audiooutput" here. */
    kind: string;
    /** Device group id, when the browser reports one. */
    groupId?: string;
}

/** Optional speech settings for the Web Speech API. */
export interface SpeechOptions {
    /** Speech rate; 1 is normal. */
    rate?: number;
    /** Pitch; 1 is normal. */
    pitch?: number;
    /** Volume, 0..1. */
    volume?: number;
    /** BCP-47 language tag; browser default when omitted. */
    lang?: string;
    /** Cancel the current utterance before speaking this one (default true). */
    interrupt?: boolean;
}

/** Built-in sound synthesis and output-device selection (`window.TacPhone.audio`). */
export interface AudioApi {
    /** Plays one built-in preset. Silent before the first user gesture or without Web Audio. */
    play(sound: NotificationSound): void;
    /** Every audio output the browser exposes; an empty array when unsupported. */
    enumerateDevices(): Promise<AudioDeviceInfo[]>;
    /**
     * Routes the page's audio to one output device.
     * Rejects with a clear error when the browser lacks AudioContext.setSinkId().
     */
    setSinkId(deviceId: string): Promise<void>;
    /** The explicitly selected output device id, or undefined for the browser default. */
    getOutputDeviceId(): string | undefined;
    /** Speaks text through the Web Speech API; silent before the first gesture or when unsupported. */
    speak(text: string, options?: SpeechOptions): void;
    /** Stops the current speech utterance. */
    stopSpeaking(): void;
    /** True when the browser exposes SpeechSynthesis. */
    isSpeechAvailable(): boolean;
}

// ---------------------------------------------------------------------------
// App options
// ---------------------------------------------------------------------------

/** Widget kind the Options panel uses to edit one option. */
export type AppOptionKind = 'boolean' | 'number' | 'select' | 'text';

/** One choice of a select option. */
export interface AppOptionChoice {
    label: string;
    /** Typed so a select can store numbers and booleans as well as strings. */
    value: string | number | boolean;
}

/** One option an app exposes in the host Options panel. */
export interface AppOptionDefinition {
    /** Stable key, unique within the app. */
    key: string;
    /** Label shown in the Options panel. */
    label: string;
    /** Optional help text below the label. */
    description?: string;
    /** Widget used to edit the value. */
    type: AppOptionKind;
    /** Value used until the user changes the option. */
    default: string | number | boolean;
    /** number only: lower bound; the value is clamped to it. */
    min?: number;
    /** number only: upper bound; the value is clamped to it. */
    max?: number;
    /** number only: input step. */
    step?: number;
    /** number only: unit suffix shown next to the value. */
    unit?: string;
    /** select only: every accepted value. */
    choices?: readonly AppOptionChoice[];
}

/** A one-click shortcut that writes several option values at once. */
export interface AppOptionPreset {
    /** Stable id, unique within the app. */
    id: string;
    /** Button label shown in the Options panel. */
    label: string;
    /** Optional help text. */
    description?: string;
    /** Option key/value pairs applied when the preset is chosen. */
    values: Readonly<Record<string, string | number | boolean>>;
}

/** The options an app registers with window.TacPhone.options.register(). */
export interface AppOptionsRegistration {
    /** App name, e.g. "ACE_TacPhone_Map". */
    app: string;
    /** Sidebar title; defaults to the app/panel title. */
    title?: string;
    /** Sidebar icon; defaults to the first panel's icon. */
    icon?: string;
    /** Options in display order. */
    options: readonly AppOptionDefinition[];
    /** Optional one-click presets shown above the option list. */
    presets?: readonly AppOptionPreset[];
}

/** One change notification from the options store. */
export interface AppOptionChange {
    /** App whose options changed. */
    app: string;
    /** Changed key; omitted for reset-all, preset apply or a schema change. */
    key?: string;
    /** Effective value after the change, when it concerns one key. */
    value?: unknown;
}

/**
 * Per-app options registry (`window.TacPhone.options`).
 *
 * Values are page-local, persist with the host layout, and are readable by any
 * app. Registration happens once per app from its init().
 */
export interface AppOptionsApi {
    /**
     * Registers or replaces the option schema of one app.
     * @returns A disposer that removes the registration; idempotent.
     */
    register(registration: AppOptionsRegistration): () => void;
    /** Effective value of one option, falling back to the registered default. */
    get<T = unknown>(app: string, key: string): T | undefined;
    /** Validates, clamps and stores one value. */
    set(app: string, key: string, value: unknown): void;
    /** Validates and applies several values in one change notification. */
    apply(app: string, values: Readonly<Record<string, unknown>>): void;
    /** Every defined option of one app with its effective value. */
    getValues(app: string): Readonly<Record<string, unknown>>;
    /** Every registered app schema, in registration order. */
    list(): readonly AppOptionsRegistration[];
    /** Restores one option, or every option of the app, to its default. */
    reset(app: string, key?: string): void;
    /** Subscribes to value and schema changes. Returns the unsubscribe function. */
    onDidChange(listener: (change: AppOptionChange) => void): () => void;
}

// ---------------------------------------------------------------------------
// Data interests
// ---------------------------------------------------------------------------

/** Reference-counted registry of game data interests. */
export interface InterestRegistryApi {
    /**
     * Adds one reference to an interest. The returned disposer is idempotent.
     */
    acquire(interest: string): () => void;
    /** True while this page holds at least one reference to the interest. */
    isActive(interest: string): boolean;
    /** Every interest this page currently holds, in acquisition order. */
    list(): string[];
    /** Subscribes to changes of the held set. Returns an unsubscribe function. */
    onDidChange(listener: (interests: string[]) => void): () => void;
}

// ---------------------------------------------------------------------------
// Inter-app services
// ---------------------------------------------------------------------------

/** One service registration of one mounted panel. */
export interface InterAppRegistration<T = unknown> {
    /** Stable, app-chosen, lowercase service name: "map", "messenger", ... */
    service: string;
    /** Integer major version of the API. */
    version: number;
    /** What other apps receive from resolve()/resolveAll()/getApi(). */
    api: T;
}

/** One registered provider of a service, with a fresh snapshot of its panel. */
export interface AppServiceInfo {
    /** Service name the panel registered. */
    service: string;
    /** Version the panel registered. */
    version: number;
    /** Fresh PanelInfo of the panel that provides the API. */
    instance: PanelInfo;
    /** The api passed to register(). */
    api: unknown;
}

/** How resolve()/resolveAsync() pick between several panels of the same service. */
export type TargetPolicy = 'auto' | 'focused' | 'largest' | 'first' | 'ask';

/** What to route to: one service, optionally narrowed to a version, panel or instance. */
export interface TargetOptions {
    /** Service to find, e.g. "map". */
    service: string;
    /** Default "auto": focused panel, then the largest, then the only candidate. */
    policy?: TargetPolicy;
    /** Requested major version; without it the highest registered version wins. */
    version?: number;
    /** Restrict candidates to one app panel id, e.g. "ACE_TacPhone_Map". */
    panelId?: string;
    /** Explicit target; wins over the policy. Accepts an instance id or a tab id. */
    instanceId?: string;
    /** Open the app when no panel provides it yet. Needs panelId. */
    openIfMissing?: boolean;
    /** Placement used with openIfMissing; default "float". */
    placement?: PanelPlacement;
    /** Activate the target panel before returning and waiting. Default true. */
    activate?: boolean;
    /** How long to wait for a panel to mount and register its API. Default 3000. */
    waitMs?: number;
}

/** Asks the user (or host) which panel should receive a request. */
export type TargetChooser = (
    request: { service: string; candidates: PanelInfo[]; reason?: string },
) => Promise<string | undefined> | string | undefined;

/** Registry of the APIs apps expose to each other, with target routing. */
export interface InterAppRegistry {
    /**
     * Registers the API of one mounted panel.
     *
     * Call it from the app lifecycle with the instance delivered through
     * AppProps.panel / usePanel(), and call the returned function on unmount.
     */
    register(instance: PanelInstance, registration: InterAppRegistration): () => void;
    /** Every registered service, optionally restricted to one service name. */
    list(service?: string): AppServiceInfo[];
    /** Synchronous lookup of an already registered service. */
    resolve(target: string | TargetOptions): AppServiceInfo | undefined;
    /** Every registered provider that matches the filters of the target. */
    resolveAll(target: TargetOptions): AppServiceInfo[];
    /** Routing entry point: find, mount, activate and wait for a service. */
    resolveAsync(
        target: TargetOptions,
        reason?: string,
    ): Promise<AppServiceInfo | undefined>;
    /** Convenience wrapper around resolve(): the API of a mounted service. */
    getApi<T>(service: string, options?: TargetOptions): T | undefined;
    /** Calls one method of a service after routing to a provider. */
    call<T>(service: string, method: string, ...args: unknown[]): Promise<T>;
    /** Installs the handler policy "ask" calls to let the user pick a panel. */
    setTargetChooser(chooser: TargetChooser | undefined): void;
    /** Subscribes to registration and panel changes. Returns an unsubscribe function. */
    onDidChange(listener: (services: AppServiceInfo[]) => void): () => void;
}
