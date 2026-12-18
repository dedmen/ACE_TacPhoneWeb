import { errorMessage } from '@ace-tacphone/api';

import type { JSX } from 'react';
import { useEffect, useRef, useState } from 'react';

import type { ChatObject } from '../api';
import {
    buildPositionChatObject,
    formatPosition,
    isMapAppAvailable,
    pickMapPosition,
} from '../positionObject';
import { t } from '../i18n';
import { CloseIcon, PositionIcon, SendIcon } from './icons';
import styles from './Composer.module.css';

interface SendOutcome {
    ok: boolean;
    error?: string;
}

interface ComposerProps {
    /** True while disconnected, not a participant, or no room is selected. */
    disabled: boolean;
    /** Shown instead of the placeholder while {@link disabled}. */
    disabledReason?: string;
    onSend(text: string, objects?: ChatObject[]): Promise<SendOutcome>;
}

/** Text input of the chat: Enter sends, Shift+Enter adds a line. */
export function Composer({ disabled, disabledReason, onSend }: ComposerProps): JSX.Element {
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | undefined>(undefined);
    /** Picked map position attached to the next message, if any. */
    const [position, setPosition] = useState<[number, number] | null>(null);
    /** True while a `pickPosition()` pick is in flight on the Map panel. */
    const [picking, setPicking] = useState(false);
    const inputRef = useRef<HTMLTextAreaElement>(null);

    // Grow with the content up to a few lines, then scroll inside the box.
    useEffect(() => {
        const element = inputRef.current;
        if (!element) return;

        element.style.height = 'auto';
        element.style.height = `${Math.min(element.scrollHeight + 2, 108)}px`;
    }, [text]);

    const attachPosition = async (): Promise<void> => {
        if (disabled || picking) return;

        setPicking(true);
        setError(undefined);

        try {
            // null is a user cancel (Esc / banner cancel / timeout): the
            // previously attached position stays as it was.
            const picked = await pickMapPosition();

            if (picked !== null) {
                setPosition(picked);
            }
        } catch {
            setError(t('STR_ACE_Tacphone_Messenger_Composer_PositionFailed'));
        } finally {
            setPicking(false);
        }
    };

    const send = async (): Promise<void> => {
        const value = text.trim();
        if (disabled || sending || (value === '' && position === null)) return;

        setSending(true);
        setError(undefined);

        try {
            const objects = position !== null
                ? [buildPositionChatObject(position)]
                : undefined;
            const result = await onSend(value, objects);

            if (result.ok) {
                setText('');
                setPosition(null);
            }
            else setError(result.error ?? t('STR_ACE_Tacphone_Messenger_Composer_SendFailed'));
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setSending(false);
        }
    };

    const canSend = !disabled && !sending && (text.trim() !== '' || position !== null);
    const mapAvailable = isMapAppAvailable();

    return (
        <div className={styles.composer}>
            {error && <div className={styles.error}>{error}</div>}
            <div className={styles.transmitLabel} aria-hidden="true">
                {t('STR_ACE_Tacphone_Messenger_Composer_Transmit')}
            </div>
            {position !== null && (
                <div className={styles.positionPreview}>
                    <PositionIcon className={styles.positionIcon} />
                    <span className={styles.positionText} title={formatPosition(position)}>
                        {formatPosition(position)}
                    </span>
                    <button
                        type="button"
                        className={styles.positionRemove}
                        aria-label={t('STR_ACE_Tacphone_Messenger_Composer_RemovePosition')}
                        disabled={disabled || sending}
                        onClick={() => {
                            setPosition(null);
                        }}
                    >
                        <CloseIcon className={styles.positionRemoveIcon} />
                    </button>
                </div>
            )}
            <div className={styles.row}>
                {mapAvailable && (
                    <button
                        type="button"
                        className={styles.attach}
                        disabled={disabled || picking}
                        aria-label={t('STR_ACE_Tacphone_Messenger_Composer_AttachPosition')}
                        title={t('STR_ACE_Tacphone_Messenger_Composer_AttachPosition')}
                        onClick={() => {
                            void attachPosition();
                        }}
                    >
                        <PositionIcon className={styles.attachIcon} />
                    </button>
                )}
                <textarea
                    ref={inputRef}
                    className={styles.input}
                    rows={1}
                    value={text}
                    disabled={disabled}
                    placeholder={disabled ? (disabledReason ?? t('STR_ACE_Tacphone_Messenger_Composer_Unavailable')) : t('STR_ACE_Tacphone_Messenger_Composer_Placeholder')}
                    aria-label={t('STR_ACE_Tacphone_Messenger_Composer_Placeholder')}
                    onChange={event => {
                        setText(event.currentTarget.value);
                    }}
                    onKeyDown={event => {
                        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;

                        event.preventDefault();
                        void send();
                    }}
                />
                <button
                    type="button"
                    className={styles.send}
                    disabled={!canSend}
                    aria-label={t('STR_ACE_Tacphone_Messenger_Composer_Send')}
                    title={t('STR_ACE_Tacphone_Messenger_Composer_SendHint')}
                    onClick={() => {
                        void send();
                    }}
                >
                    <SendIcon className={styles.sendIcon} />
                </button>
            </div>
        </div>
    );
}
