import type { ReactElement } from 'react';
import { memo } from 'react';

import { t } from '../i18n';
import { excerpt, formatTimeOfDay, isOpenRequest, locationLabel } from '../requestModel';
import type { LogisticsRequestInfo } from '../types';
import { StateBadge } from './StateBadge';
import styles from './LogisticsStyles.module.css';

/** One line of the queue; closed requests get a struck-through description. */
const EXCERPT_LENGTH = 90;

interface RequestRowProps {
    request: LogisticsRequestInfo;
    /** True when the local player is the requester. */
    mine: boolean;
    /** Opens the row's request detail; the id comes from `request`. */
    onSelect(id: string): void;
}

/**
 * One line of the queue; closed requests get a struck-through description.
 *
 * Memoized (L-20): a push replaces only the changed request objects, so an
 * unchanged row skips the re-render as long as its props — including the
 * panel's stable id-based `onSelect` — stay referentially equal. The shallow
 * compare is the point: the `request` object identity is the change signal.
 */
export const RequestRow = memo(function RequestRow({ request, mine, onSelect }: RequestRowProps): ReactElement {
    const closed = !isOpenRequest(request);

    return (
        <button
            type="button"
            className={`${styles.row} ${closed ? styles.rowClosed : ''}`}
            onClick={() => {
                onSelect(request.id);
            }}
        >
            <span className={styles.rowTop}>
                <span className={styles.rowId}>{request.id}</span>
                <StateBadge state={request.state} />
                {mine && <span className={styles.mine}>{t('STR_ACE_Tacphone_Logistics_Mine')}</span>}
                <span className={styles.rowTime}>{formatTimeOfDay(request.created)}</span>
            </span>
            <span className={styles.rowDesc}>{excerpt(request.description, EXCERPT_LENGTH)}</span>
            <span className={styles.rowMeta}>
                <span className={styles.rowMetaName}>{request.requesterName}</span>
                <span className={styles.rowMetaLoc}>{locationLabel(request.location)}</span>
            </span>
        </button>
    );
});
