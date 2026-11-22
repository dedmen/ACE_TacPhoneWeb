/**
 * Sticky transmit banner of the Radio panel.
 *
 * Always-visible while anything transmits: the panel's own PTT (including the
 * `releasing` limbo, so a dropped socket is visible rather than silently
 * idle), an in-game PTT on the same radio, or a remote client holding the
 * key. Shows nothing when idle.
 */

import type { RadioPttState } from './RadioState';
import type { RadioSnapshot } from './api';
import styles from './RadioStyles.module.scss';
import { t } from './i18n';

export interface TransmitIndicatorProps {
    /** `snapshot.tx` of the latest snapshot. */
    tx: RadioSnapshot['tx'];
    /** PTT view state of this panel. */
    ptt: RadioPttState;
}

export function TransmitIndicator(props: TransmitIndicatorProps): React.JSX.Element | null {
    const { tx, ptt } = props;

    let label: string;
    let className: string;

    if (ptt.status === 'releasing') {
        label = t('STR_ACE_Tacphone_Radio_Ptt_Releasing');
        className = styles.indicatorReleasing;
    } else if (ptt.status === 'latched') {
        label = t('STR_ACE_Tacphone_Radio_Ptt_Latching');
        className = styles.indicatorLatched;
    } else if (ptt.status === 'transmitting') {
        label = t('STR_ACE_Tacphone_Radio_Ptt_Transmitting');
        className = styles.indicatorTx;
    } else if (tx !== null && tx.source === 'game') {
        label = t('STR_ACE_Tacphone_Radio_Ptt_InGame');
        className = styles.indicatorGame;
    } else if (tx !== null && tx.source === 'remote') {
        label = t('STR_ACE_Tacphone_Radio_Ptt_Remote');
        className = styles.indicatorRemote;
    } else {
        return null;
    }

    return (
        <div className={`${styles.indicator} ${className}`} role="status">
            <span className={styles.indicatorDot} aria-hidden="true" />
            {label}
        </div>
    );
}
