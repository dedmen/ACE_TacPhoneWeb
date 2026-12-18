// Host screen mode for the external-browser path: keep the mobile screen
// awake (Web Wake Lock API) and a fullscreen toggle. Both are registered as
// host options (the Options panel, app "main") and are installed by App.tsx.
//
// The sandboxed in-game browser is expected to be one of the unsupported
// cases: every API is feature-detected, every rejection is caught, and
// nothing in this module can throw into the host UI or block a render.

import { appOptions } from "./AppOptions";
import { localization } from "./Localization";
import { t } from "./i18n";

/** Option keys of the host screen options (registered under app "main"). */
export const SCREEN_OPTION_KEYS = {
    keepScreenAwake: "keepScreenAwake",
    fullscreen: "fullscreen",
} as const;

/**
 * The screen options live under the built-in `main` app, not the
 * `ACE_TacPhone_Host` registry name: `register()` replaces the whole schema
 * of one app, so every host-owned group needs its own name (the audio options
 * take `ACE_TacPhone_Host`, the display options take `main`).
 */
const MAIN_APP = "main";

type WakeLockSentinel = {
    type: "screen";
    released: Promise<void>;
    release(): Promise<void>;
    addEventListener?(type: "release", listener: () => void): void;
};

type NavigatorWithWakeLock = Navigator & {
    wakeLock?: {
        request(type: "screen"): Promise<WakeLockSentinel>;
    };
};

/**
 * Holds the page's screen wake lock while `enabled` and the document is
 * visible. The lock is released when the page hides or the option turns off,
 * and re-acquired when the page becomes visible again. Browsers drop the lock
 * on their own when the screen turns off; the sentinel's `release` event
 * clears the stale one and re-syncs.
 *
 * Unsupported (the in-game sandbox has no `navigator.wakeLock`) or a rejected
 * request stays silently off.
 */
class ScreenWakeLock {
    private enabled = false;
    private sentinel: WakeLockSentinel | undefined;
    /** One request at a time; a second sync() reuses it instead of leaking a lock. */
    private inFlight: Promise<void> | undefined;
    private listenerInstalled = false;

    setEnabled(enabled: boolean): void {
        this.enabled = enabled;
        this.sync();
    }

    private onVisibilityChange = (): void => {
        this.sync();
    };

    private onReleased = (released: WakeLockSentinel): void => {
        // Only the sentinel that is still ours matters; a newer one has
        // already replaced it (or the page turned the option off).
        if (this.sentinel !== released)
            return;

        this.sentinel = undefined;
        this.sync();
    };

    private sync(): void {
        try {
            if (!this.listenerInstalled && typeof document !== "undefined") {
                document.addEventListener("visibilitychange", this.onVisibilityChange);
                this.listenerInstalled = true;
            }

            const wanted = this.enabled
                && typeof document !== "undefined"
                && document.visibilityState === "visible";

            if (wanted)
                void this.acquire();
            else
                this.release();
        } catch (error) {
            console.warn("TacPhone screen wake lock failed:", error);
        }
    }

    private acquire(): Promise<void> {
        if (this.sentinel)
            return Promise.resolve();

        const wakeLock = (navigator as NavigatorWithWakeLock | undefined)?.wakeLock;
        if (!wakeLock)
            return Promise.resolve();

        // Two syncs before the first request settles (a setEnabled plus a
        // visibilitychange in the same tick) must share one request: a second
        // would store its own sentinel and leak the first one, which its
        // release listener then pins for the page's life.
        this.inFlight ??= this.requestLock(wakeLock).finally(() => {
            this.inFlight = undefined;
        });

        return this.inFlight;
    }

    private async requestLock(wakeLock: NonNullable<NavigatorWithWakeLock["wakeLock"]>): Promise<void> {
        try {
            const sentinel = await wakeLock.request("screen");

            // The page may have hidden or the option been switched off while
            // the request was in flight: drop the fresh lock instead of keeping it.
            if (!this.enabled || document.visibilityState !== "visible") {
                this.releaseSentinel(sentinel);
                return;
            }

            this.sentinel = sentinel;
            sentinel.addEventListener?.("release", () => this.onReleased(sentinel));
        } catch {
            // Rejected or unsupported; stay off.
        }
    }

    private release(): void {
        this.releaseSentinel(this.sentinel);
        this.sentinel = undefined;
    }

    private releaseSentinel(sentinel: WakeLockSentinel | undefined): void {
        if (!sentinel)
            return;

        try {
            void sentinel.release().catch(() => undefined);
        } catch {
            // Already released or broken; ignore.
        }
    }
}

/** The page's one wake lock, page-scoped like the rest of the host state. */
const screenWakeLock = new ScreenWakeLock();

/**
 * Enters or exits document fullscreen. Feature-detected and caught: the
 * in-game sandbox has no `requestFullscreen` (or rejects it), so the option
 * simply stays off there. A page-load restore without a user gesture is
 * rejected by the browser and stays off until the user toggles the option.
 */
function setPageFullscreen(enabled: boolean): void {
    try {
        const root = document.documentElement;

        if (enabled) {
            if (document.fullscreenElement || typeof root.requestFullscreen !== "function")
                return;

            void root.requestFullscreen().catch(() => undefined);
        } else if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
            void document.exitFullscreen().catch(() => undefined);
        }
    } catch (error) {
        console.warn("TacPhone fullscreen failed:", error);
    }
}

/**
 * Registers (or replaces) the host screen option schema. Called on install
 * and re-called when the string table changes, so option labels resolve once
 * the strings arrive; the host keeps the values the user already chose.
 */
function registerHostScreenOptions(): void {
    appOptions.register({
        app: MAIN_APP,
        title: t("STR_ACE_Tacphone_Options_HostTitle"),
        options: [
            {
                key: SCREEN_OPTION_KEYS.keepScreenAwake,
                label: t("STR_ACE_Tacphone_Options_KeepScreenAwake"),
                type: "boolean",
                default: true,
            },
            {
                key: SCREEN_OPTION_KEYS.fullscreen,
                label: t("STR_A3_OPTIONS_DM_FULLSCREEN"),
                type: "boolean",
                default: false,
            },
        ],
    });
}

/** Applies the stored option values to the wake lock and fullscreen state. */
function applyScreenOptions(): void {
    try {
        screenWakeLock.setEnabled(
            appOptions.get<boolean>(MAIN_APP, SCREEN_OPTION_KEYS.keepScreenAwake) === true,
        );
        setPageFullscreen(
            appOptions.get<boolean>(MAIN_APP, SCREEN_OPTION_KEYS.fullscreen) === true,
        );
    } catch (error) {
        console.warn("TacPhone failed to apply the screen options:", error);
    }
}

/**
 * Wires the host screen options into the host: registers the schema, applies
 * the current values (a saved option takes effect on page load) and keeps
 * the wake lock and fullscreen in step with the options. Returns the
 * disposer; StrictMode-safe (registration replaces, apply is idempotent).
 */
export function installHostScreenOptions(): () => void {
    registerHostScreenOptions();
    applyScreenOptions();

    const unsubscribeOptions = appOptions.onDidChange(change => {
        if (change.app !== MAIN_APP)
            return;

        applyScreenOptions();
    });

    const unsubscribeLocalization = localization.onDidChange(() => {
        // Labels are `t()` lookups resolved when the schema is built; a table
        // change re-registers with the readable text.
        registerHostScreenOptions();
    });

    return () => {
        unsubscribeOptions();
        unsubscribeLocalization();
    };
}
