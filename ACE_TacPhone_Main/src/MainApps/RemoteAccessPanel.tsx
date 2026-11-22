import React from "react";
import type { AppProps } from "@ace-tacphone/api";
import { IsArma } from "../Backend/Networking";
import { appDirectory } from "../Backend/AppDirectory";
import { sharedModules } from "../Backend/SharedModules";
import { t } from "../Backend/i18n";

type RemotePeer = {
    id: string;
    label: string;
    via: string;
    connectedAt: string;
    firstSeenAt: string;
};

type RemoteShare = {
    url: string;
    key: string;
    expiresIn: number;
};

type RemoteStatus = {
    ok: boolean;
    state?: "idle" | "connecting" | "online" | "error";
    hostId?: string;
    webBase?: string;
    error?: string;
    code?: string;
    codeExpiresIn?: number;
    codeTtl?: number;
    share?: RemoteShare | null;
    peers?: RemotePeer[];
};

const TTL_OPTIONS = [
    { key: 'str_3den_attributes_preferencessavegame_min15_text', seconds: 900 },
    { key: 'str_3den_attributes_preferencessavegame_min60_text', seconds: 3600 },
    { key: 'STR_ACE_Tacphone_RemoteAccess_Ttl_4hours', seconds: 14400 },
    { key: 'STR_ACE_Tacphone_RemoteAccess_Ttl_8hours', seconds: 28800 },
    { key: 'STR_ACE_Tacphone_RemoteAccess_Ttl_24hours', seconds: 86400 },
];

/**
 * 1 s poll ticks between `Status` round-trips while the relay is idle. The
 * relay normally only leaves "idle" through this panel, so a slow check is
 * enough to notice an externally started session.
 */
const IDLE_STATUS_POLL_TICKS = 5;

async function remoteCall(command: string, extra: object = {}): Promise<RemoteStatus> {
    // Start initializes the relay connection, so the file manifest is pulled at
    // that moment and travels with the request. No extra game round-trip.
    const payload = command === "Start"
        ? { ...extra, files: appDirectory.getFileManifest() }
        : extra;

    return await window.TacPhone.networking.Request({
        a: "main",
        c: `RemoteAccess.${command}`,
        ...payload,
    }) as RemoteStatus;
}

