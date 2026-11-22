/**
 * Unit tests for the client-side control gate (`controlGating.ts`).
 *
 * The gate is the last client-side filter before a `Do` reaches the game, so
 * its decision order and budgets are the contract: no-capability beats
 * repeat, repeat beats rate-limited; `check()` is side-effect free (it
 * stamps no request and consumes no rate budget); and `reset()` clears both.
 * Every clock is injected.
 */

import { assert, equal, isType } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    COMMANDS_PER_SECOND,
    ControlGate,
    REPEAT_SUPPRESS_MS,
} from '../../src/controlGating.ts';

export const name = 'control-gating';
export const description = 'capability table, repeat suppression, rate limit, check() purity';

/** A full capability set; the table tests flip or delete single flags. */
function caps(overrides = {}) {
    return {
        class: 'CH-47F',
        displayName: 'CH-47F Chinook',
        picture: 'air\\CH-47F\\icon_CO.paa',
        isAir: true,
        isHelicopter: true,
        canGear: true,
        canLight: true,
        canCollisionLight: true,
        canAutoHover: true,
        canSlingLoad: true,
        canActiveSensors: true,
        canWheelsBrake: true,
        ...overrides,
    };
}

/** Convenience wrapper with the gate's default arguments filled in. */
function check(gate, action, options = {}) {
    // `in` (not destructuring defaults) so an explicit `capabilities: undefined`
    // stays undefined - the "on foot" case the table tests below.
    const requestedState = options.requestedState ?? true;
    const capabilities = 'capabilities' in options ? options.capabilities : caps();
    const currentState = options.currentState ?? false;
    const nowMs = options.nowMs ?? 1000;
    return gate.check(action, requestedState, capabilities, currentState, nowMs);
}

/**
 * Action -> capability flag, the display order of the switch grid.
 * `Hook` is gated on `canSlingLoad`, the key the gate reads and the key
 * `types.ts` / `VehicleModule.sanitizeCapabilities` expose (consistent).
 */
const CAPABILITY_TABLE = [
    ['Gear', 'canGear'],
    ['Light', 'canLight'],
    ['CollisionLight', 'canCollisionLight'],
    ['AutoHover', 'canAutoHover'],
    ['Hook', 'canSlingLoad'],
    ['ActiveSensors', 'canActiveSensors'],
    ['WheelsBrake', 'canWheelsBrake'],
];

