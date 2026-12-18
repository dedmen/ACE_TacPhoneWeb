import React from 'react';
import { errorMessage } from '@ace-tacphone/api';
// Installs window.TacPhone before the first panel renders.
import { GetTacPhoneHost } from './Backend/Host'
import { localization } from './Backend/Localization'
import { HOST_BASE_GAME_STRINGS } from './Backend/i18n'
import { appDirectory } from './Backend/AppDirectory'
import { compressAndToBase64, decompressFromBase64 } from './Backend/Compression'
import { appOptions } from './Backend/AppOptions'
import { installHostScreenOptions } from './Backend/ScreenMode'

import { Actions, DockLocation, Layout, Model, TabNode, TabSetNode, type BorderNode, type IJsonModel, type ITabRenderValues, type ITabSetRenderValues } from 'flexlayout-react';
import 'flexlayout-react/style/dark.css';  
import './theme/flexlayout.css';
import { Icon } from './Components/Icon';
import { BootScreen } from './Panels/BootScreen';
import { FatalScreen } from './Panels/FatalScreen';
import { StatusBar } from './Panels/StatusBar';
import shell from './theme/shell.module.css';

const LAYOUT_STORAGE_KEY = 'tacphone.layout';

/** Layout changes are coalesced into at most one save per window. */
const LAYOUT_SAVE_INTERVAL_MS = 5000;

/** Option changes may come from a slider drag; save them sooner than a layout. */
const OPTIONS_SAVE_INTERVAL_MS = 300;

/**
 * Host-wide flexlayout model attributes, merged into every model the host
 * builds (default and restored) so an old saved layout cannot override them.
 *
 * `tabEnableRenderOnDemand: false` keeps the content of every tab mounted while
 * it is in the background; flexlayout then only sets the inactive tab content
 * to `display: none`. With the flexlayout default, switching a tab unmounts its
 * content, disposes the panel instance and forces an app such as the Map to
 * rebuild its whole canvas, layers and terrain state when the user comes back.
 */
const HOST_MODEL_ATTRIBUTES: NonNullable<IJsonModel["global"]> = {
    tabEnableRenderOnDemand: false,
};

// localStorage is unavailable in the sandboxed in-game browser, so probe it before using it.
// Availability does not change for the life of the page, so the probe (a real
// setItem/removeItem round-trip) runs once and its result is cached.
let layoutStorage: Storage | undefined | null = null;

function getLayoutStorage(): Storage | undefined {
    if (layoutStorage !== null)
        return layoutStorage;

    let storage: Storage | undefined;

    try {
        const candidate = window.localStorage;
        const testKey = `${LAYOUT_STORAGE_KEY}.test`;
        candidate.setItem(testKey, testKey);
        candidate.removeItem(testKey);
        storage = candidate;
    } catch {
        storage = undefined;
    }

    layoutStorage = storage;
    return storage;
}

interface ParsedLayout {
    /** flexlayout model, with the options envelope removed. */
    layout: IJsonModel;
    /** Host option overrides saved next to the layout. */
    options: unknown;
}

/**
 * Parses one saved layout envelope. The `options` key is host data stored next
 * to the flexlayout JSON; it is removed before the model sees it.
 */
function parsePersistedLayout(raw: unknown): ParsedLayout | undefined {
    let layout = raw;

    if (typeof layout === "string") {
        try {
            layout = JSON.parse(layout);
        } catch (error) {
            console.warn("TacPhone layout is not valid JSON.", error);
            return undefined;
        }
    }

    if (typeof layout !== "object" || layout === null || Array.isArray(layout))
        return undefined;

    const candidate = layout as Partial<IJsonModel> & { options?: unknown };
    if (typeof candidate.layout !== "object" || candidate.layout === null)
        return undefined;

    const { options, ...model } = candidate;

    return {
        layout: model as IJsonModel,
        options,
    };
}

