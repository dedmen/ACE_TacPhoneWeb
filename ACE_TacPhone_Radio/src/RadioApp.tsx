/**
 * Root component of the Radio panel.
 *
 * Mount order (PLAN_RADIO.md §6.1): acquire the radio interest, then send
 * `GetState` (acquire first, so no state push can be missed), then register
 * the `radio` inter-app service and the push handlers. The effect cleanup
 * releases everything and best-effort ends a transmission through the PTT
 * machine. StrictMode double-mounts are safe: every registration returns a
 * disposer, the interest is reference-counted, and the machine makes every
 * end idempotent.
 */

import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { AppProps } from '@ace-tacphone/api';
import {
    RADIO_PANEL_ID,
    RADIO_SERVICE,
    RADIO_SERVICE_VERSION,
    type RadioApi,
    type RadioDevice,
    type RadioError,
    type RadioSnapshot,
    type RadioWriteReply,
} from './api';
import {
    RADIO_INTEREST,
    type RadioRequestCommand,
    type RadioTransmitMessage,
} from './RadioTypes';
import {
    findRadio,
    initialRadioAppState,
    radioReducer,
    visibleRadios,
} from './RadioState';
import {
    KEEPALIVE_TIMEOUT_MS,
    createPttMachine,
    type PttEffect,
    type PttEvent,
    type PttMachine,
} from './PttMachine';
import { clampChannel, formatFrequency, parseFrequency, radioChannelCount } from './Frequency';
import { RADIO_APP, onRadioSettingsChanged, readRadioSettings, type RadioSettings } from './RadioOptions';
import { isMessengerInstalled, registerFrequencyObjectRenderer, shareFrequencyToMessenger } from './MessagingBridge';
import type { RadioFrequencyData } from './RadioFrequencyObject';
import { radioCommandRegistry } from './CommandRegistry';
import { registerRadioTestProbe, unregisterRadioTestProbe, type RadioTestProbe } from './RadioTestHooks';
import { RadioList } from './RadioList';
import { TuneDialog } from './TuneDialog';
import { TransmitIndicator } from './TransmitIndicator';
import styles from './RadioStyles.module.scss';
import { t } from './i18n';

/** Keepalive cadence of the PTT; well below the SQF watchdog timeout. */
const PTT_KEEPALIVE_INTERVAL_MS = 2000;

/** The latest `GetState` reply is a snapshot plus transport fields. */
interface GetStateReply {
    ok?: boolean;
    error?: RadioError;
    ready?: boolean;
    radios?: RadioDevice[];
    tx?: RadioSnapshot['tx'];
    revision?: number;
}

/** Ends the transmission when the UI tree fails to render. */
class RadioErrorBoundary extends React.Component<{ onError: () => void; children: React.ReactNode }, { hasError: boolean }> {
    state = { hasError: false };

    static getDerivedStateFromError(): { hasError: boolean } {
        return { hasError: true };
    }

    componentDidCatch(error: unknown): void {
        console.error('The radio panel failed to render', error);
        this.props.onError();
    }

    render(): React.ReactNode {
        return this.state.hasError ? null : this.props.children;
    }
}

