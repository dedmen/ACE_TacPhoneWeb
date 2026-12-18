// Status strip: the only chrome the web layer draws above the flexlayout.
//
// 24 px (28 px coarse pointer) tall, one line. Left: wordmark plus localized
// task line. Right: transport LED and the mission clock. It is status only and
// never becomes a second toolbar.
//
// The clock shows the mission's own time, never the machine's: the game
// pushes `Host.Date` on every in-game minute change and every connection
// fetches the current value once through `main/GetDate`. Until the first
// value arrives it reads "--:--".
//
// Hidden below STATUS_BAR_MIN_HEIGHT px of viewport height: on the HUD the
// phone frame is small (461x214) and the strip would eat a whole row of app
// space. Re-evaluated on window resize, so docking the phone larger brings it
// back.

import React from "react";
import type { JSX } from "react";
import { t } from "../Backend/i18n";
import { getMissionDate, setMissionDate, subscribeMissionDate, type MissionDate } from "./missionDate";
import styles from "../theme/shell.module.css";

function formatClock(date: MissionDate): string {
    const hours = String(date[3]).padStart(2, "0");
    const minutes = String(date[4]).padStart(2, "0");
    return `${hours}:${minutes}`;
}

/** Viewport height below which the strip is hidden to give the app the row. */
const STATUS_BAR_MIN_HEIGHT = 600;

/**
 * Current transport state before the effect can subscribe: both transports
 * call a new connection listener synchronously with the current state, so a
 * one-shot subscription reads it without a flash of the wrong LED. The
 * subscription is dropped again right away; the effect below owns the live one.
 */
function initialConnected(): boolean {
    try {
        let state: boolean | undefined;
        const unsubscribe = window.TacPhone?.networking?.OnConnectionChange((connected) => {
            state = connected;
        });
        unsubscribe?.();
        return state ?? true;
    } catch (error) {
        console.warn("TacPhone status bar could not read the transport state.", error);
        return false;
    }
}

/**
 * Asks the game for the current mission date. Runs on every connection (the
 * listener fires synchronously with the current state), so a page that loads
 * while already connected and a reconnect both get a fresh value.
 */
function requestMissionDate(): void {
    window.TacPhone?.networking?.Request({ a: "main", c: "GetDate" })
        .then((result: unknown) => {
            if (Array.isArray(result) && result.length >= 5 && result.slice(0, 5).every((value) => typeof value === "number"))
                setMissionDate(result as MissionDate);
        })
        .catch(() => {
            // No game behind this page, or the request failed: keep showing
            // the last known date instead of inventing one.
        });
}

/** Host status strip with link state and mission clock; hidden on short viewports. */
export function StatusBar(): JSX.Element | null {
    const [visible, setVisible] = React.useState(() => window.innerHeight >= STATUS_BAR_MIN_HEIGHT);
    const [connected, setConnected] = React.useState(initialConnected);
    const date = React.useSyncExternalStore(subscribeMissionDate, getMissionDate, getMissionDate);

    React.useEffect(() => {
        const onResize = () => setVisible(window.innerHeight >= STATUS_BAR_MIN_HEIGHT);
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, []);

    React.useEffect(() => {
        let unsubscribe: (() => void) | undefined;

        try {
            unsubscribe = window.TacPhone?.networking?.OnConnectionChange((isConnected) => {
                setConnected(isConnected);

                if (isConnected)
                    requestMissionDate();
            });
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
            <time className={styles.clock}>{date ? formatClock(date) : "--:--"}</time>
        </div>
    );
}