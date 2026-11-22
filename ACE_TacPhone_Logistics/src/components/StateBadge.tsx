import type { ReactElement } from 'react';

import { t } from '../i18n';
import { STATE_LABEL_KEYS } from '../requestModel';
import type { LogisticsState } from '../types';
import styles from './LogisticsStyles.module.css';

interface StateBadgeProps {
    state: LogisticsState;
}

/** Colored pill with the localized state name (the state value stays the data). */
export function StateBadge({ state }: StateBadgeProps): ReactElement {
    return (
        <span className={styles.badge} data-state={state}>
            <span className={styles.badgeDot} aria-hidden="true" />
            {t(STATE_LABEL_KEYS[state])}
        </span>
    );
}
