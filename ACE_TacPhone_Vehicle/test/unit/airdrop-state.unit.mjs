/**
 * Unit tests for the airdrop state machine (`airdropState.ts`).
 *
 * The machine is the shared contract between the module (push application,
 * backup timer) and the panel (countdown, fill, lockout): a drop is due for
 * a forced 'not confirmed' cancel exactly at `duration + grace`, terminal
 * states are stable, a cargo push missing the in-progress item clears the
 * state (self-heal), and the countdown/percent maths hold including a
 * duration of 0. Every clock is injected; no real timers, no Date.now().
 */

import { assert, equal, isNumber, isType } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    AIRDROP_BACKUP_GRACE_MS,
    AIRDROP_ERROR_NOT_CONFIRMED,
    cancelAirdrop,
    finishAirdrop,
    forceUnconfirmed,
    isActive,
    isBackupDue,
    progressPercent,
    remainingMs,
    selfHeal,
    startAirdrop,
} from '../../src/airdropState.ts';

export const name = 'airdrop-state';
export const description = 'start/terminal transitions, backup deadline, self-heal, countdown maths';

const T0 = 1_000_000;
const DURATION = 2.5; // seconds, a size-1 item
const DEADLINE_MS = DURATION * 1000 + AIRDROP_BACKUP_GRACE_MS;

/** A freshly started drop of the given duration at T0. */
function started(duration = DURATION) {
    return startAirdrop('Crate_01_F', duration, T0);
}

