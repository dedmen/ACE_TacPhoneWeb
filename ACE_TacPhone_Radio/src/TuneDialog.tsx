/**
 * Channel-selection dialog of the `tuneTo` flow.
 *
 * A shared `radio.frequency` object does not decide where it lands: the
 * receiver picks the radio and the channel, and the dialog shows the
 * channel's current frequency before the write. The preselected channel is
 * the one that already carries the frequency (if any), else the radio's
 * main channel (`initialTuneChannel`). The dialog only collects the choice;
 * the parent performs the `SetFrequency` write and the notification.
 */

import { useEffect, useState } from 'react';
import type { RadioDevice } from './api';
import { formatFrequency, initialTuneChannel, parseFrequency, radioChannelCount } from './Frequency';
import styles from './RadioStyles.module.scss';
import { t } from './i18n';

export interface TuneDialogProps {
    /** The frequency the user wants to apply, MHz. */
    frequency: number;
    radios: RadioDevice[];
    /** Radio to start on (the one the caller resolved), or null. */
    initialRadioId: string | null;
    onApply: (radioId: string, channel: number) => void;
    onCancel: () => void;
}

interface TuneSelection {
    radioId: string;
    channel: number;
}

export function TuneDialog(props: TuneDialogProps): React.JSX.Element {
    const { frequency, radios, initialRadioId, onApply, onCancel } = props;

    const [selection, setSelection] = useState<TuneSelection>(() => {
        const initial = initialRadioId !== null
            ? radios.find((entry) => entry.id === initialRadioId)
            : undefined;
        const radio = initial ?? radios[0];

        if (radio === undefined) {
            return { radioId: '', channel: 1 };
        }

        return { radioId: radio.id, channel: initialTuneChannel(radio, frequency) };
    });

    // The snapshot may lose the selected radio while the dialog is open.
    useEffect(() => {
        if (radios.some((entry) => entry.id === selection.radioId)) {
            return;
        }

        const radio = radios[0];
        setSelection(radio === undefined
            ? { radioId: '', channel: 1 }
            : { radioId: radio.id, channel: initialTuneChannel(radio, frequency) });
    }, [radios, frequency, selection.radioId]);

    // Escape cancels, like the other panel dialogs.
    useEffect(() => {
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === 'Escape') {
                onCancel();
            }
        };

        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onCancel]);

    const radio = radios.find((entry) => entry.id === selection.radioId);
    if (radio === undefined) {
        return <></>;
    }

    const currentText = formatFrequency(parseFrequency(radio.frequencies[selection.channel - 1] ?? '') ?? NaN);
    const targetText = formatFrequency(frequency);

    const selectRadio = (radioId: string): void => {
        const next = radios.find((entry) => entry.id === radioId);
        if (next === undefined) {
            return;
        }

        setSelection({ radioId: next.id, channel: initialTuneChannel(next, frequency) });
    };

    const channels = Array.from({ length: radioChannelCount(radio) }, (_entry, index) => index + 1);

    return (
        <div
            className={styles.tuneOverlay}
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                    onCancel();
                }
            }}
        >
            <div
                className={styles.tuneDialog}
                role="dialog"
                aria-modal="true"
                aria-label={t('STR_ACE_Tacphone_Radio_Tune_DialogTitle')}
            >
                <div className={styles.tuneHeader}>
                    <h2 className={styles.tuneTitle}>{t('STR_ACE_Tacphone_Radio_Tune_DialogTitle')}</h2>
                    <div className={styles.tuneFrequency}>{targetText} MHz</div>
                </div>

                {radios.length > 1 && (
                    <label className={styles.tuneField}>
                        <span className={styles.tuneFieldLabel}>{t('str_radio')}</span>
                        <select
                            className={styles.tuneRadioSelect}
                            value={radio.id}
                            onChange={(event) => selectRadio(event.target.value)}
                        >
                            {radios.map((entry) => (
                                <option key={entry.id} value={entry.id}>
                                    {entry.displayName} ({entry.kind === 'sr' ? 'SR' : 'LR'})
                                </option>
                            ))}
                        </select>
                    </label>
                )}

                <div className={styles.tuneField}>
                    <span className={styles.tuneFieldLabel}>{t('str_a3_cfgvehicles_modulechat_f_arguments_channel_0')}</span>
                    <div className={styles.tuneChips}>
                        {channels.map((channel) => {
                            const already = formatFrequency(
                                parseFrequency(radio.frequencies[channel - 1] ?? '') ?? NaN,
                            ) === targetText;

                            return (
                                <button
                                    key={channel}
                                    type="button"
                                    className={[
                                        styles.tuneChip,
                                        selection.channel === channel ? styles.tuneChipSelected : '',
                                        already ? styles.tuneChipMatch : '',
                                    ].filter(Boolean).join(' ')}
                                    data-tune-channel={channel}
                                    data-tune-selected={selection.channel === channel || undefined}
                                    aria-pressed={selection.channel === channel}
                                    onClick={() => setSelection({ ...selection, channel })}
                                >
                                    {channel}
                                </button>
                            );
                        })}
                    </div>
                    <div className={styles.tuneCurrent} data-tune-current={currentText}>
                        {t('STR_ACE_Tacphone_Radio_Tune_Current', currentText)}
                    </div>
                </div>

                <div className={styles.tuneActions}>
                    <button type="button" className={styles.tuneButton} onClick={onCancel}>
                        {t('STR_3DEN_Display3DEN_ControlsHint_Cancel')}
                    </button>
                    <button
                        type="button"
                        className={`${styles.tuneButton} ${styles.tuneButtonPrimary}`}
                        onClick={() => onApply(radio.id, selection.channel)}
                    >
                        {t('str_ui_debug_but_apply')}
                    </button>
                </div>
            </div>
        </div>
    );
}
