import type { ReactElement } from 'react';
import { useState } from 'react';

import { t } from '../i18n';
import {
    formatDateTime,
    isOpenRequest,
    locationLabel,
    STATE_LABEL_KEYS,
} from '../requestModel';
import type { LogisticsRequestInfo, LogisticsState } from '../types';
import { HistoryList } from './HistoryList';
import { StateBadge } from './StateBadge';
import styles from './LogisticsStyles.module.css';

/** The five progress states a worker can set (`cancelled` is cancel-only). */
const PROGRESS_STATES: readonly LogisticsState[] = [
    'queued',
    'packing',
    'waiting_delivery',
    'delivering',
    'done',
];

interface RequestDetailProps {
    request: LogisticsRequestInfo;
    /** True when the local player is the requester. */
    mine: boolean;
    /** True when the local role is a logistics worker. */
    isWorker: boolean;
    /** True when the requester or any worker may cancel (open request). */
    canCancel: boolean;
    onBack(): void;
    onShowOnMap(): void;
    /** Opens the request's room; a rejection shows the `JoinDenied` key. */
    onOpenChat(): Promise<boolean>;
    onCancel(): void;
    onChangeState(state: LogisticsState): void;
}

export function RequestDetail({
    request,
    mine,
    isWorker,
    canCancel,
    onBack,
    onShowOnMap,
    onOpenChat,
    onCancel,
    onChangeState,
}: RequestDetailProps): ReactElement {
    const [chatError, setChatError] = useState(false);
    const open = isOpenRequest(request);

    const openChat = async (): Promise<void> => {
        setChatError(false);
        const opened = await onOpenChat();
        if (!opened) setChatError(true);
    };

    return (
        <>
            <div className={styles.detailHead}>
                <button type="button" className={styles.iconBtn} aria-label={t('str_disp_back')} onClick={onBack}>
                    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                        <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                </button>
                <span className={styles.detailTitle}>{request.id}</span>
                <span className={styles.detailBadge}>
                    <StateBadge state={request.state} />
                </span>
            </div>

            <div className={styles.scroll}>
                <div className={styles.card}>
                    <div className={styles.cardValue}>
                        {request.requesterName}
                        {mine && <span className={styles.mine}>{t('STR_ACE_Tacphone_Logistics_Mine')}</span>}
                    </div>
                    <div className={styles.cardSub}>{formatDateTime(request.created)}</div>
                </div>

                <div className={styles.card}>
                    <div className={styles.cardLabel}>{t('str_a3_rscattributetaskdescription_titledescription')}</div>
                    <div className={styles.cardValue}>{request.description}</div>
                </div>

                <div className={styles.card}>
                    <div className={styles.cardLabel}>{t('STR_ACE_Tacphone_Logistics_Location')}</div>
                    <div className={styles.rowLine}>
                        <span className={styles.cardValue}>{locationLabel(request.location)}</span>
                        <button type="button" className={`${styles.btn} ${styles.btnSmall}`} onClick={onShowOnMap}>
                            {t('str_a3_cfgvehicles_modulezoneprotection_f_arguments_show')}
                        </button>
                    </div>
                </div>

                <div className={styles.actions}>
                    {request.roomId !== '' ? (
                        <button type="button" className={styles.btn} onClick={() => {
                            void openChat();
                        }}>
                            {t('STR_ACE_Tacphone_Logistics_OpenChat')}
                        </button>
                    ) : (
                        <span className={styles.chatUnavailable}>
                            {t('STR_ACE_Tacphone_Logistics_ChatUnavailable')}
                        </span>
                    )}
                    {canCancel && (
                        <button type="button" className={`${styles.btn} ${styles.btnDanger}`} onClick={onCancel}>
                            {t('STR_ACE_Tacphone_Logistics_CancelRequest')}
                        </button>
                    )}
                </div>

                {chatError && (
                    <div className={styles.detailBanner} role="alert">
                        {t('STR_ACE_Tacphone_Logistics_JoinDenied')}
                    </div>
                )}

                {open && (isWorker ? (
                    <div className={styles.card}>
                        <label className={styles.cardLabel} htmlFor="logistics-state-select">
                            {t('STR_ACE_Tacphone_Logistics_StateControl')}
                        </label>
                        <select
                            id="logistics-state-select"
                            className={styles.stateSelect}
                            value={request.state}
                            onChange={event => {
                                onChangeState(event.currentTarget.value as LogisticsState);
                            }}
                        >
                            {PROGRESS_STATES.map(state => (
                                <option key={state} value={state}>
                                    {t(STATE_LABEL_KEYS[state])}
                                </option>
                            ))}
                        </select>
                    </div>
                ) : (
                    <div className={styles.card}>
                        <div className={styles.cardLabel}>{t('STR_ACE_Tacphone_Logistics_StateControl')}</div>
                        <div className={styles.workersOnly}>
                            {t('STR_ACE_Tacphone_Logistics_WorkersOnly')}
                        </div>
                    </div>
                ))}

                <div className={styles.card}>
                    <div className={styles.cardLabel}>{t('STR_3DEN_Display3DEN_History')}</div>
                    <HistoryList history={request.history} />
                </div>
            </div>
        </>
    );
}
