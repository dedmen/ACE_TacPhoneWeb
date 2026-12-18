import type { ReactElement } from 'react';

import { t } from '../i18n';
import type { LogisticsRole } from '../types';
import styles from './LogisticsStyles.module.css';

interface RoleControlProps {
    /** Server-confirmed local role (optimistically flipped on a switch). */
    role: LogisticsRole;
    /** The user switched the control: store the option and send `SetRole`. */
    onSwitch(role: LogisticsRole): void;
}

/**
 * The Normal player / Logistics worker segmented control of the panel header.
 *
 * Follows the server-confirmed role, not the raw option (plan section 7.6), so
 * two devices of one player cannot disagree in the UI. A switch stores the app
 * option (re-asserted to the server on (re)connect) in addition to sending
 * `SetRole`; a role changed in the host Options panel is applied by the
 * panel's `options.onDidChange` subscription (it must outlive this control,
 * which the detail view unmounts).
 */
export function RoleControl({ role, onSwitch }: RoleControlProps): ReactElement {
    return (
        <div className={styles.segWrap}>
            <div className={styles.seg} role="group" aria-label={t('STR_ACE_Tacphone_Logistics_PanelTitle')}>
                <button
                    type="button"
                    className={styles.segBtn}
                    data-active={role === 'player'}
                    aria-pressed={role === 'player'}
                    onClick={() => {
                        onSwitch('player');
                    }}
                >
                    {t('STR_ACE_Tacphone_Logistics_RolePlayer')}
                </button>
                <button
                    type="button"
                    className={styles.segBtn}
                    data-active={role === 'worker'}
                    aria-pressed={role === 'worker'}
                    onClick={() => {
                        onSwitch('worker');
                    }}
                >
                    {t('STR_ACE_Tacphone_Logistics_RoleWorker')}
                </button>
            </div>
        </div>
    );
}
