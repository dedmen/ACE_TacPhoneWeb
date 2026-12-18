/**
 * One radio of the panel: name and kind badge, the channel strip, volume,
 * stereo, speakers, the share button and the PTT row.
 *
 * Writes are optimistic for the touched control only; every reply carries
 * the fresh radio list and the parent replaces the whole UI state with it,
 * so a TFAR-side rejection corrects the card on its own.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { RadioDevice, RadioSnapshot } from './api';
import type { RadioPttState } from './RadioState';
import type { RadioRequestCommand, RadioWriteReply } from './RadioTypes';
import { createDebouncedWrite } from './DebouncedWrite';
import { formatFrequency } from './Frequency';
import { ChannelStrip } from './ChannelStrip';
import { PttButton } from './PttButton';
import styles from './RadioStyles.module.scss';
import { t } from './i18n';

/** One volume write per window, like the frequency field; a fast drag is
 * otherwise a burst of full write round-trips on the game side. */
const VOLUME_DEBOUNCE_MS = 300;

export interface RadioCardProps {
    radio: RadioDevice;
    selected: boolean;
    /** PTT view state of this panel. */
    ptt: RadioPttState;
    /** The radio this panel's PTT machine is transmitting on, or null. */
    pttRadioId: string | null;
    /** `snapshot.tx`: an in-game or remote transmission. */
    snapshotTx: RadioSnapshot['tx'];
    onSelect: (radioId: string) => void;
    /** Sends one write request; the parent reconciles the reply. */
    write: (command: RadioRequestCommand, payload: Record<string, unknown>) => Promise<RadioWriteReply>;
    onShareFrequency: (radioId: string) => Promise<void>;
    /** Forwards PTT intent together with its target radio. */
    onPttEvent: (event: 'press' | 'release' | 'latch' | 'stop', radioId: string) => void;
}

