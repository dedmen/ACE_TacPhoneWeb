import type { ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';

import { logisticsModule } from './LogisticsModule';
import { t } from './i18n';
import { errorKey } from './errors';
import { useLogistics } from './useLogistics';
import {
    DESCRIPTION_REQUIRED_KEY,
    LOCATION_REQUIRED_KEY,
    locationLabel,
    makeClientToken,
    MAX_DESCRIPTION_LENGTH,
    validateCreateRequest,
} from './requestModel';
import { pickLocation } from './MapLink';
import { REQUEST_COMMANDS, type LogisticsLocation } from './types';
import styles from './components/LogisticsStyles.module.css';

/** After this long without a matching upsert the dialog says "no answer
    yet" and re-enables send; the sent token is kept for a late success. */
const SEND_TIMEOUT_MS = 10_000;

interface NewRequestDialogProps {
    onClose(): void;
}

/**
 * Creates one logistics request (plan sections 7.2 / 7.3).
 *
 * Each send carries a unique `clientToken` (H-4): the dialog stays open
 * until the `Logistics.Request.Upsert` the server echoes that token in —
 * never on a merely matching description, so an older queued request with
 * the same text cannot close it. A rejected create shows the server's
 * message in the dialog (M-10); the 10 s timeout flips to the "no answer
 * yet" text (M-9) but keeps the token, so a late upsert still closes the
 * dialog as success. The dialog subscribes to `logisticsModule` itself.
 * StrictMode-safe: the subscription, the key listener, the focus trap and the
 * timer are all balanced by effect cleanups (the sent tokens live in a ref,
 * not state). While a send is in flight the inputs are frozen (L-14) and
 * Escape cannot close the sheet (M-5); the sheet holds Tab focus (L-21) and
 * returns it to the opener on close.
 */
export function NewRequestDialog({ onClose }: NewRequestDialogProps): ReactElement {
    // Render-facing snapshot (see useLogistics): `canSend` renders from it; the
    // keep-open-until-upsert effect below keeps reading the live fields, where
    // the token and the error's request live.
    const { connected } = useLogistics();

    const [description, setDescription] = useState('');
    const [location, setLocation] = useState<LogisticsLocation | null>(null);
    const [picking, setPicking] = useState(false);
    const [pickError, setPickError] = useState(false);
    const [sending, setSending] = useState(false);
    // 'timeout' renders the generic no-answer text; 'server' renders the
    // rejected CreateRequest's server message (M-10).
    const [sendError, setSendError] = useState<'timeout' | 'server' | null>(null);
    // The claimed error text: a later module error or clear must not change what 'server' renders (M-10).
    const [serverErrorText, setServerErrorText] = useState<string | null>(null);

    // Tokens of the sends waiting for their create upsert (H-4). Kept after
    // the 10 s timeout on purpose: a late upsert still closes the dialog
    // (M-9). A retry adds a second token; either one closing is a success.
    const pendingTokens = useRef(new Set<string>());
    const sendingRef = useRef(false);
    // The module's sendError when the current send started: a CreateRequest
    // rejection with that same value predates this send and must not be
    // shown as its result (the module dedupes consecutive duplicate errors,
    // so the retry's own same-message rejection cannot re-notify either).
    const staleErrorRef = useRef<string | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    // L-21: the sheet declares aria-modal, so it must hold Tab focus and
    // return it to the opener on close.
    const sheetRef = useRef<HTMLDivElement>(null);
    const descriptionRef = useRef<HTMLTextAreaElement>(null);
    const openerRef = useRef<HTMLElement | null>(null);

    const clearTimer = (): void => {
        if (timerRef.current !== undefined) {
            clearTimeout(timerRef.current);
            timerRef.current = undefined;
        }
    };

    // Keep-open-until-upsert: close when the server echoes one of our tokens;
    // stop the wait and show the server's message when the create was
    // rejected (M-10).
    useEffect(() => {
        return logisticsModule.subscribe(() => {
            if (sendingRef.current
                && logisticsModule.sendErrorRequest === REQUEST_COMMANDS.CreateRequest) {
                const message = logisticsModule.sendError;
                if (message !== null && message !== staleErrorRef.current) {
                    staleErrorRef.current = message;
                    clearTimer();
                    sendingRef.current = false;
                    setSending(false);
                    setSendError('server');
                    setServerErrorText(message);
                    return;
                }
            }

            const token = logisticsModule.lastCreatedToken;
            if (token === null || !pendingTokens.current.has(token)) return;

            pendingTokens.current.clear();
            clearTimer();
            setSendError(null);
            onClose();
        });
    }, [onClose]);

    // Escape closes the dialog (capture phase, like the host dialogs) — except
    // while a map pick is active, when the Esc belongs to the Map's pick mode,
    // and while the create is in flight: the request is already on the wire,
    // so closing would hide its result (M-5).
    useEffect(() => {
        if (picking) return;

        const handleKeyDown = (event: KeyboardEvent): void => {
            if (event.key !== 'Escape') return;

            event.stopPropagation();
            event.preventDefault();
            if (sending) return;
            onClose();
        };

        document.addEventListener('keydown', handleKeyDown, true);

        return () => {
            document.removeEventListener('keydown', handleKeyDown, true);
        };
    }, [onClose, picking, sending]);

    // L-21: remember the opener (the focused "New request" button) on mount
    // and return focus to it on close. Own mount effect on purpose: StrictMode
    // runs mount/cleanup twice, and the cleanup restores focus, so the second
    // mount re-captures the real opener instead of `body`. Must be declared
    // before the focus effect below and before any focus moves: the textarea
    // dropped its `autoFocus` on purpose, because React applies it during
    // commit, ahead of every effect, so the capture would have read the
    // textarea instead of the opener.
    useEffect(() => {
        openerRef.current = document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;

        return () => {
            openerRef.current?.focus();
        };
    }, []);

    // Initial focus for the description textarea (replaces autoFocus, which
    // would steal focus before the opener capture above can read it).
    useEffect(() => {
        descriptionRef.current?.focus();
    }, []);

    // L-21: trap Tab/Shift+Tab inside the sheet while it is open.
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key !== 'Tab' || !sheetRef.current) return;

            const focusable = sheetRef.current.querySelectorAll<HTMLElement>(
                'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
            );
            if (focusable.length === 0) return;

            const first = focusable[0];
            const last = focusable[focusable.length - 1];

            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };

        document.addEventListener('keydown', onKeyDown, true);

        return () => {
            document.removeEventListener('keydown', onKeyDown, true);
        };
    }, []);

    // Closing the dialog: drop the pending timer and the sent tokens, clear
    // the echoed create token (a late upsert must not act on a fresh dialog)
    // and the send error the dialog just showed, so the panel banner does not
    // linger after the reason was shown here (M-10).
    useEffect(() => () => {
        if (timerRef.current !== undefined) clearTimeout(timerRef.current);
        pendingTokens.current.clear();
        logisticsModule.clearCreatedToken();
        // M-10: claim only the dialog's own CreateRequest error; a banner
        // from another command (e.g. a SetRole rejection that landed while
        // the dialog was open) stays for the panel's close button.
        if (logisticsModule.sendErrorRequest === REQUEST_COMMANDS.CreateRequest) {
            logisticsModule.clearSendError();
        }
    }, []);

    const validationError = validateCreateRequest(description, location);
    const canSend = validationError === null
        && !picking
        && !sending
        && connected;

    const pick = async (): Promise<void> => {
        if (picking) return;

        setPicking(true);
        setPickError(false);

        try {
            // If the dialog unmounts mid-pick, this await resolves into an
            // unmounted component and the result is ignored (React 18 does
            // not warn). The Map-side pick stays active until Esc/user
            // cancel, its 120 s timeout, or the Map unmount (MapPick.cancel
            // in Map.tsx); MapApi deliberately has no cancel method.
            const picked = await pickLocation();

            // A user cancel just leaves the field empty; only a missing Map
            // app (or a Map build without pickPosition()) shows the banner.
            if (picked.kind === 'location') {
                setLocation(picked.location);
            } else if (picked.kind === 'unavailable') {
                setPickError(true);
            }
        } finally {
            setPicking(false);
        }
    };

    const send = (): void => {
        if (!canSend || location === null) return;

        const trimmed = description.trim();
        const token = makeClientToken();
        pendingTokens.current.add(token);
        staleErrorRef.current = logisticsModule.sendError;
        setSending(true);
        sendingRef.current = true;
        setSendError(null);
        setServerErrorText(null);

        logisticsModule.createRequest(trimmed, location, token);

        // M-9: the timeout no longer drops the token; a late upsert still
        // matches and closes the dialog as success, so the message only
        // says no answer has arrived yet (SendFailed, timeout case only).
        timerRef.current = setTimeout(() => {
            sendingRef.current = false;
            setSending(false);
            setSendError('timeout');
        }, SEND_TIMEOUT_MS);
    };

    return (
        <div className={styles.overlay}>
            <div ref={sheetRef} className={styles.sheet} role="dialog" aria-modal="true" aria-label={t('STR_ACE_Tacphone_Logistics_NewRequest')}>
                <h2 className={styles.sheetTitle}>{t('STR_ACE_Tacphone_Logistics_NewRequest')}</h2>

                <div className={styles.field}>
                    <label className={styles.fieldLabel} htmlFor="logistics-new-description">
                        {t('str_a3_rscattributetaskdescription_titledescription')}
                    </label>
                    <textarea
                        id="logistics-new-description"
                        ref={descriptionRef}
                        className={styles.textarea}
                        value={description}
                        placeholder={t('STR_ACE_Tacphone_Logistics_DescriptionPlaceholder')}
                        maxLength={MAX_DESCRIPTION_LENGTH}
                        // L-14: the sent payload is frozen while in flight, so
                        // the visible input cannot drift from it. Initial focus
                        // comes from the effect above (L-21), not autoFocus.
                        disabled={sending}
                        onChange={event => {
                            setDescription(event.currentTarget.value);
                        }}
                    />
                    <div className={styles.counter}>{description.length} / {MAX_DESCRIPTION_LENGTH}</div>
                    {/* L-15: always visible while invalid (Send is disabled,
                        so a click-to-reveal pattern would never fire). */}
                    {validationError === DESCRIPTION_REQUIRED_KEY && (
                        <div className={styles.fieldError} role="alert">{t(validationError)}</div>
                    )}
                </div>

                <div className={styles.field}>
                    <span className={styles.fieldLabel}>{t('STR_ACE_Tacphone_Logistics_Location')}</span>
                    <div className={styles.locBox}>
                        <span className={`${styles.locValue} ${location === null ? styles.locPlaceholder : ''}`}>
                            {location === null ? t('STR_ACE_Tacphone_Logistics_Location') : locationLabel(location)}
                        </span>
                        <button
                            type="button"
                            className={`${styles.btn} ${styles.btnSmall}`}
                            disabled={picking || sending}
                            onClick={() => {
                                void pick();
                            }}
                        >
                            {t('STR_ACE_Tacphone_Logistics_PickLocation')}
                        </button>
                    </div>
                    {validationError === LOCATION_REQUIRED_KEY && (
                        <div className={styles.fieldError} role="alert">{t(validationError)}</div>
                    )}
                    {pickError && (
                        <div className={styles.fieldError} role="alert">
                            {t('STR_ACE_Tacphone_Logistics_MapMissing')}
                        </div>
                    )}
                </div>

                {sendError !== null && (
                    <div className={styles.dialogError} role="alert">
                        {/* M-10: a rejected create shows the server message it
                            claimed, localized through the L-19 mapping (the raw
                            wire string stays on the module); only the timeout
                            case keeps the generic text. */}
                        {sendError === 'timeout'
                            ? t('STR_ACE_Tacphone_Logistics_SendFailed')
                            : t(errorKey(serverErrorText ?? ''))}
                    </div>
                )}

                <div className={styles.sheetFoot}>
                    <button type="button" className={styles.btn} onClick={onClose} disabled={sending}>
                        {t('str_disp_back')}
                    </button>
                    <button
                        type="button"
                        className={`${styles.btn} ${styles.btnPrimary}`}
                        disabled={!canSend}
                        onClick={send}
                    >
                        {t('STR_ACE_Tacphone_Logistics_Send')}
                    </button>
                </div>
            </div>
        </div>
    );
}
