// Boot screen shown while the host connects and loads apps.

import type { JSX } from "react";
import { StatusBar } from "./StatusBar";
import styles from "../theme/shell.module.css";

/** Full-screen loading state using the same shell as the terminal. */
export function BootScreen(): JSX.Element {
    return (
        <div className={styles.root}>
            <StatusBar />
            <div className={styles.layoutSlot} style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
                <svg className={styles.bootSpinner} viewBox="0 0 48 48" role="status">
                    <circle cx="24" cy="24" r="20" fill="none" strokeWidth="4" pathLength="100" className={styles.bootSpinnerTrack} />
                    <circle cx="24" cy="24" r="20" fill="none" strokeWidth="4" pathLength="100" strokeDasharray="25 75" strokeLinecap="round" className={styles.bootSpinnerArc} />
                </svg>
            </div>
        </div>
    );
}