export function RadioCard(props: RadioCardProps): React.JSX.Element {
    const {
        radio,
        selected,
        ptt,
        pttRadioId,
        snapshotTx,
        onSelect,
        write,
        onShareFrequency,
        onPttEvent,
    } = props;

    const [volumeDraft, setVolumeDraft] = useState<number | null>(null);

    // The snapshot caught up with the optimistic value: drop the override.
    useEffect(() => {
        if (volumeDraft !== null && volumeDraft === radio.volume) {
            setVolumeDraft(null);
        }
    }, [radio.volume, volumeDraft]);

    const isOwner = pttRadioId === radio.id && ptt.status !== 'idle';
    const otherTransmitting = (snapshotTx !== null && snapshotTx.radioId !== radio.id)
        || (pttRadioId !== null && pttRadioId !== radio.id);

    // The write goes through a debounce so a drag is one round trip per
    // window; the live props go through refs so the debounce identity stays
    // stable for the life of the card.
    const writeRef = useRef(write);
    writeRef.current = write;
    const radioIdRef = useRef(radio.id);
    radioIdRef.current = radio.id;

    // The acceptance report flows back: a rejected volume is not recorded as
    // written, so re-dragging to the same value can be retried.
    const volumeDebounced = useMemo(
        () => createDebouncedWrite<number>((volume) => {
            return writeRef.current('SetVolume', { radioId: radioIdRef.current, volume })
                .then((reply) => {
                    setVolumeDraft((current) => (current === volume ? null : current));
                    return reply.ok === true;
                })
                .catch(() => {
                    setVolumeDraft((current) => (current === volume ? null : current));
                    return false;
                });
        }, { delayMs: VOLUME_DEBOUNCE_MS }),
        [],
    );

    useEffect(() => () => volumeDebounced.cancel(), [volumeDebounced]);

    const sendVolume = (volume: number): void => {
        // Optimistic immediately; the write itself lands after the window.
        setVolumeDraft(volume);
        volumeDebounced.set(volume);
    };

    const sendStereo = (main: boolean, mode: 0 | 1 | 2): void => {
        void write('SetStereo', { radioId: radio.id, main, mode });
    };

    const sendSpeakers = (enabled: boolean): void => {
        void write('SetSpeakers', { radioId: radio.id, enabled });
    };

    return (
        <section
            className={[styles.card, selected ? styles.cardSelected : ''].filter(Boolean).join(' ')}
            data-radio-id={radio.id}
            data-selected={selected}
            aria-label={radio.displayName}
        >
            <button
                type="button"
                className={styles.cardHeader}
                onClick={() => onSelect(radio.id)}
                aria-pressed={selected}
            >
                <span className={styles.cardName}>{radio.displayName}</span>
                <span className={[styles.badge, radio.kind === 'sr' ? styles.badgeSr : styles.badgeLr].join(' ')}>
                    {radio.kind === 'sr' ? 'SR' : 'LR'}
                </span>
            </button>

            <ChannelStrip
                radio={radio}
                onSetChannel={(radioId, main, channel) => {
                    void write('SetChannel', { radioId, main, channel });
                }}
                onSetFrequency={(radioId, channel, frequency) => {
                    return write('SetFrequency', { radioId, channel, frequency: formatFrequency(frequency) })
                        .then((reply) => reply.ok === true)
                        .catch(() => false);
                }}
            />

            <div className={styles.controlRow}>
                <label className={styles.controlLabel} htmlFor={`radio-volume-${radio.id}`}>
                    {t('str_a3_cfgvehicles_modulevolume_f_0')}
                </label>
                <input
                    id={`radio-volume-${radio.id}`}
                    className={styles.volumeSlider}
                    type="range"
                    min={0}
                    max={10}
                    step={1}
                    value={volumeDraft ?? radio.volume}
                    onChange={(event) => sendVolume(Number(event.target.value))}
                />
            </div>

            <div className={styles.controlRow}>
                <label className={styles.controlLabel} htmlFor={`radio-stereo-main-${radio.id}`}>
                    {t('STR_ACE_Tacphone_Radio_Card_Stereo')}
                </label>
                <select
                    id={`radio-stereo-main-${radio.id}`}
                    className={styles.stereoSelect}
                    value={radio.mainStereo}
                    onChange={(event) => sendStereo(true, Number(event.target.value) as 0 | 1 | 2)}
                >
                    <option value={0}>{t('STR_ACE_Tacphone_Radio_Card_StereoCenter')}</option>
                    <option value={1}>{t('str_a3_left')}</option>
                    <option value={2}>{t('str_a3_right')}</option>
                </select>
                <label className={styles.controlLabel} htmlFor={`radio-stereo-alt-${radio.id}`}>
                    {t('STR_ACE_Tacphone_Radio_Card_AltStereo')}
                </label>
                <select
                    id={`radio-stereo-alt-${radio.id}`}
                    className={styles.stereoSelect}
                    value={radio.altStereo}
                    onChange={(event) => sendStereo(false, Number(event.target.value) as 0 | 1 | 2)}
                >
                    <option value={0}>{t('STR_ACE_Tacphone_Radio_Card_StereoCenter')}</option>
                    <option value={1}>{t('str_a3_left')}</option>
                    <option value={2}>{t('str_a3_right')}</option>
                </select>
            </div>

            <div className={styles.controlRow}>
                <label className={styles.controlLabel} htmlFor={`radio-speakers-${radio.id}`}>
                    {t('str_xbox_voice_speakers')}
                </label>
                <input
                    id={`radio-speakers-${radio.id}`}
                    className={styles.speakersCheck}
                    type="checkbox"
                    checked={radio.speakers}
                    onChange={(event) => sendSpeakers(event.target.checked)}
                />
                <button
                    type="button"
                    className={styles.shareButton}
                    onClick={() => { void onShareFrequency(radio.id); }}
                >
                    {t('STR_ACE_Tacphone_Radio_Card_ShareFrequency')}
                </button>
            </div>

            <PttButton
                ptt={ptt}
                isOwner={isOwner}
                otherTransmitting={otherTransmitting}
                onEvent={(event) => onPttEvent(event, radio.id)}
            />
        </section>
    );
}