function createModelFromLayout(layout: IJsonModel | undefined): Model | undefined {
    if (!layout)
        return undefined;

    try {
        return Model.fromJson({
            ...layout,
            global: { ...layout.global, ...HOST_MODEL_ATTRIBUTES },
        });
    } catch (error) {
        console.warn("TacPhone layout is invalid, using the default layout.", error);
        return undefined;
    }
}

/** True when the viewport is too narrow for the side-by-side default pair. */
function isNarrowViewport(): boolean {
    return typeof window.matchMedia === "function"
        && window.matchMedia("(max-width: 640px)").matches;
}

function defaultLayout(): IJsonModel {
    // A phone-width client starts with one full-width tabset: the desktop
    // default of two chooser tabsets side by side clips the app grid at
    // 390 px, and the single tabset is the phone's normal case anyway.
    const tabsetCount = isNarrowViewport() ? 1 : 2;

    return {
        global: {tabEnablePopoutFloatIcon: true, tabEnablePopout: false, ...HOST_MODEL_ATTRIBUTES},
        borders: [],
        layout: {
            type: "row",
            weight: 100,
            children: Array.from({ length: tabsetCount }, () => ({
                type: "tabset",
                weight: 100 / tabsetCount,
                children: [
                    {
                        type: "tab",
                        // Bundled add-on key (the chooser's own title): a
                        // base-game key would not resolve until the game
                        // table loads and the raw key would be baked into
                        // the model as the tab name.
                        name: localization.t('STR_ACE_Tacphone_Host_AppChooser_Title'),
                        component: "AppChooser",
                    }
                ]
            }))
        }
    };
}

function createLayoutModel(): Model {
    const storage = getLayoutStorage();

    if (storage) {
        try {
            const savedLayout = storage.getItem(LAYOUT_STORAGE_KEY);
            if (savedLayout) {
                const parsed = parsePersistedLayout(savedLayout);
                if (parsed) {
                    // Options are available before any app is loaded, so an app's
                    // init()/first mount can read its stored configuration.
                    appOptions.load(parsed.options);
                    const model = createModelFromLayout(parsed.layout);
                    if (model)
                        return model;
                }
            }
        } catch (error) {
            console.warn("Failed to read the TacPhone layout from local storage.", error);
        }
    }

    return Model.fromJson(defaultLayout());
}

import type { NotificationTapHandler, PanelInstance, TacPhoneNotification } from '@ace-tacphone/api';
import { panelDirectory } from './Backend/PanelDirectory';
import {AppChooserPanel} from './Panels/AppChooserPanel'
import {AppErrorBoundary} from './Panels/AppErrorBoundary'
import {NotificationHost} from './Panels/NotificationHost'
import {PanelBinding} from './Panels/PanelHost'
import {TargetChooserDialog} from './Panels/TargetChooserDialog'


class App extends React.Component<{}, {loading: boolean, error: string | undefined}> {

    private model = createLayoutModel();
    private mounted = false;
    /** In-flight app load; reused so StrictMode cannot load the apps twice. */
    private loadPromise: Promise<void> | undefined;
    /** JSON of the state last written, so an unchanged model does not save again. */
    private savedStateJson: string | undefined;
    /** Pending coalesced save, if any. */
    private saveTimer: ReturnType<typeof setTimeout> | undefined;
    /** Time at which the pending save is due; used to shorten a layout save. */
    private saveDeadline: number | undefined;
    /** A layout or option change happened that has not been written yet. */
    private stateDirty = false;
    /** True while an async save is in flight; new changes wait for it. */
    private saving = false;
    /** False until the initial layout/options load finished; blocks accidental overwrites. */
    private persistenceReady = false;
    /**
     * False until the game's stored layout has been read (or confirmed absent).
     * While false a save that would reach the game re-reads it first, so a
     * failed GetLayout cannot be healed by writing the default layout over the
     * user's saved one.
     */
    private storedLayoutRead = false;
    /** Releases the app options subscription. */
    private unsubscribeOptions: (() => void) | undefined;
    /** Releases the host screen options (wake lock + fullscreen) wiring. */
    private unsubscribeScreenOptions: (() => void) | undefined;
    /** Releases the localization subscription. */
    private unsubscribeLocalization: (() => void) | undefined;

