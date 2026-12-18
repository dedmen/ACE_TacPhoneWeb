import type { ReactElement } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AppProps } from '@ace-tacphone/api';

import {
    LOGISTICS_SERVICE,
    LOGISTICS_SERVICE_VERSION,
    type LogisticsApi,
} from './api';
import { logisticsModule } from './LogisticsModule';
import { t } from './i18n';
import { errorKey } from './errors';
import {
    openChat as openRequestChat,
    showLocationOnMap,
} from './MapLink';
import { NewRequestDialog } from './NewRequestDialog';
import {
    filterRequests,
    isOwnRequest,
    isOpenRequest,
    type LogisticsFilter,
} from './requestModel';
import { APP_NAME } from './types';
import type { LogisticsRequestInfo, LogisticsRole, LogisticsState } from './types';
import { LOGISTICS_OPTION_KEYS } from './options';
import { RequestDetail } from './components/RequestDetail';
import { RequestRow } from './components/RequestRow';
import { RoleControl } from './components/RoleControl';
import { useLogistics } from './useLogistics';
import { useLocalPlayerUid } from './components/useLocalPlayerUid';
import styles from './components/LogisticsStyles.module.css';

/**
 * Reference count of mounted Logistics panels; `logisticsModule.start()` /
 * `stop()` are idempotent and not counted, so the last unmount must be the
 * one that stops the module (two panels share the one interest).
 */
let mountedPanels = 0;

const FILTERS: ReadonlyArray<{ id: LogisticsFilter; key: string }> = [
    { id: 'all', key: 'str_word_all' },
    { id: 'open', key: 'STR_DISP_OPT_OPEN' },
    { id: 'done', key: 'str_support_done' },
];

/**
 * The Logistics queue panel (plan section 7.1).
 *
 * All data comes from the page-wide `logisticsModule`, read through the
 * `useLogistics()` snapshot (see that hook for why the views must not read
 * the mutable fields during render). This component only owns the view
 * (list or detail), the filter, the dialog and the `logistics` inter-app
 * service. Mounting starts the module (interest, snapshot request,
 * re-asserted role); the snapshot drives every re-render. StrictMode-safe:
 * the lifecycle, the snapshot subscription and the service registration are
 * all balanced by effect cleanups.
 */
