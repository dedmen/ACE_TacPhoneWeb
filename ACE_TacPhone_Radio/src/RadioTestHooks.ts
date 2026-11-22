// Debug-only hooks for the Radio browser test suite.
//
// The panel state and the PTT machine are not visible from the DOM alone, so
// the mounted RadioApp registers a probe and the hook exposes it on the page.
// The hook is installed only in the Vite dev server or when the game reports
// debug mode; release pages do not have it.
//
// `window.__TACPHONE_RADIO_TEST__` (PLAN_RADIO.md §9.4):
//   getSnapshot()  - the latest RadioSnapshot, or null before the first reply
//   getPttState()  - the PTT view state of the mounted panel
//   sendKey(event) - drive the PTT machine ('press' | 'release' | 'latch' | 'stop')
//   setOption(key, value) - write one option of this app

import type { RadioPttState } from './RadioState';
import type { RadioSnapshot } from './api';
import { RADIO_APP } from './RadioOptions';

/** What the mounted RadioApp hands to the test hook. */
export interface RadioTestProbe {
    getSnapshot(): RadioSnapshot | null;
    getPttState(): RadioPttState;
    /** Drives the PTT machine; the panel's radio is the transmission target. */
    sendKey(event: 'press' | 'release' | 'latch' | 'stop'): void;
}

/** The hook as the browser tests see it. */
export interface RadioTestHooks {
    getSnapshot(): RadioSnapshot | null;
    getPttState(): RadioPttState;
    sendKey(event: 'press' | 'release' | 'latch' | 'stop'): void;
    setOption(key: string, value: unknown): void;
}

declare global {
    interface Window {
        /** Present only in debug builds. */
        __TACPHONE_RADIO_TEST__?: RadioTestHooks;
    }
}

let debugProbe: RadioTestProbe | null = null;

/** Registers the mounted RadioApp for the browser tests. */
export function registerRadioTestProbe(probe: RadioTestProbe): void {
    debugProbe = probe;
}

/** Clears the registration only when `probe` is still the current one. */
export function unregisterRadioTestProbe(probe: RadioTestProbe): void {
    if (debugProbe === probe) {
        debugProbe = null;
    }
}

function install(): void {
    if (window.__TACPHONE_RADIO_TEST__) {
        return;
    }

    window.__TACPHONE_RADIO_TEST__ = {
        getSnapshot: () => debugProbe?.getSnapshot() ?? null,
        getPttState: () => debugProbe?.getPttState() ?? { status: 'idle' },
        sendKey: (event) => debugProbe?.sendKey(event),
        setOption: (key, value) => {
            window.TacPhone.options.set(RADIO_APP, key, value);
        },
    };
}

export function installRadioTestHooks(): void {
    if (window.__TACPHONE_RADIO_TEST__) {
        return;
    }

    if (import.meta.env.DEV) {
        install();
        return;
    }

    // The game-side debug flag is the released-build equivalent of a debug web
    // build; it is false for normal players.
    window.TacPhone.gameInfo.whenReady()
        .then((info) => {
            if (info.debug) {
                install();
            }
        })
        .catch(() => {
            // No game info means no debug hook; nothing to do.
        });
}