export async function run() {
    // 1. The capability table: every flag gates its action when false and
    //    when deleted; an absent capability set (on foot) gates everything
    //    except Engine.
    const gate = new ControlGate();
    for (const [action, flag] of CAPABILITY_TABLE) {
        equal(check(gate, action).allowed, true, `${action} is allowed while ${flag} is true`);

        const blocked = check(gate, action, { capabilities: caps({ [flag]: false }) });
        equal(blocked.allowed, false, `${action} is rejected when ${flag} is false`);
        equal(blocked.reason, 'no-capability', `${action} cites no-capability when ${flag} is false`);

        const deleted = caps();
        delete deleted[flag];
        equal(check(gate, action, { capabilities: deleted }).reason, 'no-capability', `${action} is blocked when ${flag} is missing`);

        equal(check(gate, action, { capabilities: undefined }).reason, 'no-capability', `${action} is blocked without a capability set (on foot)`);
    }

    equal(check(gate, 'Engine').allowed, true, 'Engine needs no capability flag');
    equal(check(gate, 'Engine', { capabilities: undefined }).allowed, true, 'Engine is allowed without a capability set');

    // 2. Decision order: capability -> repeat -> rate.
    {
        const order = new ControlGate();
        equal(
            check(order, 'Gear', { capabilities: caps({ canGear: false }) }).reason,
            'no-capability',
            'no-capability is checked before repeat and rate',
        );

        order.recordRequest('Gear', 990);
        for (const at of [995, 996, 997, 998, 999]) {
            order.record('Gear', at);
        }
        equal(
            check(order, 'Gear', { currentState: true, nowMs: 1000 }).reason,
            'repeat',
            'repeat is checked before rate-limited',
        );
    }

    // 3. Repeat suppression: same requested state the game already reports,
    //    requested within REPEAT_SUPPRESS_MS.
    {
        const repeat = new ControlGate();
        repeat.recordRequest('Gear', 1000);
        equal(check(repeat, 'Gear', { currentState: true, nowMs: 1000 }).reason, 'repeat', 're-requesting the confirmed state at the same instant is a repeat');
        equal(check(repeat, 'Gear', { currentState: true, nowMs: 1100 }).reason, 'repeat', `within ${REPEAT_SUPPRESS_MS} ms the repeat is suppressed`);
        equal(check(repeat, 'Gear', { currentState: true, nowMs: 1000 + REPEAT_SUPPRESS_MS }).reason, 'repeat', `at exactly ${REPEAT_SUPPRESS_MS} ms the repeat is still suppressed (<=)`);
        equal(check(repeat, 'Gear', { currentState: true, nowMs: 1000 + REPEAT_SUPPRESS_MS + 1 }).allowed, true, `one ms past ${REPEAT_SUPPRESS_MS} ms the request is allowed again`);
        equal(check(repeat, 'Gear', { currentState: false, nowMs: 1100 }).allowed, true, 'a different game-confirmed state is not a repeat');
        equal(check(repeat, 'Gear', { currentState: true, requestedState: false, nowMs: 1100 }).allowed, true, 'a different requested state is not a repeat');
    }

    // 4. Rate limit: at most COMMANDS_PER_SECOND executions in the last 1000 ms.
    {
        const rate = new ControlGate();
        for (const at of [1000, 1020, 1040, 1060, 1160]) {
            rate.record('Engine', at);
        }
        equal(check(rate, 'Engine', { nowMs: 1180 }).reason, 'rate-limited', `${COMMANDS_PER_SECOND} executions in the last second block the next one`);
        equal(check(rate, 'Engine', { nowMs: 1180 }).reason, 'rate-limited', 'a second check does not consume budget (check is side-effect free)');
        equal(check(rate, 'Engine', { nowMs: 2001 }).allowed, true, 'after the window slides past the oldest executions the budget recovers');
        equal(check(rate, 'Engine', { nowMs: 2002 }).allowed, true, 'the extra checks above did not consume the budget');
        rate.record('Engine', 2001);
        equal(check(rate, 'Engine', { nowMs: 2001 }).reason, 'rate-limited', 'one new execution refills the full window');
    }

    // 5. Purity: recordRequest feeds only the repeat suppression, and check
    //    neither stamps nor consumes.
    {
        const purity = new ControlGate();
        purity.recordRequest('Gear', 1000);
        equal(check(purity, 'Gear', { nowMs: 1001 }).allowed, true, 'a recorded request does not consume rate budget');
        equal(check(purity, 'Gear', { currentState: true, nowMs: 1001 }).reason, 'repeat', 'the recorded request still feeds the repeat suppression');
    }

    // 6. reset() clears both the repeat stamp and the rate budget.
    {
        const reset = new ControlGate();
        reset.recordRequest('Gear', 1000);
        for (const at of [1000, 1020, 1040, 1060, 1160]) {
            reset.record('Gear', at);
        }
        reset.reset();
        equal(check(reset, 'Gear', { currentState: true, nowMs: 1100 }).allowed, true, 'reset clears the repeat stamp');
        equal(check(reset, 'Gear', { nowMs: 1180 }).allowed, true, 'reset clears the rate budget');
    }

    // 7. Decision shape and the stable budgets.
    {
        const decision = check(new ControlGate(), 'Engine');
        isType(decision.allowed, 'boolean', 'the decision carries a boolean allowed flag');
        assert(decision.reason === undefined, 'an allowed decision carries no reason');
        equal(COMMANDS_PER_SECOND, 5, 'the rate limit stays 5 commands per second');
        equal(REPEAT_SUPPRESS_MS, 200, 'the repeat suppression window stays 200 ms');
    }
}