export default function RadioApp(props: AppProps): React.JSX.Element {
    const { panel } = props;

    const [state, dispatch] = useReducer(radioReducer, initialRadioAppState);
    const [settings, setSettings] = useState<RadioSettings>(readRadioSettings);
    const [pttRadioId, setPttRadioId] = useState<string | null>(null);
    // Open tune dialog: a `tuneTo` without an explicit channel.
    const [tuneRequest, setTuneRequest] = useState<{ frequency: number; radioId: string } | null>(null);
    const tuneResolverRef = useRef<((ok: boolean) => void) | null>(null);

    const stateRef = useRef(state);
    useEffect(() => {
        stateRef.current = state;
    }, [state]);

    const settingsRef = useRef(settings);
    useEffect(() => {
        settingsRef.current = settings;
    }, [settings]);

    // ------------------------------------------------------------- errors

    const notifyRadioError = useCallback((error: RadioError | undefined): void => {
        const title =
            error === 'radioGone'
                ? t('STR_ACE_Tacphone_Radio_Error_RadioGone')
                : error === 'unable'
                    ? t('STR_ACE_Tacphone_Radio_Error_Unable')
                    : error === 'inGameTransmit'
                        ? t('STR_ACE_Tacphone_Radio_Error_InGameTransmit')
                        : error === 'forbidden'
                            ? t('STR_ACE_Tacphone_Radio_Error_Forbidden')
                            : t('STR_ACE_Tacphone_Radio_Error_WriteFailed', error ?? 'unknown');

        window.TacPhone.notifications.show({ title, app: RADIO_PANEL_ID });
    }, []);

    // -------------------------------------------------------------- PTT

    const activeRadioIdRef = useRef<string | null>(null);

    const machineRef = useRef<PttMachine | null>(null);

    // The SQF watchdog timeout in ms, from the keepaliveSec of the latest
    // Radio.State push; the cold-start fallback until the first state arrives.
    const keepaliveMsRef = useRef(KEEPALIVE_TIMEOUT_MS);
    useEffect(() => {
        const seconds = state.snapshot?.keepaliveSec;
        if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) {
            keepaliveMsRef.current = Math.round(seconds * 1000);
        }
    }, [state.snapshot]);

    // The token of the last transmission start the game accepted; a failed
    // keepalive for a confirmed token defers to the releasing/timeout path
    // (SQF may still hold the key until its own watchdog) instead of idling
    // the UI session at once.
    const confirmedTokenRef = useRef<string | null>(null);

    // Mirrors the machine state into the panel state for the render.
    const syncPtt = useCallback((): void => {
        const machine = machineRef.current;
        if (machine === null) {
            return;
        }

        dispatch({
            type: 'ptt',
            ptt: {
                status: machine.state.status,
                token: machine.state.token ?? undefined,
                startedAt: machine.state.startedAt ?? undefined,
            },
        });
    }, []);

    // Every dispatch goes through here, so the panel view mirrors the machine
    // after effect-less transitions (ack, timeout, nack) as well.
    const dispatchPtt = useCallback((event: PttEvent): void => {
        const machine = machineRef.current;
        if (machine === null) {
            return;
        }

        machine.dispatch(event);
        syncPtt();
    }, [syncPtt]);

    const handlePttEffect = useCallback((effect: PttEffect): void => {
        if (effect.type !== 'transmit') {
            // stopTransmit: best effort; the ack idles the machine.
            void window.TacPhone.networking.Request({ a: RADIO_APP, c: 'StopTransmit', token: effect.token })
                .then(() => dispatchPtt({ type: 'ack' }))
                .catch(() => dispatchPtt({ type: 'ack' }));
            return;
        }

        const snapshot = stateRef.current.snapshot;
        const radio = activeRadioIdRef.current !== null
            ? findRadio(snapshot, activeRadioIdRef.current)
            : undefined;

        if (radio === undefined) {
            dispatchPtt({ type: 'nack', token: effect.token });
            return;
        }

        // Replies for a token the machine no longer holds are stale (a newer
        // transmission took over); they are ignored in both directions.
        const isCurrentToken = (): boolean => machineRef.current?.state.token === effect.token;

        void window.TacPhone.networking.Request({
            a: RADIO_APP,
            c: 'Transmit',
            radioId: radio.id,
            channel: clampChannel(radio.mainChannel, radioChannelCount(radio)),
            additional: false,
            active: effect.active,
            token: effect.token,
        })
            .then((reply) => {
                const result = reply as unknown as RadioWriteReply;

                if (result?.ok === true) {
                    // The start (or a keepalive) landed: the session is confirmed.
                    if (effect.active && isCurrentToken()) {
                        confirmedTokenRef.current = effect.token;
                    }
                    return;
                }

                if (effect.active && isCurrentToken()) {
                    if (confirmedTokenRef.current === effect.token) {
                        // A confirmed session whose keepalive failed: SQF drops
                        // the key at its own watchdog, and a Radio.Transmit
                        // active:false push (or the releasing timeout) ends the
                        // UI session; idling now would drop it early.
                        return;
                    }

                    // The start itself was rejected: the session never began.
                    notifyRadioError(result?.error);
                    dispatchPtt({ type: 'nack', token: effect.token });
                }
            })
            .catch(() => {
                if (effect.active && isCurrentToken() && confirmedTokenRef.current !== effect.token) {
                    dispatchPtt({ type: 'nack', token: effect.token });
                }
            });
    }, [notifyRadioError, dispatchPtt]);

    if (machineRef.current === null) {
        machineRef.current = createPttMachine({
            now: () => Date.now(),
            emit: handlePttEffect,
            keepaliveMs: () => keepaliveMsRef.current,
        });
    }

    const onPttEvent = useCallback((event: 'press' | 'release' | 'latch' | 'stop', radioId: string): void => {
        const machine = machineRef.current;
        if (machine === null) {
            return;
        }

        if (event === 'press' || event === 'latch') {
            if (machine.state.status !== 'idle') {
                return;
            }

            activeRadioIdRef.current = radioId;
            setPttRadioId(radioId);
        }

        dispatchPtt(event === 'release' ? { type: 'release', reason: 'user' } : { type: event });
    }, [dispatchPtt]);

    // The machine is back to idle: forget the transmission target.
    useEffect(() => {
        if (state.ptt.status === 'idle') {
            activeRadioIdRef.current = null;
            setPttRadioId((previous) => (previous === null ? previous : null));
        }
    }, [state.ptt.status]);

    // Keepalive: the only thing that extends a transmission.
    const pttStatus = state.ptt.status;
    useEffect(() => {
        if (pttStatus !== 'transmitting' && pttStatus !== 'latched') {
            return;
        }

        const interval = window.setInterval(() => {
            machineRef.current?.dispatch({ type: 'keepalive' });
        }, PTT_KEEPALIVE_INTERVAL_MS);

        return () => window.clearInterval(interval);
    }, [pttStatus]);

    // `releasing` must not outlive the SQF watchdog, even without a reply.
    useEffect(() => {
        if (pttStatus !== 'releasing') {
            return;
        }

        const timeout = window.setTimeout(() => {
            dispatchPtt({ type: 'timeout' });
        }, keepaliveMsRef.current);

        return () => window.clearTimeout(timeout);
    }, [pttStatus, dispatchPtt]);

    // Global end paths the pointer cannot cover.
    useEffect(() => {
        const release = (reason: string): void => {
            dispatchPtt({ type: 'release', reason });
        };

        const onPageHide = (): void => release('pagehide');
        const onVisibility = (): void => {
            if (document.visibilityState === 'hidden') {
                release('hidden');
            }
        };

        window.addEventListener('pagehide', onPageHide);
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
            window.removeEventListener('pagehide', onPageHide);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [dispatchPtt]);

    // A dropped transport ends the key; the game watchdog is the backstop.
    useEffect(() => window.TacPhone.networking.OnConnectionChange((connected) => {
        if (!connected) {
            dispatchPtt({ type: 'release', reason: 'connection' });
        }
    }), [dispatchPtt]);

    const handleBoundaryError = useCallback((): void => {
        dispatchPtt({ type: 'release', reason: 'error' });
    }, [dispatchPtt]);

    // --------------------------------------------------------- writes

    const write = useCallback(
        async (command: RadioRequestCommand, payload: Record<string, unknown>): Promise<RadioWriteReply> => {
            let reply: RadioWriteReply;
            try {
                reply = (await window.TacPhone.networking.Request({
                    a: RADIO_APP,
                    c: command,
                    ...payload,
                })) as unknown as RadioWriteReply;
            } catch {
                // A dropped socket is a transport failure, not a game
                // rejection: report it and return a failed reply, so neither
                // a fire-and-forget caller nor an awaited one sees an
                // unhandled rejection.
                notifyRadioError(undefined);
                return { ok: false };
            }

            if (reply?.ok === true && Array.isArray(reply.radios) && typeof reply.revision === 'number') {
                // Every reply replaces the radio list; the fresh snapshot is
                // the truth and corrects any optimistic control.
                const previous = stateRef.current.snapshot;
                dispatch({
                    type: 'snapshot',
                    snapshot: {
                        ready: previous?.ready ?? reply.radios.length > 0,
                        radios: reply.radios,
                        tx: previous?.tx ?? null,
                        revision: reply.revision,
                    },
                });
            } else if (reply?.ok === false) {
                notifyRadioError(reply.error);
            }

            return reply;
        },
        [notifyRadioError],
    );

    // ---------------------------------------------------- GetState reply

    const applyGetStateReply = useCallback((reply: unknown): void => {
        const result = reply as GetStateReply | null;

        if (result === null || typeof result !== 'object') {
            return;
        }

        if (result.ok === false) {
            notifyRadioError(result.error);
            return;
        }

        dispatch({
            type: 'snapshot',
            snapshot: {
                ready: !!result.ready,
                radios: Array.isArray(result.radios) ? result.radios : [],
                tx: result.tx ?? null,
                revision: typeof result.revision === 'number' ? result.revision : 0,
            },
        });
    }, [notifyRadioError]);

    // ---------------------------------------------------------- service

    const closeTuneDialog = useCallback((ok: boolean): void => {
        setTuneRequest(null);
        const resolve = tuneResolverRef.current;
        tuneResolverRef.current = null;
        resolve?.(ok);
    }, []);

    const tuneTo = useCallback(
        async (target: { frequency: number; radioId?: string; channel?: number }): Promise<boolean> => {
            const snapshot = stateRef.current.snapshot;

            if (snapshot === null) {
                return false;
            }

            if (!Number.isFinite(target.frequency)) {
                return false;
            }

            const explicit = target.radioId !== undefined ? findRadio(snapshot, target.radioId) : undefined;
            const selected = stateRef.current.selectedRadioId !== null
                ? findRadio(snapshot, stateRef.current.selectedRadioId)
                : undefined;
            const radio = explicit
                ?? selected
                ?? snapshot.radios.find((entry) => entry.kind === 'sr')
                ?? snapshot.radios[0];

            if (radio === undefined) {
                notifyRadioError('radioGone');
                return false;
            }

            // An explicit channel is a programmatic direct write; no dialog.
            const channel = target.channel;
            if (typeof channel === 'number' && Number.isInteger(channel)) {
                const clamped = clampChannel(channel, radioChannelCount(radio));
                const reply = await write('SetFrequency', {
                    radioId: radio.id,
                    channel: clamped,
                    frequency: formatFrequency(target.frequency),
                });

                if (reply?.ok !== true) {
                    return false;
                }

                window.TacPhone.notifications.show({
                    title: t('STR_ACE_Tacphone_Radio_Notify_Tune_Written', String(clamped)),
                    app: RADIO_PANEL_ID,
                });
                return true;
            }

            // Otherwise the user picks radio and channel in the dialog, which
            // shows the channel's current frequency before the write.
            return new Promise<boolean>((resolve) => {
                // A fresh request supersedes an open dialog.
                tuneResolverRef.current?.(false);
                tuneResolverRef.current = resolve;
                setTuneRequest({ frequency: target.frequency, radioId: radio.id });
            });
        },
        [notifyRadioError, write],
    );

    const onTuneApply = useCallback(async (radioId: string, channel: number): Promise<void> => {
        const request = tuneRequest;
        if (request === null) {
            return;
        }

        // The dialog is the overwrite confirmation: it showed the channel's
        // current frequency before the user applied.
        const reply = await write('SetFrequency', {
            radioId,
            channel,
            frequency: formatFrequency(request.frequency),
        });

        if (reply?.ok !== true) {
            // write() already notified the error; the dialog stays open.
            return;
        }

        window.TacPhone.notifications.show({
            title: t('STR_ACE_Tacphone_Radio_Notify_Tune_Written', String(channel)),
            app: RADIO_PANEL_ID,
        });
        closeTuneDialog(true);
    }, [tuneRequest, write, closeTuneDialog]);

    const onTuneCancel = useCallback((): void => {
        closeTuneDialog(false);
    }, [closeTuneDialog]);

    // The kit lost every radio while the dialog is open: cancel it.
    useEffect(() => {
        if (tuneRequest !== null && state.snapshot !== null && state.snapshot.radios.length === 0) {
            closeTuneDialog(false);
        }
    }, [tuneRequest, state.snapshot, closeTuneDialog]);

    const radioApi: RadioApi = useMemo(() => ({
        getState: () => stateRef.current.snapshot ?? undefined,
        isTransmitting: () => stateRef.current.snapshot?.tx != null,
        tuneTo: (target) => tuneTo(target),
    }), [tuneTo]);

    // ------------------------------------------------- mount lifecycle

    useEffect(() => {
        const disposes: Array<() => void> = [];

        // Acquire first, so no state push can be missed by the GetState reply.
        disposes.push(window.TacPhone.interests.acquire(RADIO_INTEREST));

        const settingsAtMount = settingsRef.current;
        void window.TacPhone.networking.Request({
            a: RADIO_APP,
            c: 'GetState',
            pushMs: settingsAtMount.pushMs,
            allowRemoteTransmit: settingsAtMount.allowRemoteTransmit,
            notifyRemoteTransmit: settingsAtMount.notifyRemoteTransmit,
        })
            .then(applyGetStateReply)
            .catch(() => {
                // Transport hiccup; the first state push arrives on its own.
            });

        disposes.push(window.TacPhone.interApp.register(panel, {
            service: RADIO_SERVICE,
            version: RADIO_SERVICE_VERSION,
            api: radioApi,
        }));

        disposes.push(radioCommandRegistry.register('Radio.State', (payload) => {
            const snapshot = payload as unknown as RadioSnapshot;
            if (Array.isArray(snapshot?.radios) && typeof snapshot.revision === 'number') {
                dispatch({ type: 'snapshot', snapshot });
            }
        }));

        disposes.push(radioCommandRegistry.register('Radio.Transmit', (payload) => {
            const message = payload as unknown as RadioTransmitMessage;
            if (typeof message?.active === 'boolean') {
                dispatch({ type: 'transmit', message });

                // A switched-out owner is never told its session was replaced:
                // the stop push carrying its own token is the tell. The nack
                // only clears the transmission it names, so a push for a
                // different token (or an idle machine) is a no-op.
                if (message.active === false && typeof message.token === 'string') {
                    const machine = machineRef.current;
                    if (machine !== null && machine.state.token === message.token) {
                        dispatchPtt({ type: 'nack', token: message.token });
                    }
                }
            }
        }));

        disposes.push(radioCommandRegistry.register('Radio.ExternalTransmit', (payload) => {
            if (!settingsRef.current.notifyRemoteTransmit) {
                return;
            }

            const event = payload as { radioId?: string; token?: string } | null;

            // The page whose own PTT session carries the token originated it
            if (event?.token !== undefined && machineRef.current?.state.token === event.token) {
                return;
            }

            // The readable %1 label: the radio's display name (a clientId is not one)
            const radio = event?.radioId !== undefined
                ? findRadio(stateRef.current.snapshot, event.radioId)
                : undefined;

            window.TacPhone.notifications.show({
                title: t('STR_ACE_Tacphone_Radio_Notify_RemoteTransmit_Title'),
                body: t('STR_ACE_Tacphone_Radio_Notify_RemoteTransmit_Body', radio?.displayName ?? event?.radioId ?? ''),
                app: RADIO_PANEL_ID,
            });
        }));

        return () => {
            // Best-effort end through the machine: a no-op when idle.
            dispatchPtt({ type: 'release', reason: 'unmount' });
            for (const dispose of disposes) {
                dispose();
            }
        };
    }, [panel, radioApi, applyGetStateReply, dispatchPtt]);

    // ------------------------------------------------------- options

    useEffect(() => onRadioSettingsChanged((fresh) => {
        setSettings(fresh);

        const previous = settingsRef.current;
        settingsRef.current = fresh;

        // pushMs and the transmit policy travel with GetState, so SQF stores
        // the new values for this client when they change.
        if (fresh.pushMs !== previous.pushMs
            || fresh.allowRemoteTransmit !== previous.allowRemoteTransmit
            || fresh.notifyRemoteTransmit !== previous.notifyRemoteTransmit) {
            void window.TacPhone.networking.Request({
                a: RADIO_APP,
                c: 'GetState',
                pushMs: fresh.pushMs,
                allowRemoteTransmit: fresh.allowRemoteTransmit,
                notifyRemoteTransmit: fresh.notifyRemoteTransmit,
            })
                .then(applyGetStateReply)
                .catch(() => undefined);
        }
    }), [applyGetStateReply]);

    // The selected radio is dropped by the reducer when it leaves the kit.
    useEffect(() => {
        if (state.selectedRadioId !== null) {
            return;
        }

        const first = visibleRadios(state.snapshot, settings.showRadios)[0];
        if (first !== undefined) {
            dispatch({ type: 'select', radioId: first.id });
        }
    }, [state.snapshot, state.selectedRadioId, settings.showRadios]);

    // ------------------------------------------------- test hooks

    const testProbe: RadioTestProbe = useMemo(() => ({
        getSnapshot: () => stateRef.current.snapshot,
        getPttState: () => stateRef.current.ptt,
        sendKey: (event) => {
            const machine = machineRef.current;
            if (machine === null) {
                return;
            }

            if (event === 'press' || event === 'latch') {
                if (machine.state.status !== 'idle') {
                    return;
                }

                const current = stateRef.current;
                const radio = current.selectedRadioId !== null
                    ? findRadio(current.snapshot, current.selectedRadioId)
                    : current.snapshot?.radios[0];
                if (radio === undefined) {
                    return;
                }

                activeRadioIdRef.current = radio.id;
                setPttRadioId(radio.id);
            }

            dispatchPtt(event === 'release' ? { type: 'release', reason: 'test' } : { type: event });
        },
    }), [dispatchPtt]);

    useEffect(() => {
        registerRadioTestProbe(testProbe);
        return () => unregisterRadioTestProbe(testProbe);
    }, [testProbe]);

    // The radio.frequency renderer stays registered while the panel is mounted.
    useEffect(() => registerFrequencyObjectRenderer(), []);

    // --------------------------------------------------------- share

    const onShareFrequency = useCallback(async (radioId: string): Promise<void> => {
        const snapshot = stateRef.current.snapshot;
        const radio = findRadio(snapshot, radioId);

        if (radio === undefined) {
            notifyRadioError('radioGone');
            return;
        }

        const channel = clampChannel(radio.mainChannel, radioChannelCount(radio));
        const frequency = parseFrequency(radio.frequencies[channel - 1] ?? '');

        if (frequency === null) {
            window.TacPhone.notifications.show({
                title: t('STR_ACE_Tacphone_Radio_Notify_ShareFailed'),
                app: RADIO_PANEL_ID,
            });
            return;
        }

        // The identity is the object's author: wait for the game snapshot so
        // it is a real DirectPlay id, never the pre-reply empty string (an
        // empty author would make the stored object unreadable).
        let author = '';
        try {
            author = (await window.TacPhone.gameInfo.whenReady()).playerId;
        } catch {
            // The snapshot never arrived; the identity is unavailable.
        }

        if (author === '') {
            window.TacPhone.notifications.show({
                title: t('STR_ACE_Tacphone_Radio_Notify_ShareFailed'),
                app: RADIO_PANEL_ID,
            });
            return;
        }

        // The GPS route object uses the same wall-clock seconds timestamp for
        // `createdAt`; the game mission time has no public web getter.
        const data: RadioFrequencyData = {
            v: 1,
            frequency,
            band: radio.kind,
            channel,
            author,
            createdAt: Math.round(Date.now() / 1000),
        };

        void shareFrequencyToMessenger(data)
            .catch(() => {
                window.TacPhone.notifications.show({
                    title: isMessengerInstalled()
                        ? t('STR_ACE_Tacphone_Radio_Notify_ShareFailed')
                        : t('STR_ACE_Tacphone_Radio_Notify_MessengerUnavailable'),
                    app: RADIO_PANEL_ID,
                });
            });
    }, [notifyRadioError]);

    // --------------------------------------------------------- render

    const dataTfar = state.snapshot === null
        ? 'unknown'
        : (state.snapshot.ready ? 'ready' : 'absent-radios');

    return (
        <div
            className={[styles.panel, settings.layout === 'compact' ? styles.compact : ''].filter(Boolean).join(' ')}
            data-tfar={dataTfar}
            data-ptt={state.ptt.status}
        >
            <TransmitIndicator tx={state.snapshot?.tx ?? null} ptt={state.ptt} />
            <RadioErrorBoundary onError={handleBoundaryError}>
                <RadioList
                    snapshot={state.snapshot}
                    showRadios={settings.showRadios}
                    selectedRadioId={state.selectedRadioId}
                    ptt={state.ptt}
                    pttRadioId={pttRadioId}
                    onSelect={(radioId) => dispatch({ type: 'select', radioId })}
                    write={write}
                    onShareFrequency={onShareFrequency}
                    onPttEvent={onPttEvent}
                />
            </RadioErrorBoundary>
            {tuneRequest !== null && state.snapshot !== null
                && state.snapshot.radios.length > 0 && (
                    <TuneDialog
                        frequency={tuneRequest.frequency}
                        radios={state.snapshot.radios}
                        initialRadioId={tuneRequest.radioId}
                        onApply={(radioId, channel) => { void onTuneApply(radioId, channel); }}
                        onCancel={onTuneCancel}
                    />
                )}
        </div>
    );
}
