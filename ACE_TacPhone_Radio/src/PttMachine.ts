/**
 * PTT state machine of `PLAN_RADIO.md` §6.2.
 *
 * The machine knows about one transmission at a time, keeps an injected
 * clock, and only emits effects — it never touches the network. The
 * component turns effects into requests and schedules the keepalive cadence
 * (the machine itself has no timers). Browser-free.
 *
 * Rules the unit tier asserts:
 * - exactly one end per transmission (an end never repeats);
 * - a late nack for an old token cannot stop a newer transmission;
 * - press while a transmission is active is ignored;
 * - every terminal event is idempotent;
 * - `release` from transmitting/latched/releasing goes to `releasing` and
 *   emits `stopTransmit` once; `ack`/`timeout` in `releasing` go to idle
 *   with no further effects;
 * - keepalive only emits while keyed and with the current token;
 * - `releasing` expires to idle after the SQF watchdog timeout (the
 *   injected `keepaliveMs`, falling back to {@link KEEPALIVE_TIMEOUT_MS})
 *   of injected time on any dispatch.
 */

export type PttEvent =
    | { type: 'press' }
    | { type: 'latch' }
    | { type: 'stop' }
    | { type: 'keepalive' }
    | { type: 'nack'; token: string }
    | { type: 'release'; reason: string }
    | { type: 'ack' }
    | { type: 'timeout' };

export type PttEffect =
    | { type: 'transmit'; active: true; token: string }
    | { type: 'transmit'; active: false; token: string }
    | { type: 'stopTransmit'; token: string };

export interface PttMachineOptions {
    /** Injected clock; the machine never uses its own. */
    now(): number;
    /** Where the machine's effects go (the component sends the requests). */
    emit(effect: PttEffect): void;
    /** Token factory; a random string by default. */
    makeToken?(): string;
    /**
     * The SQF watchdog timeout in ms, read on every dispatch so the panel
     * can feed it from the latest `Radio.State` push (`keepaliveSec`);
     * {@link KEEPALIVE_TIMEOUT_MS} applies until one arrives.
     */
    keepaliveMs?(): number;
}

export interface PttState {
    status: 'idle' | 'transmitting' | 'latched' | 'releasing';
    token: string | null;
    startedAt: number | null;
    releasedAt: number | null;
}

export interface PttMachine {
    readonly state: PttState;
    dispatch(event: PttEvent): void;
}

/**
 * Cold-start fallback for the SQF watchdog timeout in ms. The panel
 * overrides it from the `keepaliveSeconds` of the `Radio.State` push (the
 * game is the single source); this only applies before the first state
 * arrives.
 */
export const KEEPALIVE_TIMEOUT_MS = 6000;

let tokenCounter = 0;

/** Default token: a random string, unique per transmission. */
export function defaultPttToken(): string {
    tokenCounter += 1;
    return `ptt-${tokenCounter}-${Math.random().toString(36).slice(2)}`;
}

export function createPttMachine(options: PttMachineOptions): PttMachine {
    const makeToken = options.makeToken ?? defaultPttToken;
    const state: PttState = { status: 'idle', token: null, startedAt: null, releasedAt: null };

    function toIdle(): void {
        state.status = 'idle';
        state.token = null;
        state.startedAt = null;
        state.releasedAt = null;
    }

    function start(status: 'transmitting' | 'latched'): void {
        state.status = status;
        state.token = makeToken();
        state.startedAt = options.now();
        state.releasedAt = null;
        options.emit({ type: 'transmit', active: true, token: state.token });
    }

    /** The watchdog already gave up; a stale releasing must not outlive it. */
    function expireIfReleasing(): void {
        const timeoutMs = options.keepaliveMs?.() ?? KEEPALIVE_TIMEOUT_MS;
        if (
            state.status === 'releasing'
            && state.releasedAt !== null
            && options.now() - state.releasedAt >= timeoutMs
        ) {
            toIdle();
        }
    }

    function dispatch(event: PttEvent): void {
        expireIfReleasing();

        switch (event.type) {
            case 'press':
            case 'latch':
                // The machine only ever knows one transmission; a second
                // keying while one is active (or being released) is ignored.
                if (state.status === 'idle') {
                    start(event.type === 'press' ? 'transmitting' : 'latched');
                }
                break;

            case 'stop':
                // A latched transmission ends with a plain `Transmit active:false`.
                if (state.status === 'latched' && state.token !== null) {
                    const token = state.token;
                    toIdle();
                    options.emit({ type: 'transmit', active: false, token });
                }
                break;

            case 'keepalive':
                // Only a keyed transmission extends itself, and only its own token.
                if ((state.status === 'transmitting' || state.status === 'latched') && state.token !== null) {
                    options.emit({ type: 'transmit', active: true, token: state.token });
                }
                break;

            case 'nack':
                // A nack only clears the transmission it names; a late nack
                // for an old token cannot stop a newer one.
                if (state.status !== 'idle' && state.token !== null && event.token === state.token) {
                    toIdle();
                }
                break;

            case 'release':
                // Every end goes through releasing so it survives a lost
                // connection; the stop is sent exactly once.
                if ((state.status === 'transmitting' || state.status === 'latched') && state.token !== null) {
                    state.status = 'releasing';
                    state.releasedAt = options.now();
                    options.emit({ type: 'stopTransmit', token: state.token });
                }
                break;

            case 'ack':
            case 'timeout':
                if (state.status === 'releasing') {
                    toIdle();
                }
                break;
        }
    }

    return { state, dispatch };
}
