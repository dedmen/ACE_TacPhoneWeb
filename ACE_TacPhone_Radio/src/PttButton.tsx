/**
 * Push-to-talk control of one radio card.
 *
 * Hold, latch and stop are three separate affordances so a miss-tap never
 * latches a transmitter: the big button is hold-to-talk (pointer-driven,
 * minimum 64x64 CSS px, pointer capture), the small button latches and
 * becomes the stop. Window blur, a hidden tab and `pagehide` end a hold, the
 * context menu is suppressed so a long press never opens it, and a new press
 * on the big button ends a stuck hold (pointer capture lost while the
 * pointer was still down, so its pointerup never arrives).
 */

import { useEffect, useRef } from 'react';
import type { RadioPttState } from './RadioState';
import styles from './RadioStyles.module.scss';
import { t } from './i18n';

export interface PttButtonProps {
    /** PTT view state of this panel. */
    ptt: RadioPttState;
    /** True while this panel's transmission runs on this radio. */
    isOwner: boolean;
    /** True while a radio other than this one transmits. */
    otherTransmitting: boolean;
    /** Forwards the user intent to the panel PTT machine. */
    onEvent: (event: 'press' | 'release' | 'latch' | 'stop') => void;
}

export function PttButton(props: PttButtonProps): React.JSX.Element {
    const { ptt, isOwner, otherTransmitting, onEvent } = props;
    const status = ptt.status;

    const holdingRef = useRef(false);
    const onEventRef = useRef(onEvent);
    onEventRef.current = onEvent;

    // Every end path the pointer itself cannot cover: the window lost focus,
    // the tab was hidden or the page goes away. The machine makes the end
    // idempotent, so duplicate releases are safe.
    useEffect(() => {
        const release = (): void => {
            if (!holdingRef.current) {
                return;
            }

            holdingRef.current = false;
            onEventRef.current('release');
        };

        const onVisibility = (): void => {
            if (document.visibilityState === 'hidden') {
                release();
            }
        };

        window.addEventListener('blur', release);
        window.addEventListener('pagehide', release);
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
            window.removeEventListener('blur', release);
            window.removeEventListener('pagehide', release);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, []);

    const mainDisabled = otherTransmitting || status === 'latched' || status === 'releasing';
    const smallDisabled = otherTransmitting || status === 'transmitting' || status === 'releasing';

    const mainLabel = status === 'transmitting'
        ? t('STR_ACE_Tacphone_Radio_Ptt_Transmitting')
        : status === 'latched'
            ? t('STR_ACE_Tacphone_Radio_Ptt_Latching')
            : status === 'releasing'
                ? t('STR_ACE_Tacphone_Radio_Ptt_Releasing')
                : t('STR_ACE_Tacphone_Radio_Ptt_Transmit');

    const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>): void => {
        // A stuck hold (capture lost with the pointer still down) never
        // receives its pointerup: a new press on this button ends it, so the
        // radio is never keyed with no in-UI release path.
        if (holdingRef.current) {
            endHold();
            return;
        }

        if (mainDisabled || status !== 'idle') {
            return;
        }

        try {
            event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
            // Capture can fail on detached nodes; the global safety release
            // and the stuck-hold press above still cover the hold.
        }

        holdingRef.current = true;
        onEventRef.current('press');
    };

    const endHold = (): void => {
        if (!holdingRef.current) {
            return;
        }

        holdingRef.current = false;
        onEventRef.current('release');
    };

    const mainClass = [
        styles.ptt,
        status === 'transmitting' && isOwner ? styles.pttActive : '',
        status === 'latched' ? styles.pttLatched : '',
        status === 'releasing' ? styles.pttReleasing : '',
    ].filter(Boolean).join(' ');

    const smallClass = [
        styles.pttSmall,
        status === 'latched' ? styles.pttSmallActive : '',
    ].filter(Boolean).join(' ');

    return (
        <div className={styles.pttRow}>
            <button
                type="button"
                className={mainClass}
                data-ptt={status}
                aria-label={mainLabel}
                title={otherTransmitting ? t('STR_ACE_Tacphone_Radio_Ptt_Unable') : undefined}
                disabled={mainDisabled}
                onPointerDown={onPointerDown}
                onPointerUp={endHold}
                onPointerCancel={endHold}
                onLostPointerCapture={endHold}
                onContextMenu={(event) => event.preventDefault()}
            >
                {mainLabel}
            </button>
            <button
                type="button"
                className={smallClass}
                data-ptt={status}
                aria-label={status === 'latched'
                    ? t('str_a3_stop')
                    : t('STR_ACE_Tacphone_Radio_Ptt_Latch')}
                disabled={smallDisabled}
                onClick={() => onEventRef.current(status === 'latched' ? 'stop' : 'latch')}
            >
                {status === 'latched' ? t('str_a3_stop') : t('STR_ACE_Tacphone_Radio_Ptt_Latch')}
            </button>
        </div>
    );
}
