/**
 * Channel strip of one radio card.
 *
 * One chip per channel the radio reports (1..8 on a TFAR radio) with the main
 * and alt markers. The small toggle chooses whether a chip click writes the
 * main or the alt channel, and the frequency field edits the frequency of the
 * channel being tuned: it validates typed input against the game's contract
 * (one decimal, inside the radio's band) without clearing the field, marks a
 * rejected value, and writes once per 300 ms debounce window.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { RadioDevice } from './api';
import { FREQUENCY_INPUT_PATTERN, formatFrequency, frequencyInRange, parseFrequency, radioChannelCount } from './Frequency';
import { createDebouncedWrite } from './DebouncedWrite';
import styles from './RadioStyles.module.scss';
import { t } from './i18n';

export interface ChannelStripProps {
    radio: RadioDevice;
    /** Selects the main or alt channel on the game. */
    onSetChannel: (radioId: string, main: boolean, channel: number) => void;
    /**
     * Writes one channel frequency (already debounced by this strip);
     * resolves true only when the game accepted the write.
     */
    onSetFrequency: (radioId: string, channel: number, frequency: number) => void | boolean | Promise<void | boolean>;
}

const FREQUENCY_DEBOUNCE_MS = 300;

export function ChannelStrip(props: ChannelStripProps): React.JSX.Element {
    const { radio, onSetChannel, onSetFrequency } = props;

    const [mode, setMode] = useState<'main' | 'alt'>('main');
    const editChannel = mode === 'main' ? radio.mainChannel : radio.altChannel;
    const hasAlt = radio.altChannel !== 0;

    const channelFrequency = editChannel >= 1 ? radio.frequencies[editChannel - 1] ?? '' : '';
    const parsedFrequency = parseFrequency(channelFrequency);
    const displayValue = parsedFrequency === null ? '' : formatFrequency(parsedFrequency);

    const inputRef = useRef<HTMLInputElement>(null);
    const [draft, setDraft] = useState(displayValue);
    const [invalid, setInvalid] = useState(false);
    const channelKey = `${mode}:${editChannel}`;
    const previousKeyRef = useRef(channelKey);
    const previousValueRef = useRef(displayValue);

    // One debounced writer for this strip; the live props go through refs so
    // the debounce identity stays stable for the life of the card.
    const onSetFrequencyRef = useRef(onSetFrequency);
    onSetFrequencyRef.current = onSetFrequency;
    const targetRef = useRef({ radioId: radio.id, channel: editChannel });
    targetRef.current = { radioId: radio.id, channel: editChannel };

    // The write's acceptance report flows back: a value the game rejected
    // (ok:false or a transport failure) is not recorded as written, so
    // re-typing it can be retried.
    const debounced = useMemo(
        () => createDebouncedWrite<number>((frequency) => {
            const target = targetRef.current;
            if (target.channel >= 1) {
                return onSetFrequencyRef.current(target.radioId, target.channel, frequency);
            }

            return false;
        }, { delayMs: FREQUENCY_DEBOUNCE_MS }),
        [],
    );

    useEffect(() => () => debounced.cancel(), [debounced]);

    // A new channel (or a new snapshot value the field is not editing) resets
    // the field; while editing, a value that matches the draft only gets its
    // formatting normalized.
    useEffect(() => {
        if (previousKeyRef.current !== channelKey) {
            previousKeyRef.current = channelKey;
            previousValueRef.current = displayValue;
            setDraft(displayValue);
            setInvalid(false);
            // The pending write would fire against the channel the field no
            // longer edits: drop it, so a main/alt toggle or chip click in
            // the debounce window never overwrites the new channel.
            debounced.cancel();
            return;
        }

        if (previousValueRef.current !== displayValue) {
            previousValueRef.current = displayValue;
            const focused = document.activeElement === inputRef.current;

            if (focused) {
                // The user is typing: only normalize a draft that already
                // matches the new value, never clobber the text in flight.
                const draftValue = parseFrequency(draft);
                const newValue = parseFrequency(displayValue);
                if (draftValue !== null && newValue !== null && draftValue === newValue) {
                    setDraft(displayValue);
                }
                return;
            }

            setInvalid(false);
            setDraft(displayValue);
        }
    }, [channelKey, displayValue, draft, debounced]);

    const onFrequencyChange = (event: React.ChangeEvent<HTMLInputElement>): void => {
        const value = event.target.value;
        setDraft(value);

        // Typed input follows the game's contract: one decimal place inside
        // the radio's band. Anything else stays visible but never writes.
        const text = value.trim();
        const frequency = FREQUENCY_INPUT_PATTERN.test(text) ? Number(text) : null;
        if (frequency === null || !frequencyInRange(radio.kind, frequency)) {
            // The rejected value stays visible; the next snapshot is the truth.
            setInvalid(true);
            debounced.cancel();
            return;
        }

        setInvalid(false);
        debounced.set(frequency);
    };

    const chips = Array.from({ length: radioChannelCount(radio) }, (_entry, index) => index + 1);

    return (
        <div className={styles.strip}>
            <div className={styles.stripRow}>
                {chips.map((channel) => {
                    const isMain = radio.mainChannel === channel;
                    const isAlt = hasAlt && radio.altChannel === channel;
                    const tuning = mode === 'main' ? isMain : isAlt;

                    return (
                        <button
                            key={channel}
                            type="button"
                            className={[
                                styles.chip,
                                isMain ? styles.chipMain : '',
                                isAlt ? styles.chipAlt : '',
                                tuning ? styles.chipTuning : '',
                            ].filter(Boolean).join(' ')}
                            data-channel={channel}
                            data-marker={isMain ? 'main' : isAlt ? 'alt' : undefined}
                            aria-pressed={tuning}
                            onClick={() => onSetChannel(radio.id, mode === 'main', channel)}
                        >
                            {channel}
                        </button>
                    );
                })}
            </div>

            <div className={styles.stripRow}>
                <button
                    type="button"
                    className={styles.shareButton}
                    aria-pressed={mode === 'main'}
                    title={t('STR_ACE_Tacphone_Radio_Card_MainChannel')}
                    onClick={() => setMode('main')}
                >
                    {t('STR_ACE_Tacphone_Radio_Card_MainChannel')}
                </button>
                <button
                    type="button"
                    className={styles.shareButton}
                    aria-pressed={mode === 'alt'}
                    title={t('STR_ACE_Tacphone_Radio_Card_AltChannel')}
                    onClick={() => setMode('alt')}
                >
                    {t('STR_ACE_Tacphone_Radio_Card_AltChannel')}
                </button>
            </div>

            {mode === 'alt' && !hasAlt
                ? <div className={styles.noAlt}>{t('STR_ACE_Tacphone_Radio_Card_NoAltChannel')}</div>
                : (
                    <div className={styles.freqRow}>
                        <span className={styles.freqLabel}>{t('STR_ACE_Tacphone_Radio_Card_Frequency')}</span>
                        <input
                            ref={inputRef}
                            className={[styles.freqInput, invalid ? styles.freqInvalid : ''].join(' ').trim()}
                            value={draft}
                            inputMode="decimal"
                            aria-label={t('STR_ACE_Tacphone_Radio_Card_Frequency')}
                            aria-invalid={invalid || undefined}
                            disabled={editChannel < 1}
                            onChange={onFrequencyChange}
                        />
                    </div>
                )}
        </div>
    );
}