export async function run() {
    // 1. start: idle -> inProgress, fields stamped, duration kept only when
    //    finite and non-negative.
    {
        const state = started();
        equal(state.state, 'inProgress', 'start produces inProgress');
        equal(state.item, 'Crate_01_F', 'start keeps the item id');
        equal(state.startedAtMs, T0, 'start stamps the injected clock');
        equal(state.duration, DURATION, 'start keeps a valid duration');
        equal(state.error, undefined, 'start carries no error');

        equal(startAirdrop('x', 0, T0).duration, 0, 'a duration of 0 is kept (instant drop)');
        equal(startAirdrop('x', -1, T0).duration, undefined, 'a negative duration is dropped');
        equal(startAirdrop('x', Number.NaN, T0).duration, undefined, 'a non-finite duration is dropped');
        equal(startAirdrop('x', undefined, T0).duration, undefined, 'a missing duration stays missing');
    }

    // 2. Backup deadline: before the deadline the drop is not due and the
    //    forced cancel is a no-op; at exactly duration + grace it fires.
    {
        const state = started();
        equal(isBackupDue(state, T0 + DEADLINE_MS - 1), false, 'one ms before the deadline the drop is not backup-due');
        equal(forceUnconfirmed(state, T0 + DEADLINE_MS - 1), null, 'before the deadline the forced cancel is a no-op');

        equal(isBackupDue(state, T0 + DEADLINE_MS), true, `at exactly duration + ${AIRDROP_BACKUP_GRACE_MS} ms the drop is backup-due`);

        const forced = forceUnconfirmed(state, T0 + DEADLINE_MS);
        assert(forced !== null, 'at the deadline the forced cancel produces a state');
        equal(forced.state, 'cancelled', 'the forced cancel is a cancelled state');
        equal(forced.error, AIRDROP_ERROR_NOT_CONFIRMED, 'the forced cancel cites not confirmed');
        equal(forced.error, 'not confirmed', 'the web-side error string is literally "not confirmed"');
        equal(forced.item, 'Crate_01_F', 'the forced cancel keeps the item');
        equal(forced.startedAtMs, T0, 'the forced cancel keeps the start stamp');
        equal(forced.duration, DURATION, 'the forced cancel keeps the duration');

        const later = forceUnconfirmed(state, T0 + DEADLINE_MS + 60_000);
        assert(later !== null, 'far past the deadline the forced cancel still fires');
        equal(later.state, 'cancelled', 'far past the deadline the state is cancelled');
    }

    // 3. Terminal states are stable under further force-expiry.
    {
        const dropped = finishAirdrop(started(), T0 + 10_000);
        equal(dropped.state, 'dropped', 'finishAirdrop is a dropped state');
        equal(isBackupDue(dropped, T0 + 10_000 + DEADLINE_MS), false, 'a dropped state is never backup-due');
        equal(forceUnconfirmed(dropped, T0 + 10_000 + DEADLINE_MS + 60_000), null, 'a dropped state is stable under further force-expiry');

        const cancelled = cancelAirdrop(started(), 'aborted', T0 + 10_000);
        equal(cancelled.state, 'cancelled', 'cancelAirdrop is a cancelled state');
        equal(cancelled.error, 'aborted', 'cancelAirdrop carries the game error');
        equal(forceUnconfirmed(cancelled, T0 + 10_000 + DEADLINE_MS + 60_000), null, 'a cancelled state is stable under further force-expiry');

        equal(cancelAirdrop(started(), undefined, T0).error, undefined, 'a cancel without an error carries none');
        equal(cancelAirdrop(started(), '', T0).error, undefined, 'an empty error string is dropped');
    }

    // 4. Self-heal against a cargo push: a missing in-progress item clears
    //    the state; a still-listed item (and terminal states) is kept.
    {
        const listed = ['Crate_01_F', 'RoadCone_F'];
        const listedState = started();
        const keptListed = selfHeal(listedState, listed, T0 + 1000);
        assert(keptListed === listedState, 'an in-progress item still in the list is kept unchanged (same state)');
        equal(selfHeal(started(), ['RoadCone_F'], T0 + 1000), null, 'an in-progress item missing from the list clears the state');
        equal(selfHeal(undefined, listed, T0), null, 'no state stays cleared');

        const dropped = finishAirdrop(started(), T0);
        const kept = selfHeal(dropped, ['RoadCone_F'], T0 + 1000);
        assert(kept !== null && kept.state === 'dropped', 'a terminal state is not cleared by a missing item (the push flow owns it)');
    }

    // 5. The active predicate blocks: only inProgress blocks, and null/
    //    undefined never block.
    {
        equal(isActive(started()), true, 'an in-progress drop is active (blocking)');
        equal(isActive(finishAirdrop(started(), T0 + 10_000)), false, 'a dropped drop is not active');
        equal(isActive(cancelAirdrop(started(), 'aborted', T0)), false, 'a cancelled drop is not active');
        equal(isActive(undefined), false, 'an absent drop is not active');
        equal(isActive(null), false, 'a cleared drop is not active');
    }

    // 6. Remaining-ms math: clamped at both ends, 0 for terminal states.
    {
        const state = started();
        equal(remainingMs(state, T0), DURATION * 1000, 'at start the full duration remains');
        equal(remainingMs(state, T0 + 500), 2000, '500 ms in: 2 s of a 2.5 s drop remain');
        equal(remainingMs(state, T0 + DURATION * 1000), 0, 'at the duration deadline nothing remains');
        equal(remainingMs(state, T0 + DURATION * 1000 + 1234), 0, 'past the duration deadline the remainder is clamped to 0');
        equal(remainingMs(finishAirdrop(state, T0 + 9000), T0 + 9001), 0, 'a terminal state reports 0 remaining');

        // A missing or 0 duration is instant.
        const instant = startAirdrop('Crate_01_F', 0, T0);
        equal(remainingMs(instant, T0), 0, 'a duration of 0 leaves nothing to wait for');
        const undated = startAirdrop('Crate_01_F', undefined, T0);
        equal(remainingMs(undated, T0 + 100), 0, 'a missing duration leaves nothing to wait for');
    }

    // 7. Progress-percent math: 0 at start, 100 at the deadline, clamped,
    //    instant for duration 0 / missing, and terminal states read 100.
    {
        const state = started();
        equal(progressPercent(state, T0), 0, 'at start the progress is 0 %');
        equal(progressPercent(state, T0 + 625), 25, 'a quarter of the way in reads 25 %');
        equal(progressPercent(state, T0 + DURATION * 1000), 100, 'at the duration deadline the progress is 100 %');
        equal(progressPercent(state, T0 + DURATION * 1000 + 9999), 100, 'past the deadline the progress is clamped to 100 %');
        equal(progressPercent(finishAirdrop(state, T0 + 9000), T0 + 9000), 100, 'a terminal state reads 100 %');

        equal(progressPercent(startAirdrop('x', 0, T0), T0), 100, 'a duration of 0 is instant (100 %)');
        equal(progressPercent(startAirdrop('x', undefined, T0), T0), 100, 'a missing duration is instant (100 %)');

        // A duration-less drop is backup-due after the plain grace period.
        const undated = startAirdrop('x', undefined, T0);
        equal(isBackupDue(undated, T0 + AIRDROP_BACKUP_GRACE_MS - 1), false, 'without a duration the deadline is the plain grace minus one ms: not due');
        equal(isBackupDue(undated, T0 + AIRDROP_BACKUP_GRACE_MS), true, 'without a duration the deadline is the plain grace');
        isNumber(remainingMs(state, T0 + 100), 'number', 'remainingMs returns a number');
        isType(progressPercent(state, T0 + 100), 'number', 'progressPercent returns a number');
    }

    // 8. The grace constant is the contract the backup timer and the game
    //    error string share.
    {
        equal(AIRDROP_BACKUP_GRACE_MS, 5000, 'the backup grace stays 5 s');
        equal(AIRDROP_ERROR_NOT_CONFIRMED, 'not confirmed', 'the web-side error stays "not confirmed"');
    }
}