function formatTime(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function remaining(seconds: number): string {
    if (seconds <= 0) return t('STR_ACE_Tacphone_Common_Expired');
    const minutes = Math.floor(seconds / 60);
    if (minutes < 1) return `${seconds}s`;
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${minutes % 60}m`;
}

const styles = {
    panel: {
        height: "100%",
        overflow: "auto",
        padding: 12,
        boxSizing: "border-box",
        backgroundColor: "var(--tp-bg)",
        color: "var(--tp-text)",
        fontFamily: "var(--tp-font-ui)",
        fontSize: 13,
    } as React.CSSProperties,
    section: {
        marginBottom: 16,
        padding: 12,
        border: "1px solid var(--tp-line)",
        borderRadius: 2,
        backgroundColor: "var(--tp-panel)",
    } as React.CSSProperties,
    header: {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        marginBottom: 10,
    } as React.CSSProperties,
    title: { margin: 0, fontSize: 15 } as React.CSSProperties,
    badge: { padding: "2px 8px", borderRadius: 2, fontSize: 11 } as React.CSSProperties,
    code: {
        fontFamily: "var(--tp-font-data)",
        fontSize: 26,
        letterSpacing: 2,
        padding: "10px 0",
    } as React.CSSProperties,
    link: {
        width: "100%",
        padding: "8px 10px",
        marginBottom: 8,
        border: "1px solid var(--tp-line)",
        borderRadius: 2,
        backgroundColor: "var(--tp-inset)",
        color: "var(--tp-text-muted)",
        fontFamily: "var(--tp-font-data)",
        fontSize: 11,
        boxSizing: "border-box",
    } as React.CSSProperties,
    row: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" } as React.CSSProperties,
    button: {
        padding: "7px 12px",
        border: "1px solid var(--tp-line)",
        borderRadius: 2,
        backgroundColor: "var(--tp-surface)",
        color: "var(--tp-text)",
        cursor: "pointer",
        fontSize: 12,
    } as React.CSSProperties,
    primary: {
        padding: "7px 12px",
        border: "1px solid var(--tp-accent-strong)",
        borderRadius: 2,
        backgroundColor: "var(--tp-accent)",
        color: "var(--tp-on-accent)",
        cursor: "pointer",
        fontSize: 12,
    } as React.CSSProperties,
    select: {
        padding: "7px 8px",
        border: "1px solid var(--tp-line)",
        borderRadius: 2,
        backgroundColor: "var(--tp-panel)",
        color: "var(--tp-text)",
        fontSize: 12,
    } as React.CSSProperties,
    copied: { borderColor: "var(--tp-ok)", color: "var(--tp-ok)" } as React.CSSProperties,
    hint: { margin: "8px 0 0", color: "var(--tp-text-muted)", lineHeight: 1.45 } as React.CSSProperties,
    warning: { margin: "8px 0 0", color: "var(--tp-warn)", lineHeight: 1.45 } as React.CSSProperties,
    error: { margin: "8px 0 0", color: "var(--tp-danger-text)", lineHeight: 1.45 } as React.CSSProperties,
    peer: {
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 8,
        padding: "6px 0",
        borderBottom: "1px solid var(--tp-line)",
    } as React.CSSProperties,
    qr: {
        backgroundColor: "#fff",
        padding: 8,
        borderRadius: 2,
        width: 240,
        maxWidth: "100%",
        aspectRatio: "1 / 1",
        boxSizing: "border-box",
        marginTop: 10,
    } as React.CSSProperties,
    progressTrack: {
        height: 8,
        marginTop: 8,
        backgroundColor: "var(--tp-surface)",
        borderRadius: 2,
        overflow: "hidden",
    } as React.CSSProperties,
    progressFill: {
        height: "100%",
        borderRadius: 2,
        transition: "width 1s linear, background-color 0.3s",
    } as React.CSSProperties,
    countdown: { margin: "4px 0 0", color: "var(--tp-text-muted)", fontSize: 11 } as React.CSSProperties,
};

function QrCode({ text }: { text: string }): React.ReactElement | null {
    const svg = React.useMemo(() => {
        const lib = sharedModules.get("qrcode-generator") as
            | ((typeNumber: number, errorCorrectionLevel: string) => any)
            | undefined;
        if (!lib || !text) return "";

        try {
            const qr = lib(0, "M");
            qr.addData(text);
            qr.make();
            return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
        } catch (error) {
            console.error("Could not render the pairing QR code:", error);
            return "";
        }
    }, [text]);

    if (!svg) return null;

    return (
        <div
            style={styles.qr}
            dangerouslySetInnerHTML={{
                __html: svg.replace("<svg ", '<svg style="display:block;width:100%;height:100%" '),
            }}
        />
    );
}

export function RemoteAccessPanel(props: AppProps): React.ReactElement {
    if (!IsArma()) {
        return (
            <div style={styles.panel}>
                <h2 style={styles.title}>{t('STR_ACE_Tacphone_RemoteAccess_PanelTitle')}</h2>
                <p style={styles.hint}>{t('STR_ACE_Tacphone_RemoteAccess_OpenInGameHint')}</p>
            </div>
        );
    }

    return <RemoteAccessPanelInner {...props} />;
}

function RemoteAccessPanelInner(props: AppProps): React.ReactElement {
    const [status, setStatus] = React.useState<RemoteStatus | null>(null);
    const [ttl, setTtl] = React.useState(3600);
    const [error, setError] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const [copied, setCopied] = React.useState<string | null>(null);
    const copyTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

    // The poll interval must not re-run on every status change, so it reads
    // the latest state through this mirror (updated in an effect, not during
    // render).
    const statusRef = React.useRef<RemoteStatus | null>(null);

    React.useEffect(() => {
        statusRef.current = status;
    });

    React.useEffect(() => () => {
        if (copyTimer.current) clearTimeout(copyTimer.current);
    }, []);

    const refresh = React.useCallback(async () => {
        try {
            const next = await remoteCall("Status");
            setStatus(next);
            if (next.ok !== false) setError("");
        } catch (requestError) {
            setError(String(requestError));
        }
    }, []);

    React.useEffect(() => {
        let mounted = true;
        let idleTicks = 0;

        // Opening the panel starts the relay connection for this session.
        void (async () => {
            try {
                const started = await remoteCall("Start");
                if (mounted) setStatus(started);
            } catch (startError) {
                if (mounted) setError(String(startError));
            }
        })();

        const timer = setInterval(() => {
            if (!mounted)
                return;

            // A hidden document is not looking at the panel, and a background
            // tab of a tabset stays mounted but is display:none; skip the
            // per-second game round-trip in both cases.
            if (document.visibilityState === "hidden")
                return;

            let visible = true;
            try {
                visible = props.panel.getInfo().isVisible;
            } catch {
                // No layout model attached yet; keep polling as before.
            }

            if (!visible)
                return;

            // While the relay is idle, poll slowly: one round-trip every few
            // seconds is enough to notice an externally started session.
            if (statusRef.current?.state === "idle") {
                if (idleTicks++ < IDLE_STATUS_POLL_TICKS)
                    return;
                idleTicks = 0;
            }

            void refresh();
        }, 1000);

        return () => {
            mounted = false;
            clearInterval(timer);
        };
    }, [refresh]);

    const run = async (command: string, extra: object = {}): Promise<void> => {
        setBusy(true);
        setError("");

        try {
            const result = await remoteCall(command, extra);
            if (result.ok === false) {
                setError(result.error ?? t('STR_ACE_Tacphone_RemoteAccess_RequestFailed'));
            } else if (result.state) {
                setStatus(result);
            }

            await refresh();
        } catch (requestError) {
            setError(String(requestError));
        } finally {
            setBusy(false);
        }
    };

    const copy = async (text: string, key: string): Promise<void> => {
        // Show success immediately; the clipboard call itself is fire-and-forget
        // from the user's point of view (errors still surface in the panel).
        setCopied(key);
        if (copyTimer.current) clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopied(null), 2000);
        await run("CopyToClipboard", { text });
    };

    const state = status?.state ?? "idle";
    const stateLabel = state === "online"
        ? t('STR_ACE_Tacphone_RemoteAccess_State_Connected')
        : state === "connecting"
            ? t('str_3den_tutorials_editing_sections_connecting_text')
            : state === "error"
                ? t('str_mis_state_error')
                : t('STR_ACE_Tacphone_RemoteAccess_State_Idle');
    const stateColor = state === "online" ? "var(--tp-ok)" : state === "connecting" ? "var(--tp-warn)" : state === "error" ? "var(--tp-danger)" : "var(--tp-line-strong)";

    const code = status?.code ?? "";
    const codeUrl = code && status?.webBase ? `${status.webBase}/#p=${code}` : "";
    const share = status?.share ?? null;
    const codeTtl = status?.codeTtl || (code ? 120 : 0);
    const codeExpiresIn = status?.codeExpiresIn ?? 0;
    const codePercent = codeTtl > 0
        ? Math.max(0, Math.min(100, (codeExpiresIn / codeTtl) * 100))
        : 0;
    const codeDanger = codeTtl > 0 && codeExpiresIn <= Math.max(10, codeTtl * 0.2);

    return (
        <div style={styles.panel}>
            <div style={styles.header}>
                <h2 style={styles.title}>{t('STR_ACE_Tacphone_RemoteAccess_PanelTitle')}</h2>
                <span style={{ ...styles.badge, backgroundColor: stateColor }}>{stateLabel}</span>
            </div>

            {status?.hostId ? (
                <p style={styles.hint}>{t('STR_ACE_Tacphone_RemoteAccess_HostId')} <code>{status.hostId}</code></p>
            ) : null}

            {error || status?.error ? (
                <p style={styles.error}>{error || status?.error}</p>
            ) : null}

            {state === "connecting" ? (
                <p style={styles.hint}>{t('STR_ACE_Tacphone_RemoteAccess_ConnectingRelay')}</p>
            ) : null}

            {state !== "online" && state !== "connecting" ? (
                <div style={{ marginBottom: 12 }}>
                    <button
                        type="button"
                        style={styles.primary}
                        disabled={busy}
                        onClick={() => void run("Start")}
                    >
                        {t('STR_ACE_Tacphone_RemoteAccess_Start')}
                    </button>
                </div>
            ) : null}

            <div style={styles.section}>
                <h3 style={styles.title}>{t('STR_ACE_Tacphone_RemoteAccess_ThisDevice')}</h3>
                <p style={styles.hint}>
                    {t('STR_ACE_Tacphone_RemoteAccess_CodeHint')}
                </p>

                <div style={styles.code}>{code || "------"}</div>

                {code ? (
                    <>
                        <div style={styles.progressTrack}>
                            <div
                                style={{
                                    ...styles.progressFill,
                                    width: `${codePercent}%`,
                                    backgroundColor: codeDanger ? "var(--tp-danger)" : "var(--tp-ok)",
                                }}
                            />
                        </div>
                        <p style={styles.countdown}>
                            {codeExpiresIn > 0
                                ? t('STR_ACE_Tacphone_RemoteAccess_SecondsLeft', codeExpiresIn)
                                : t('STR_ACE_Tacphone_Common_Expired')}
                        </p>
                    </>
                ) : null}

                <div style={styles.row}>
                    {!code ? (
                        <button
                            type="button"
                            style={styles.primary}
                            disabled={busy || state !== "online"}
                            onClick={() => void run("NewCode")}
                        >
                            {t('STR_ACE_Tacphone_RemoteAccess_NewCode')}
                        </button>
                    ) : (
                        <button
                            type="button"
                            style={{ ...styles.button, ...(copied === "code" ? styles.copied : null) }}
                            disabled={busy}
                            onClick={() => void copy(code, "code")}
                        >
                            {copied === "code" ? t('STR_ACE_Tacphone_Common_Copied') : t('STR_ACE_Tacphone_RemoteAccess_CopyCode')}
                        </button>
                    )}
                </div>

                {codeUrl ? <div style={{ marginTop: 10 }}><QrCode text={codeUrl} /></div> : null}
            </div>

            <div style={styles.section}>
                <h3 style={styles.title}>{t('STR_ACE_Tacphone_RemoteAccess_ShareLink')}</h3>
                <p style={styles.hint}>
                    {t('STR_ACE_Tacphone_RemoteAccess_ShareHint')}
                </p>

                <div style={styles.row}>
                    <select
                        style={styles.select}
                        value={ttl}
                        onChange={(event) => setTtl(Number(event.target.value))}
                        disabled={busy || state !== "online"}
                    >
                        {TTL_OPTIONS.map(option => (
                            <option key={option.seconds} value={option.seconds}>{t(option.key)}</option>
                        ))}
                    </select>
                    <button
                        type="button"
                        style={styles.primary}
                        disabled={busy || state !== "online"}
                        onClick={() => void run("ShareCreate", { ttlSeconds: ttl })}
                    >
                        {share ? t('STR_ACE_Tacphone_RemoteAccess_ReplaceLink') : t('STR_ACE_Tacphone_RemoteAccess_CreateLink')}
                    </button>
                    {share ? (
                        <button
                            type="button"
                            style={styles.button}
                            disabled={busy}
                            onClick={() => void run("ShareRevoke")}
                        >
                            {t('STR_ACE_Tacphone_RemoteAccess_Revoke')}
                        </button>
                    ) : null}
                </div>

                {share ? (
                    <>
                        <input style={styles.link} readOnly value={share.url} onFocus={(event) => event.target.select()} />
                        <div style={styles.row}>
                            <button
                                type="button"
                                style={{ ...styles.button, ...(copied === "share" ? styles.copied : null) }}
                                disabled={busy}
                                onClick={() => void copy(share.url, "share")}
                            >
                                {copied === "share" ? t('STR_ACE_Tacphone_Common_Copied') : t('STR_ACE_Tacphone_RemoteAccess_CopyLink')}
                            </button>
                            <span style={styles.hint}>{t('STR_ACE_Tacphone_RemoteAccess_ExpiresIn', remaining(share.expiresIn))}</span>
                        </div>
                        <div style={{ marginTop: 10 }}><QrCode text={share.url} /></div>
                        <p style={styles.warning}>
                            {t('STR_ACE_Tacphone_RemoteAccess_ShareWarning')}
                        </p>
                    </>
                ) : null}
            </div>

            <div style={styles.section}>
                <h3 style={styles.title}>{t('STR_ACE_Tacphone_RemoteAccess_ConnectedDevices')}</h3>

                {(status?.peers ?? []).length === 0 ? (
                    <p style={styles.hint}>{t('STR_ACE_Tacphone_RemoteAccess_NoDevices')}</p>
                ) : (
                    (status?.peers ?? []).map(peer => (
                        <div key={peer.id} style={styles.peer}>
                            <div>
                                <div>{peer.label || t('STR_ACE_Tacphone_RemoteAccess_UnknownDevice')} {peer.via === "share" ? t('STR_ACE_Tacphone_RemoteAccess_ViaShare') : ""}</div>
                                <div style={{ color: "var(--tp-text-muted)", fontSize: 11 }}>
                                    {t('STR_ACE_Tacphone_RemoteAccess_FirstConnected', formatTime(peer.firstSeenAt || peer.connectedAt))}
                                </div>
                            </div>
                            <button
                                type="button"
                                style={styles.button}
                                disabled={busy}
                                onClick={() => void run("Kick", { peerId: peer.id })}
                            >
                                {t('STR_3DEN_Display3DEN_ControlsHint_Disconnect')}
                            </button>
                        </div>
                    ))
                )}
            </div>

            <div style={styles.row}>
                <button
                    type="button"
                    style={styles.button}
                    disabled={busy}
                    onClick={() => void run("Stop")}
                >
                    {t('STR_ACE_Tacphone_RemoteAccess_Stop')}
                </button>
            </div>
        </div>
    );
}

export default RemoteAccessPanel;