    constructor(props: {})
    {
        super(props);
        this.savedStateJson = this.buildStateJson();
        this.state = { loading: true, error: undefined };
    }

    factory = (node: TabNode) => {
        const component = node.getComponent() ?? "";
        // The tab component is the app panel id, except for the app chooser,
        // which picks an app at runtime and reports it through setApp().
        const isChooser = component === "AppChooser";
        const panelId = isChooser ? undefined : component;

        // One panel instance per mounted tab; floating popups use the same factory.
        return (
            <PanelBinding key={node.getId()} tabId={node.getId()} panelId={panelId}>
                {(panel) => isChooser
                    ? <AppChooserPanel panel={panel} node={node} model={this.model} />
                    : this.renderPanelContent(panel, node, component)}
            </PanelBinding>
        );
    }

    /** Renders one app panel with the full AppProps contract. */
    private renderPanelContent(panel: PanelInstance, node: TabNode, panelId: string): React.ReactNode {
        const host = window.TacPhone;
        const panelInfo = host.apps.knownPanels.get(panelId);

        if (!panelInfo)
            return <div>{localization.t('STR_ACE_Tacphone_Host_App_UnknownPanel')} {panelId}/{node.getName()}</div>;

        const AppComponent = panelInfo.appComponent;
        const title = host.apps.getPanelMeta(panelId)?.title ?? panelId;

        return (
            <AppErrorBoundary key={panelId} appName={title}>
                <AppComponent
                    appId={host.apps.appNameForPanel(panelId) ?? panelId}
                    panelId={panelId}
                    node={node}
                    model={this.model}
                    panel={panel}
                />
            </AppErrorBoundary>
        );
    }

    /**
     * Draws the panel icon in the tab header. The host stores the resolved icon in
     * the tab config (see PanelDirectory.setIcon), which flexlayout does not know
     * about, so the leading slot is filled here. TabNode.getIcon() still wins when
     * a layout sets the flexlayout icon attribute.
     */
    onRenderTab = (node: TabNode, renderValues: ITabRenderValues) => {
        if (renderValues.leading !== undefined && renderValues.leading !== null)
            return;

        const icon = this.tabIcon(node);
        if (icon)
            renderValues.leading = <img src={icon} alt="" style={{ width: '1em', height: '1em' }} />;
    }

    /** Icon of the panel a tab runs, as cached by the app directory. */
    private tabIcon(node: TabNode): string | undefined {
        const fromAttribute = node.getIcon();
        if (typeof fromAttribute === "string" && fromAttribute.length > 0)
            return fromAttribute;

        const config: unknown = node.getConfig();
        if (typeof config === "object" && config !== null && !Array.isArray(config)) {
            const fromConfig = (config as { icon?: unknown }).icon;
            if (typeof fromConfig === "string" && fromConfig.length > 0)
                return fromConfig;
        }

        const panelId = this.tabPanelId(node);
        if (!panelId)
            return undefined;

        try {
            return window.TacPhone.apps.getPanelMeta(panelId)?.icon;
        } catch (error) {
            console.error(`TacPhone failed to read the icon of panel "${panelId}":`, error);
            return undefined;
        }
    }

    /** App panel id of a tab: its flexlayout component, or the persisted config of a chooser tab. */
    private tabPanelId(node: TabNode): string | undefined {
        const component = node.getComponent();
        if (typeof component === "string" && component.length > 0 && component !== "AppChooser")
            return component;

        const config: unknown = node.getConfig();
        if (typeof config === "object" && config !== null && !Array.isArray(config)) {
            const panelId = (config as { panelId?: unknown }).panelId;
            if (typeof panelId === "string" && panelId.length > 0)
                return panelId;
        }

        return undefined;
    }

