import type { ReactElement } from 'react';
import { useEffect } from 'react';

import { t } from '../i18n';
import { APP_NAME } from '../types';
import type { LogisticsRole } from '../types';
import styles from './LogisticsStyles.module.css';

interface RoleControlProps {
    /** Server-confirmed local role (optimistically flipped on a switch). */
    role: LogisticsRole;
    /** The user switched the control: store the option and send `SetRole`. */
    onSwitch(role: LogisticsRole): void;
    /** The role option changed elsewhere (the host Options panel). */
    onOptionChanged(role: LogisticsRole): void;
}

/**
 * The Normal player / Logistics worker segmented control of the panel header.
 *
 * Follows the server-confirmed role, not the raw option (plan section 7.6), so
 * two devices of one player cannot disagree in the UI. A switch stores the app
 * option (re-asserted to the server on (re)connect) in addition to sending
 * `SetRole`; a role changed in the host Options panel is applied through
 * `options.onDidChange`.
 */
export function RoleControl({ role, onSwitch, onOptionChanged }: RoleControlProps): ReactElement {
    useEffect(() => {
        return window.TacPhone.options.onDidChange(change => {
            if (change.app !== APP_NAME || change.key !== 'role') return;

            const value: unknown = change.value;
            if (value !== 'player' && value !== 'worker') return;

            onOptionChanged(value);
        });
    }, [onOptionChanged]);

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
