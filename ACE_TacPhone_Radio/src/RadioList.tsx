/**
 * The radio list of the panel.
 *
 * Groups the visible radios into SR and LR sections. A player without a
 * usable radio renders the no-radios notice.
 */

import type { RadioDevice, RadioSnapshot } from './api';
import type { RadioPttState } from './RadioState';
import type { RadioRequestCommand, RadioWriteReply } from './RadioTypes';
import { visibleRadios } from './RadioState';
import { RadioCard } from './RadioCard';
import styles from './RadioStyles.module.scss';
import { t } from './i18n';

export interface RadioListProps {
    /** Latest snapshot, or null before the first reply arrived. */
    snapshot: RadioSnapshot | null;
    showRadios: 'both' | 'sr' | 'lr';
    selectedRadioId: string | null;
    ptt: RadioPttState;
    pttRadioId: string | null;
    onSelect: (radioId: string) => void;
    write: (command: RadioRequestCommand, payload: Record<string, unknown>) => Promise<RadioWriteReply>;
    onShareFrequency: (radioId: string) => Promise<void>;
    onPttEvent: (event: 'press' | 'release' | 'latch' | 'stop', radioId: string) => void;
}

interface RadioGroup {
    kind: 'sr' | 'lr';
    title: string;
    radios: RadioDevice[];
}

export function RadioList(props: RadioListProps): React.JSX.Element {
    const {
        snapshot,
        showRadios,
        selectedRadioId,
        ptt,
        pttRadioId,
        onSelect,
        write,
        onShareFrequency,
        onPttEvent,
    } = props;

    if (snapshot === null) {
        return <div aria-busy="true" />;
    }

    const visible = visibleRadios(snapshot, showRadios);

    if (visible.length === 0) {
        return (
            <div className={styles.empty} role="status">
                <div className={styles.emptyTitle}>{t('STR_ACE_Tacphone_Radio_Panel_NoRadios')}</div>
                <div>{t('STR_ACE_Tacphone_Radio_Panel_NoRadiosHint')}</div>
            </div>
        );
    }

    const allGroups: RadioGroup[] = [
        { kind: 'sr', title: t('STR_ACE_Tacphone_Radio_Card_Sr'), radios: visible.filter((radio) => radio.kind === 'sr') },
        { kind: 'lr', title: t('STR_ACE_Tacphone_Radio_Card_Lr'), radios: visible.filter((radio) => radio.kind === 'lr') },
    ];
    const groups = allGroups.filter((group) => group.radios.length > 0);

    return (
        <div aria-label={t('STR_ACE_Tacphone_Radio_Panel_SelectRadio')}>
            {groups.map((group) => (
                <div key={group.kind}>
                    <h2 className={styles.groupTitle}>{group.title}</h2>
                    {group.radios.map((radio) => (
                        <RadioCard
                            key={radio.id}
                            radio={radio}
                            selected={radio.id === selectedRadioId}
                            ptt={ptt}
                            pttRadioId={pttRadioId}
                            snapshotTx={snapshot.tx}
                            onSelect={onSelect}
                            write={write}
                            onShareFrequency={onShareFrequency}
                            onPttEvent={onPttEvent}
                        />
                    ))}
                </div>
            ))}
        </div>
    );
}
