/**
 * Unit tests for the PTT state machine (`PttMachine.ts`).
 *
 * The clock is injected and every effect is captured, so the suite is
 * instantaneous and deterministic (no timers, no network).
 */

import { deepEqual, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { KEEPALIVE_TIMEOUT_MS, createPttMachine } from '../../src/PttMachine.ts';

/** The safety reasons the web side ends a transmission with. */
const SAFETY_REASONS = [
    'unmount',
    'pagehide',
    'visibility',
    'socket',
    'interest',
    'dead',
    'respawn',
    'vehicle',
    'ended',
];

let tokenCounter = 0;

function makeClock(start = 0) {
    let time = start;

    return {
        now: () => time,
        advance: (ms) => {
            time += ms;
        },
        set: (value) => {
            time = value;
        },
    };
}

function makeMachine(tokens = []) {
    const clock = makeClock(0);
    const effects = [];
    let index = 0;

    const machine = createPttMachine({
        now: clock.now,
        emit: (effect) => {
            effects.push(effect);
        },
        makeToken: () => (index < tokens.length ? tokens[index++] : `tok-${++tokenCounter}`),
    });

    return {
        machine,
        effects,
        clock,
        ends: () => effects.filter(
            effect => effect.type === 'stopTransmit' || (effect.type === 'transmit' && effect.active === false),
        ),
    };
}

export const name = 'ptt-machine';
export const description = 'PTT state machine (injected clock, emitted effects)';

export async function run() {
    // 1. hold/release emits exactly one start and one end.
    {
        const { machine, effects } = makeMachine(['hold-1']);

        machine.dispatch({ type: 'press' });
        equal(machine.state.status, 'transmitting', 'press keys the radio');
        deepEqual(effects, [{ type: 'transmit', active: true, token: 'hold-1' }], 'the start is emitted once');

        machine.dispatch({ type: 'release', reason: 'user' });
        equal(machine.state.status, 'releasing', 'release goes through releasing');
        deepEqual(effects[1], { type: 'stopTransmit', token: 'hold-1' }, 'the end is a stopTransmit with the token');

        machine.dispatch({ type: 'release', reason: 'unmount' });
        equal(effects.length, 2, 'a duplicate release never re-sends the end');

        machine.dispatch({ type: 'ack' });
        equal(machine.state.status, 'idle', 'ack settles releasing to idle');
        equal(effects.length, 2, 'ack emits nothing');

        machine.dispatch({ type: 'release', reason: 'unmount' });
        equal(machine.state.status, 'idle', 'a release while idle is a no-op');
        equal(effects.length, 2, 'no further end is ever emitted');
    }

    // 2. latch/stop: the latch ends with one active:false.
    {
        const { machine, effects } = makeMachine(['latch-1']);

        machine.dispatch({ type: 'latch' });
        equal(machine.state.status, 'latched', 'latch latches the radio');
        deepEqual(effects, [{ type: 'transmit', active: true, token: 'latch-1' }], 'the start is emitted once');

        machine.dispatch({ type: 'stop' });
        equal(machine.state.status, 'idle', 'stop settles the latch to idle');
        deepEqual(effects[1], { type: 'transmit', active: false, token: 'latch-1' }, 'the latch ends with one active:false');

        machine.dispatch({ type: 'stop' });
        equal(effects.length, 2, 'a second stop is ignored');
    }

    // 3. keepalive fires only while keyed and with the current token.
    {
        const { machine, effects } = makeMachine(['ka-1']);

        machine.dispatch({ type: 'keepalive' });
        equal(effects.length, 0, 'keepalive while idle emits nothing');

        machine.dispatch({ type: 'press' });
        machine.dispatch({ type: 'keepalive' });
        deepEqual(effects[1], { type: 'transmit', active: true, token: 'ka-1' }, 'a keyed keepalive re-emits with the current token');

        machine.dispatch({ type: 'release', reason: 'user' });
        machine.dispatch({ type: 'keepalive' });
        equal(effects.length, 3, 'keepalive while releasing emits nothing');
    }

    // 4. every safety release reason ends the transmission exactly once.
    for (const reason of SAFETY_REASONS) {
        const { machine, ends } = makeMachine([`safe-${reason}`]);

        machine.dispatch({ type: 'press' });
        machine.dispatch({ type: 'release', reason });
        machine.dispatch({ type: 'release', reason });
        machine.dispatch({ type: 'timeout' });
        machine.dispatch({ type: 'release', reason });

        equal(ends().length, 1, `${reason}: the transmission ends exactly once`);
        equal(machine.state.status, 'idle', `${reason}: the machine settles to idle`);
    }

    // 5. a late nack for an old token cannot stop a newer transmission.
    {
        const { machine } = makeMachine(['old', 'new']);

        machine.dispatch({ type: 'press' });
        machine.dispatch({ type: 'release', reason: 'socket' });
        machine.dispatch({ type: 'ack' });
        machine.dispatch({ type: 'press' });
        equal(machine.state.token, 'new', 'the newer transmission has a new token');

        machine.dispatch({ type: 'nack', token: 'old' });
        equal(machine.state.status, 'transmitting', 'a stale nack leaves the newer transmission keyed');
        equal(machine.state.token, 'new', 'the newer token survives the stale nack');

        machine.dispatch({ type: 'nack', token: 'new' });
        equal(machine.state.status, 'idle', 'a matching nack clears the transmission');
    }

    // 6. releasing expires to idle after 6 s of injected time.
    {
        const { machine, clock } = makeMachine(['exp-1']);

        machine.dispatch({ type: 'press' });
        clock.set(1000);
        machine.dispatch({ type: 'release', reason: 'socket' });
        equal(machine.state.status, 'releasing', 'releasing survives a lost connection');

        clock.set(1000 + KEEPALIVE_TIMEOUT_MS - 1);
        machine.dispatch({ type: 'keepalive' });
        equal(machine.state.status, 'releasing', 'just under the timeout is still releasing');

        clock.set(1000 + KEEPALIVE_TIMEOUT_MS);
        machine.dispatch({ type: 'keepalive' });
        equal(machine.state.status, 'idle', 'the timeout expires releasing to idle');
    }

    // 7. the explicit timeout event settles releasing the same way.
    {
        const { machine } = makeMachine(['exp-2']);
        machine.dispatch({ type: 'press' });
        machine.dispatch({ type: 'release', reason: 'socket' });
        machine.dispatch({ type: 'timeout' });
        equal(machine.state.status, 'idle', 'an explicit timeout settles releasing');
    }

    // 8. press while a transmission is active is ignored.
    {
        const { machine, effects } = makeMachine(['one', 'two']);

        machine.dispatch({ type: 'press' });
        machine.dispatch({ type: 'press' });
        equal(machine.state.token, 'one', 'a second press while keyed is ignored');

        machine.dispatch({ type: 'release', reason: 'user' });
        machine.dispatch({ type: 'press' });
        equal(machine.state.token, 'one', 'a press while releasing is ignored');
        equal(effects.length, 2, 'no second transmission is started');
    }
}