    /**
     * Reads the game's stored layout and applies it to `this.model`.
     *
     * Returns false only when the GetLayout request itself failed; the stored
     * state is then still unknown and a write would destroy it, so `saveState`
     * re-reads it before the first write. An answer of "" (nothing saved) or a
     * corrupt payload counts as read: the default model is the baseline from
     * now on, because there is no usable stored layout left to protect.
     */
    private readGameLayout = async (): Promise<boolean> => {
        // With working localStorage the layout is already loaded in createLayoutModel();
        // the game stores no layout of its own.
        if (getLayoutStorage())
            return true;

        let stored: unknown;
        try {
            stored = await window.TacPhone.networking.Request({a: "main", c: "GetLayout"});
        } catch (error) {
            console.warn("Failed to request the TacPhone layout from the game.", error);
            return false;
        }

        try {
            // The game stores the layout gzipped and base64-encoded; an empty string
            // means nothing was saved yet. An older game may answer with the JSON
            // text or an object, which parsePersistedLayout still accepts.
            if (typeof stored === "string" && stored.length === 0)
                return true;

            const json = typeof stored === "string"
                ? await decompressFromBase64(stored)
                : stored;

            const parsed = parsePersistedLayout(json);
            if (!parsed)
                return true;

            appOptions.load(parsed.options);

            const model = createModelFromLayout(parsed.layout);
            if (!model)
                return true;

            // The layout from the game replaces the current model; the directory
            // must follow it or it reports stale rects.
            this.model = model;
            panelDirectory.attach(this.model);
            this.savedStateJson = this.buildStateJson();
            return true;
        } catch (error) {
            console.warn("Failed to read the TacPhone layout from the game.", error);
            return true;
        }
    }

    /** Current saved state: the flexlayout model plus every option override. */
    private buildStateJson(): string {
        const layout = this.model.toJson() as IJsonModel & Record<string, unknown>;

        return JSON.stringify({
            ...layout,
            options: appOptions.toJson(),
        });
    }

    /**
     * Marks the saved state dirty and schedules one write. A shorter request
     * (an option change) replaces a longer pending layout save.
     */
    private scheduleSave(delay: number): void {
        this.stateDirty = true;

        if (!this.persistenceReady)
            return;

        const deadline = Date.now() + delay;
        if (this.saveTimer !== undefined) {
            if (this.saveDeadline !== undefined && this.saveDeadline <= deadline)
                return;

            clearTimeout(this.saveTimer);
        }

        this.saveDeadline = deadline;
        this.saveTimer = setTimeout(() => {
            this.saveTimer = undefined;
            this.saveDeadline = undefined;
            void this.saveState();
        }, delay);
    }

    private onLayoutChanged = () => {
        this.scheduleSave(LAYOUT_SAVE_INTERVAL_MS);
    }

    /**
     * Writes the current state once: plain JSON to localStorage when the browser
     * has it, otherwise gzipped + base64 through the game's `main` app.
     */
    private saveState = async (): Promise<void> => {
        if (!this.persistenceReady || !this.stateDirty || this.saving)
            return;

        this.saving = true;
        this.stateDirty = false;
        let deferred = false;

        try {
            const storage = getLayoutStorage();

            // A write that would reach the game must not run before the game's
            // stored layout has been read: a failed GetLayout at startup must
            // not be healed by writing the default layout over the user's saved
            // one. The re-read applies the stored layout when it succeeds.
            if (!storage && !this.storedLayoutRead) {
                if (!await this.readGameLayout()) {
                    // Still unreadable; keep the change pending for the next
                    // change or the pagehide flush instead of retrying in a
                    // tight loop.
                    this.stateDirty = true;
                    deferred = true;
                    return;
                }
                this.storedLayoutRead = true;

                // The re-read may have replaced the model with the stored layout.
                if (this.mounted)
                    this.forceUpdate();
            }

            const json = this.buildStateJson();
            if (json === this.savedStateJson)
                return;

            this.savedStateJson = json;

            if (storage) {
                try {
                    storage.setItem(LAYOUT_STORAGE_KEY, json);
                    return;
                } catch (error) {
                    console.warn("Failed to save the TacPhone layout to local storage.", error);

                    // Do not fall through to the game: the load path reads
                    // localStorage whenever it is available, so a game-side
                    // copy would diverge from it and never be restored. Reset
                    // the last-written state so the next change retries.
                    this.savedStateJson = undefined;
                    return;
                }
            }

            try {
                const layout = await compressAndToBase64(json);
                await window.TacPhone.networking.Request({a: "main", c: "SaveLayout", layout});
            } catch (error) {
                // Retry on the next change instead of silently dropping the state.
                this.savedStateJson = undefined;
                console.warn("Failed to send the TacPhone layout to the game.", error);
            }
        } finally {
            this.saving = false;

            // A change made while the save was in flight gets its own write; a
            // deferred one (layout still unreadable) waits for the next change.
            if (!deferred && this.stateDirty)
                this.scheduleSave(OPTIONS_SAVE_INTERVAL_MS);
        }
    }