export function LogisticsPanel(props: AppProps): ReactElement {
    const { panel } = props;
    const playerUid = useLocalPlayerUid();

    const [filter, setFilter] = useState<LogisticsFilter>('all');
    const [detailId, setDetailId] = useState<string | undefined>(undefined);
    const [dialogOpen, setDialogOpen] = useState(false);

    // -- re-render on every module change --------------------------------------
    // Declared before the lifecycle effect on purpose: `start()` performs the
    // connection catch-up synchronously, and its `notify()` (which publishes
    // a fresh snapshot) must be observed by this panel's
    // `useSyncExternalStore` subscription — otherwise the first render
    // (which reads `connected: false` and an empty queue) stays stale until
    // an unrelated push happens to re-render it. The views render from the
    // snapshot only; the mutable fields are read at event time.
    const snapshot = useLogistics();
    const { connected, requests, localRole, sendError } = snapshot;

    // -- identity -> module (H-1) ----------------------------------------------
    // Declared after the subscription so a `notify()` from the identity effect
    // re-renders. Covers a snapshot applied before the panel knew the UID:
    // the module re-derives `localRole` from the stored role map.

    useEffect(() => {
        logisticsModule.setLocalPlayerUid(playerUid);
    }, [playerUid]);

    // -- module lifecycle (balanced, reference counted) -----------------------

    useEffect(() => {
        mountedPanels += 1;
        logisticsModule.start();

        return () => {
            mountedPanels -= 1;
            if (mountedPanels === 0) logisticsModule.stop();
        };
    }, []);

    // -- role -------------------------------------------------------------------

    const handleRoleSwitch = useCallback((role: LogisticsRole) => {
        // Store the option (re-asserted on (re)connect) only; the option's
        // `onDidChange` listener is the single `SetRole` send path (M-11).
        try {
            window.TacPhone.options.set(APP_NAME, LOGISTICS_OPTION_KEYS.role, role);
        } catch (error) {
            // A throwing store means the listener never fires; send directly.
            console.warn('Logistics: could not store the role option:', error);
            logisticsModule.setRole(role);
        }
    }, []);

    const handleRoleOptionChanged = useCallback((role: LogisticsRole) => {
        if (logisticsModule.localRole !== role) logisticsModule.setRole(role);
    }, []);

    // The role option can change while the detail view is open (the host
    // Options panel), when RoleControl is not mounted; the subscription
    // lives here, in the container of both views, so the change is applied
    // in either.
    useEffect(() => {
        return window.TacPhone.options.onDidChange(change => {
            if (change.app !== APP_NAME || change.key !== LOGISTICS_OPTION_KEYS.role) return;

            const value: unknown = change.value;
            if (value !== 'player' && value !== 'worker') return;

            handleRoleOptionChanged(value);
        });
    }, [handleRoleOptionChanged]);

    // Stable for the dialog: its effects re-subscribe when it changes.
    const closeDialog = useCallback(() => {
        setDialogOpen(false);
    }, []);

    // L-20: a stable, id-based select. The rows are memoized, so a per-row
    // inline closure would defeat the memo on every panel re-render.
    const selectRequest = useCallback((id: string) => {
        setDetailId(id);
    }, []);

    // -- the `logistics` inter-app service (plan section 5.4) -------------------

    const logisticsApi = useMemo<LogisticsApi>(() => ({
        getRequests: () => [...logisticsModule.requests],
        getRole: () => logisticsModule.localRole,
        async openRequest(requestId: string): Promise<boolean> {
            const known = logisticsModule.requests.some(request => request.id === requestId);
            if (!known) return false;

            closeDialog();
            setDetailId(requestId);

            return true;
        },
        async openChat(requestId: string): Promise<boolean> {
            const request = logisticsModule.requests.find(r => r.id === requestId);
            if (!request) return false;

            return openRequestChat(request);
        },
    }), [closeDialog]);

    useEffect(() => window.TacPhone.interApp.register(panel, {
        service: LOGISTICS_SERVICE,
        version: LOGISTICS_SERVICE_VERSION,
        api: logisticsApi,
    }), [panel, logisticsApi]);

    // -- derived view --------------------------------------------------------------

    // L-12: the module replaces `requests` (never patches it) on every push,
    // so the memo invalidates exactly when the queue or the filter changes.
    const visible = useMemo(() => filterRequests(requests, filter), [requests, filter]);
    const detailRequest: LogisticsRequestInfo | undefined = detailId !== undefined
        ? requests.find(request => request.id === detailId)
        : undefined;

    const isWorker = localRole === 'worker';
    const canCancel = detailRequest !== undefined
        && isOpenRequest(detailRequest)
        && (isOwnRequest(detailRequest, playerUid) || isWorker);

    return (
        <div className={styles.root}>
            {/* L-6: above the list/detail ternary, so a rejected command shows
                in the detail view too (likely where it is triggered), not
                only in the queue. L-19: the raw wire string (kept on the
                module for dedupe) is mapped to a stringtable key for display. */}
            {sendError !== null && (
                <div className={`${styles.banner} ${styles.bannerError}`} role="alert">
                    <span className={styles.bannerText}>{t(errorKey(sendError))}</span>
                    <button
                        type="button"
                        className={`${styles.iconBtn} ${styles.bannerClose}`}
                        aria-label={t('str_disp_close')}
                        onClick={() => {
                            logisticsModule.clearSendError();
                        }}
                    >
                        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                            <path d="m4 4 8 8m0-8-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                        </svg>
                    </button>
                </div>
            )}

            {detailRequest === undefined ? (
                <>
                    <div className={styles.header}>
                        <h1 className={styles.title}>{t('STR_ACE_Tacphone_Logistics_QueueTitle')}</h1>
                        <span className={styles.titleCount} aria-hidden="true">
                            {String(visible.length).padStart(2, '0')}
                        </span>
                        <RoleControl
                            role={localRole}
                            onSwitch={handleRoleSwitch}
                        />
                    </div>

                    <div className={styles.toolbar}>
                        <button
                            type="button"
                            className={`${styles.btn} ${styles.btnPrimary}`}
                            disabled={!connected}
                            onClick={() => {
                                setDialogOpen(true);
                            }}
                        >
                            {t('STR_ACE_Tacphone_Logistics_NewRequest')}
                        </button>
                        <div className={styles.filters} role="group" aria-label={t('STR_ACE_Tacphone_Logistics_PanelTitle')}>
                            {FILTERS.map(entry => (
                                <button
                                    key={entry.id}
                                    type="button"
                                    className={styles.filterBtn}
                                    data-active={filter === entry.id}
                                    onClick={() => {
                                        setFilter(entry.id);
                                    }}
                                >
                                    {t(entry.key)}
                                </button>
                            ))}
                        </div>
                    </div>

                    {!connected && (
                        <div className={`${styles.banner} ${styles.bannerWarn}`} role="status">
                            <span className={styles.bannerText}>
                                {t('STR_ACE_Tacphone_Logistics_Disconnected')}
                            </span>
                        </div>
                    )}

                    <div className={styles.scroll}>
                        {visible.length === 0
                            ? <div className={styles.empty}>{t('STR_ACE_Tacphone_Logistics_Empty')}</div>
                            : visible.map(request => (
                                <RequestRow
                                    key={request.id}
                                    request={request}
                                    mine={isOwnRequest(request, playerUid)}
                                    onSelect={selectRequest}
                                />
                            ))}
                    </div>
                </>
            ) : (
                <RequestDetail
                    key={detailRequest.id}
                    request={detailRequest}
                    mine={isOwnRequest(detailRequest, playerUid)}
                    isWorker={isWorker}
                    canCancel={canCancel}
                    onBack={() => {
                        setDetailId(undefined);
                    }}
                    onShowOnMap={() => {
                        void showLocationOnMap(detailRequest.location);
                    }}
                    onOpenChat={() => openRequestChat(detailRequest)}
                    onCancel={() => {
                        logisticsModule.cancelRequest(detailRequest.id);
                    }}
                    onChangeState={(state: LogisticsState) => {
                        logisticsModule.changeState(detailRequest.id, state);
                    }}
                />
            )}

            {dialogOpen && <NewRequestDialog onClose={closeDialog} />}
        </div>
    );
}
