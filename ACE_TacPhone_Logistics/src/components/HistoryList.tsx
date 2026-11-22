import type { ReactElement } from 'react';

import { t } from '../i18n';
import { formatDateTime, STATE_LABEL_KEYS } from '../requestModel';
import type { LogisticsStateEntry } from '../types';
import styles from './LogisticsStyles.module.css';

interface HistoryListProps {
    history: readonly LogisticsStateEntry[];
}

/** The full state history of one request: state, who, and when (viewer-local). */
export function HistoryList({ history }: HistoryListProps): ReactElement {
    return (
        <ul className={styles.hist}>
            {history.map((entry, index) => (
                <li key={index}>
                    <span className={styles.histState}>{t(STATE_LABEL_KEYS[entry.state])}</span>
                    <span className={styles.histBy}>{entry.byName}</span>
                    <span className={styles.histAt}>{formatDateTime(entry.at)}</span>
                </li>
            ))}
        </ul>
    );
}