    /**
     * Flushes a change that is still waiting for the save window. Also gives a
     * deferred change (its write waited for the stored layout to become
     * readable) one last try at page shutdown.
     */
    private flushPendingSave = (): void => {
        if (this.saveTimer !== undefined) {
            clearTimeout(this.saveTimer);
            this.saveTimer = undefined;
            this.saveDeadline = undefined;
        } else if (!this.stateDirty) {
            return;
        }

        void this.saveState();
    }

    private handlePageHide = (): void => {
        this.flushPendingSave();
    }

    onRenderTabSet = (node: TabSetNode | BorderNode, renderValues: ITabSetRenderValues) => {
        if (node instanceof TabSetNode) {
            renderValues.stickyButtons.push(
                <button
                    key="Add"
                    title={localization.t('STR_ACE_Tacphone_Host_Tab_Add')}
                    className="flexlayout__tab_toolbar_button"
                    onClick={() => {
                        this.model.doAction(Actions.addTab({
                            component: "AppChooser",
                            name: localization.t('STR_ACE_Tacphone_Host_App_AddedTab')
                        }, node.getId(), DockLocation.CENTER, -1, true));
                    }}
                ><Icon name="add" size={16} /></button>);
        }
    }

    /**
     * Runs a notification tap callback and logs whatever it throws or rejects:
     * one broken action must not break the host UI.
     */
    private runTapHandler = (handler: NotificationTapHandler, notification: TacPhoneNotification): void => {
        try {
            const result: unknown = handler(notification);

            if (result !== null && result !== undefined && typeof (result as { then?: unknown }).then === "function") {
                Promise.resolve(result).catch(error => {
                    console.error("TacPhone notification action failed:", error);
                });
            }
        } catch (error) {
            console.error("TacPhone notification action failed:", error);
        }
    }

    /**
     * Runs the tap action of a notification. NotificationHost dismisses the
     * notification afterwards, so this only resolves the action.
     */
    private onNotificationActivate = (notification: TacPhoneNotification): void => {
        if (typeof notification.action === "function")
            this.runTapHandler(notification.action, notification);
    }

    private loadApps = async () => {
        // StrictMode mounts, unmounts and remounts the host in development: reuse
        // the in-flight load instead of asking the game for the app list twice.
        if (this.loadPromise)
            return this.loadPromise;

        this.loadPromise = this.runLoadApps();
        return this.loadPromise;
    }

