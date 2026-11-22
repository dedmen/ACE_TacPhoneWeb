// Fatal boot screen: the host could not load its apps.

import type { JSX } from "react";
import { t } from "../Backend/i18n";
import { Button } from "../Components/ui/controls";
import { Notice } from "../Components/ui/surfaces";
import { StatusBar } from "./StatusBar";
import styles from "../theme/shell.module.css";

interface FatalScreenProps {
    error: string;
    onRetry: () => void;
}

/** Full-screen error state with the original error text and a retry action. */
export function FatalScreen({ error, onRetry }: FatalScreenProps): JSX.Element {
    return (
        <div className={styles.root}>
            <StatusBar />
            <div className={styles.layoutSlot} style={{ padding: 24, overflowY: "auto" }}>
                <h1 style={{ fontSize: 17, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 12 }}>
                    {t("STR_ACE_Tacphone_Host_App_LoadFailedTitle")}
                </h1>
                <Notice tone="danger">
                    <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "var(--tp-font-data)", fontSize: 11 }}>
                        {error}
                    </pre>
                </Notice>
                <div style={{ marginTop: 16 }}>
                    <Button variant="primary" onClick={onRetry}>
                        {t("STR_ACE_Tacphone_Common_Retry")}
                    </Button>
                </div>
            </div>
        </div>
    );
}
