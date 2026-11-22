// Status strip: the only chrome the web layer draws above the flexlayout.
//
// 24 px (28 px coarse pointer) tall, one line. Left: wordmark plus localized
// task line. Right: transport LED and a 24-hour clock. It is status only and
// never becomes a second toolbar.
//
// Hidden below STATUS_BAR_MIN_HEIGHT px of viewport height: on the HUD the
// phone frame is small (461x214) and the strip would eat a whole row of app
// space. Re-evaluated on window resize, so docking the phone larger brings it
// back.

import React from "react";
import type { JSX } from "react";
import { t } from "../Backend/i18n";
import styles from "../theme/shell.module.css";

function formatClock(date: Date): string {
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `${hours}:${minutes}`;
}

/** Viewport height below which the strip is hidden to give the app the row. */
const STATUS_BAR_MIN_HEIGHT = 600;

/**
 * Current transport state before the effect can subscribe: both transports
 * call a new connection listener synchronously with the current state, so a
 * one-shot subscription reads it without a flash of the wrong LED.
 */
function initialConnected(): boolean {
    try {
        let state: boolean | undefined;
        window.TacPhone?.networking?.OnConnectionChange((connected) => {
            state = connected;
        })?.();
        return state ?? true;
    } catch (error) {
        console.warn("TacPhone status bar could not read the transport state.", error);
        return false;
    }
}

/** Host status strip with link state and clock; hidden on short viewports. */
export function StatusBar(): JSX.Element | null {
    const [visible, setVisible] = React.useState(() => window.innerHeight >= STATUS_BAR_MIN_HEIGHT);
    const [now, setNow] = React.useState(() => new Date());
    const [connected, setConnected] = React.useState(initialConnected);

    React.useEffect(() => {
        const onResize = () => setVisible(window.innerHeight >= STATUS_BAR_MIN_HEIGHT);
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, []);

    React.useEffect(() => {
        if (!visible)
            return;
        const timer = window.setInterval(() => setNow(new Date()), 15_000);
        return () => window.clearInterval(timer);
    }, [visible]);

    React.useEffect(() => {
        let unsubscribe: (() => void) | undefined;

        try {
            unsubscribe = window.TacPhone?.networking?.OnConnectionChange(setConnected);
        } catch (error) {
            console.warn("TacPhone status bar could not subscribe to the transport.", error);
            // No live state to fall back to: show the link as down, not up.
            setConnected(false);
        }

        return () => unsubscribe?.();
    }, []);

    if (!visible)
        return null;

    return (
        <div className={styles.statusBar} data-testid="host-status-bar">
            <span className={styles.wordmark}>TAC-PHONE</span>
            <span className={styles.subtitle}>{t("STR_ACE_Tacphone_Host_Status_FieldTerminal")}</span>
            <span className={styles.spacer} />
            <span className={styles.link}>
                <span
                    className={`${styles.led} ${connected ? styles.ledOnline : styles.ledOffline}`}
                    aria-hidden="true"
                />
                <span>{connected ? t("STR_ACE_Tacphone_Host_Status_Link") : t("STR_ACE_Tacphone_Host_Status_NoLink")}</span>
            </span>
            <time className={styles.clock} dateTime={now.toISOString()}>{formatClock(now)}</time>
        </div>
    );
}