    private runLoadApps = async () => {
        this.setState({ loading: true, error: undefined });

        try {
            const host = GetTacPhoneHost();
            await host.networking.WhenReady();

            // Load the add-on stringtable before any UI asks for text. Never
            // rejects: a failed load keeps the bundled table and enables the
            // on-demand lookups.
            await host.localization.whenReady();

            // Base-game keys used by the host are not bundled; ask for them in
            // one batch before the panels render.
            await host.localization.load(HOST_BASE_GAME_STRINGS);

            const [storedLayoutRead] = await Promise.all([
                this.readGameLayout(),
                host.gameInfo.whenReady()
            ]);

            // Remember the state that was actually loaded, before apps run their
            // init(). An init() that changes an option then becomes a real change
            // to save instead of being mistaken for already persisted data.
            this.savedStateJson = this.buildStateJson();

            // Load apps only after the global game info is available, so every
            // app's init() can rely on window.TacPhone.gameInfo.get().
            await host.apps.LoadAvailableApps();

            this.persistenceReady = true;
            // A failed GetLayout leaves the stored state unknown; the first save
            // re-reads it before it may write (see saveState).
            this.storedLayoutRead = storedLayoutRead;

            // Changes made while loading (an app init() migration, for example)
            // are now safe to persist.
            if (this.stateDirty)
                this.scheduleSave(OPTIONS_SAVE_INTERVAL_MS);

            if (this.mounted)
                this.setState({ loading: false, error: undefined });
        } catch (error) {
            console.error("Failed to load TacPhone apps:", error);

            if (this.mounted)
                this.setState({ loading: false, error: errorMessage(error) });
        } finally {
            // A finished load may be retried from the error screen.
            this.loadPromise = undefined;
        }
    }

    componentDidMount(): void {
        this.mounted = true;
        // Attach before the layout renders so the panel directory is populated
        // as soon as the loading screen disappears. attach() is idempotent, so a
        // StrictMode remount does not add a second listener.
        panelDirectory.attach(this.model);

        // Option values are part of the saved layout envelope. The subscription is
        // page-scoped; StrictMode removes and re-adds it with the host lifecycle.
        this.unsubscribeOptions = appOptions.onDidChange(() => {
            this.scheduleSave(OPTIONS_SAVE_INTERVAL_MS);
        });

        // Host screen options (wake lock + fullscreen, for the external-browser
        // path): registers the schema, applies the saved values and keeps the
        // display state in step with the options. A no-op in-game.
        this.unsubscribeScreenOptions = installHostScreenOptions();

        // Strings may arrive after the first render (on-demand lookups, app
        // stringtables); re-render so text that was still a key is replaced.
        this.unsubscribeLocalization = localization.onDidChange(() => {
            if (!this.mounted)
                return;

            // Panel titles are cached at registration; a title that was still a
            // raw key becomes readable when its translation arrives.
            appDirectory.refreshPanelTitles();
            this.forceUpdate();
        });

        window.addEventListener('pagehide', this.handlePageHide);

        void this.loadApps();
    }

    componentWillUnmount(): void {
        this.mounted = false;
        panelDirectory.detach();
        window.removeEventListener('pagehide', this.handlePageHide);

        if (this.unsubscribeOptions) {
            this.unsubscribeOptions();
            this.unsubscribeOptions = undefined;
        }

        if (this.unsubscribeScreenOptions) {
            this.unsubscribeScreenOptions();
            this.unsubscribeScreenOptions = undefined;
        }

        if (this.unsubscribeLocalization) {
            this.unsubscribeLocalization();
            this.unsubscribeLocalization = undefined;
        }

        this.flushPendingSave();
    }

    render() {
        if (this.state.loading)
            return <BootScreen />;

        if (this.state.error)
            return <FatalScreen error={this.state.error} onRetry={() => void this.loadApps()} />;

        return (
            <>
            {/* The game frame supplies the bezel; the page is flush and fixed to
                the viewport rather than a viewport-unit height so mobile Chrome cannot scroll. */}
            <div className={shell.root}>
                <StatusBar />
                <div className={shell.layoutSlot}>
                    <Layout
                        model={this.model}
                        factory={this.factory} 

                        onRenderTab={this.onRenderTab}
                        onRenderTabSet={this.onRenderTabSet}
                        onModelChange={this.onLayoutChanged}
                        realtimeResize={true}
                        supportsPopout={false}
                        />
                </div>
            </div>
            {/* Installs the inter-app "ask" target chooser; overlays the whole phone. */}
            <TargetChooserDialog />
            {/* Notification banners are a fixed overlay too, so they sit outside the layout. */}
            <NotificationHost onActivate={this.onNotificationActivate} />
            </>
        )
    }

}

export default App
