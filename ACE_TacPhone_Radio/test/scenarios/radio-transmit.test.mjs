/**
 * Game-side Radio transmit checks.
 *
 * Only the public request protocol is used. The test client plays the role
 * of a remote peer: it acquires the interest, latches a transmission with
 * `Transmit active:true`, keeps it alive, and verifies the invariants of the
 * single-transmission design.
 *
 * Covers:
 * 1. a latched transmission emits `Radio.Transmit active:true` with the
 *    test token, `source: "remote"` (the client is a non-local peer) and
 *    exactly one owner,
 * 2. a second latched radio replaces the first owner,
 * 3. `active:false` ends the transmission,
 * 4. a token mismatch does not end a newer transmission,
 * 5. releasing the interest force-ends within the watchdog window.
 *
 * The owner-replacement checks are skipped when the second radio is removed
 * from the loadout mid-run (a human in game, e.g. exiting a vehicle); a
 * radioGone for a radio that is still listed fails the test.
 *
 * Needs TFAR with at least one radio; skipped otherwise.
 *
 *   npm run test:radio -- --scenario radio-transmit --verbose
 */

import { assert, equal, isBoolean } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { skip } from '../../../ACE_TacPhone_Main/test/lib/skip.mjs';
import { WsTimeoutError } from '../../../ACE_TacPhone_Main/test/lib/ws-client.mjs';

export const name = 'radio-transmit';
export const kind = 'node';
export const description = 'single-owner latch/keepalive, token mismatch, interest force-end';

const RADIO_APP = 'ACE_TacPhone_Radio';
const RADIOS_INTEREST = 'ACE_TacPhone_Radio.radios';
const TRANSMIT_PUSH = 'Radio.Transmit';

/** SQF watchdog cadence; the interest release ends the transmission at once. */
const FORCE_END_TIMEOUT_MS = 8000;

function setInterest(client, active) {
    return client.request(
        'Interest.Set',
        { interest: RADIOS_INTEREST, active },
        { app: 'main' },
    );
}

/**
 * A `Transmit` request. A refusal with `inGameTransmit` (a human in the
 * shared game keying a radio) is a skip, not a failure: the single-
 * transmission invariants cannot be observed while the player holds the key.
 */
async function transmit(client, payload) {
    const reply = await client.request('Transmit', payload, { app: RADIO_APP });
    if (reply?.error === 'inGameTransmit') {
        skip('The player is keying a radio in game, so web transmits are refused');
    }
    return reply;
}

function assertTransmitPush(push, { active, radioId, token, source }) {
    equal(push.a, RADIO_APP, 'Radio.Transmit must be sent by the Radio app');
    equal(push.c, TRANSMIT_PUSH, 'The push command must be Radio.Transmit');
    isBoolean(push.active, 'Radio.Transmit.active must be a boolean');
    equal(push.active, active, `Radio.Transmit.active must be ${active}`);
    if (radioId !== undefined) {
        equal(push.radioId, radioId, 'Radio.Transmit.radioId must match');
    }
    if (token !== undefined) {
        equal(push.token, token, 'Radio.Transmit.token must match');
    }
    if (source !== undefined) {
        equal(push.source, source, `Radio.Transmit.source must be "${source}"`);
    }
    return push;
}

export async function run({ client, url, options, log }) {
    const timeout = options?.timeout ?? 8000;

    const available = await client.request('GetAvailableApps', {}, { app: 'main' }).catch(() => undefined);
    if (!available || !available[RADIO_APP]) {
        skip(`The running mission does not serve the ${RADIO_APP} app (old PBO?).`);
    }

    const acquired = await setInterest(client, true);
    equal(acquired?.ok, true, `Interest.Set active=true failed: ${JSON.stringify(acquired)}`);

    // The token of a transmission still open when the interest is released;
    // null when every owner already ended cleanly.
    let openToken = null;

    try {
        const state = await client.request('GetState', {}, { app: RADIO_APP });
        if (state?.ok === false) {
            skip(`GetState failed: ${JSON.stringify(state)}`);
        }

        if (state?.ready !== true || state.radios.length === 0) {
            skip('No usable radio is equipped; the transmit checks are skipped');
        }

        const [first, second] = state.radios;

        // The player's own in-game keying blocks every web Transmit
        // (`GVAR(inGameTx)` in SQF); a probe start detects that and takes
        // the skip path. A successful probe is stopped again before the real
        // checks run.
        const probeToken = `radio-transmit-probe-${Date.now()}`;
        const probe = await transmit(client, {
            radioId: first.id,
            channel: first.mainChannel,
            additional: false,
            active: true,
            token: probeToken,
        });
        equal(probe?.ok, true, `The probe Transmit failed: ${JSON.stringify(probe)}`);
        const probeEnd = await transmit(client, {
            radioId: first.id,
            channel: first.mainChannel,
            additional: false,
            active: false,
            token: probeToken,
        });
        equal(probeEnd?.ok, true, `The probe stop failed: ${JSON.stringify(probeEnd)}`);
        log?.('Probe transmit started and ended; the game is not keying in game');

        const tokenOne = `radio-transmit-${Date.now()}-1`;
        const tokenTwo = `radio-transmit-${Date.now()}-2`;
        const tokenThree = `radio-transmit-${Date.now()}-3`;

        // ---- latch the first radio ------------------------------------
        client.clearPushes([TRANSMIT_PUSH]);
        const startOne = await transmit(client, {
            radioId: first.id,
            channel: first.mainChannel,
            additional: false,
            active: true,
            token: tokenOne,
        });
        equal(startOne?.ok, true, `Transmit start failed: ${JSON.stringify(startOne)}`);

        const ownerOne = assertTransmitPush(
            await client.waitForPush(
                TRANSMIT_PUSH,
                (push) => push?.active === true && push?.radioId === first.id && push?.token === tokenOne,
                timeout,
            ),
            // The test client connects through the hub, so its frames are remote
            { active: true, radioId: first.id, token: tokenOne, source: 'remote' },
        );
        log?.(`Owner started: ${first.id} on channel ${ownerOne.channel} (token ${tokenOne.slice(-4)})`);

        // The keepalive extends the transmission with the same token.
        const keepalive = await transmit(client, {
            radioId: first.id,
            channel: first.mainChannel,
            additional: false,
            active: true,
            token: tokenOne,
        });
        equal(keepalive?.ok, true, `The keepalive failed: ${JSON.stringify(keepalive)}`);
        log?.('Keepalive with the same token accepted');

        // ---- a second latched radio replaces the owner ----------------
        // A mid-run radioGone can be legitimate: a human in game can change
        // the loadout while the test runs (exiting a vehicle drops its radio).
        // Re-check the state before failing; a radio that is really gone
        // takes the single-radio path below.
        let secondLatchOk = false;
        if (second !== undefined) {
            const startTwo = await transmit(client, {
                radioId: second.id,
                channel: second.mainChannel,
                additional: false,
                active: true,
                token: tokenTwo,
            });
            if (startTwo?.ok === true) {
                secondLatchOk = true;
            } else if (startTwo?.error === 'radioGone') {
                const now = await client.request('GetState', {}, { app: RADIO_APP });
                if (!(now?.radios ?? []).some((r) => r.id === second.id)) {
                    log?.(`The second radio ${second.id} was removed mid-run; the owner-replacement checks are skipped`);
                } else {
                    equal(startTwo?.ok, true, `The second latch failed: ${JSON.stringify(startTwo)}`);
                }
            } else {
                equal(startTwo?.ok, true, `The second latch failed: ${JSON.stringify(startTwo)}`);
            }
        }

        if (secondLatchOk) {
            // The first owner is ended exactly once, then the second owns.
            const endedOne = assertTransmitPush(
                await client.waitForPush(
                    TRANSMIT_PUSH,
                    (push) => push?.active === false && push?.radioId === first.id && push?.token === tokenOne,
                    timeout,
                ),
                // The stop echoes the start's source from the tx hashmap
                { active: false, radioId: first.id, source: 'remote' },
            );
            equal(endedOne.token, tokenOne, 'The end of the first owner must carry its token');

            const ownerTwo = assertTransmitPush(
                await client.waitForPush(
                    TRANSMIT_PUSH,
                    (push) => push?.active === true && push?.radioId === second.id && push?.token === tokenTwo,
                    timeout,
                ),
                { active: true, radioId: second.id, token: tokenTwo },
            );
            log?.(`Owner replaced by ${second.id} (token ${ownerTwo.token.slice(-4)})`);

            // ---- a token mismatch does not end the newer transmission --
            client.clearPushes([TRANSMIT_PUSH]);
            const mismatched = await transmit(client, {
                radioId: second.id,
                channel: second.mainChannel,
                additional: false,
                active: false,
                token: 'stale-token',
            });
            // A stale end matches no open transmission: SQF answers ok and
            // nothing is ended (the timeout check below proves that).
            equal(mismatched?.ok, true, 'The stale-token end is accepted (and ignored)');

            let staleEnded = null;
            try {
                await client.waitForPush(
                    TRANSMIT_PUSH,
                    (push) => push?.active === false && push?.radioId === second.id && push?.token === tokenTwo,
                    3000,
                );
            } catch (error) {
                staleEnded = error;
            }

            assert(
                staleEnded instanceof WsTimeoutError,
                'A stale token must not end the newer transmission',
            );
            log?.('A stale token did not end the newer transmission');

            // ---- the matching token ends it ------------------------------
            const stopTwo = await transmit(client, {
                radioId: second.id,
                channel: second.mainChannel,
                additional: false,
                active: false,
                token: tokenTwo,
            });
            equal(stopTwo?.ok, true, `The matching end failed: ${JSON.stringify(stopTwo)}`);

            assertTransmitPush(
                await client.waitForPush(
                    TRANSMIT_PUSH,
                    (push) => push?.active === false && push?.radioId === second.id && push?.token === tokenTwo,
                    timeout,
                ),
                { active: false, radioId: second.id, token: tokenTwo },
            );
            log?.('The matching token ended the second owner');
            // Both owners ended cleanly; the release has nothing to force-end.
        } else {
            if (second === undefined) {
                log?.('Only one radio is equipped; the owner-replacement checks are skipped');
            }

            // Restart the first radio with a fresh token for the end checks.
            client.clearPushes([TRANSMIT_PUSH]);
            const restart = await transmit(client, {
                radioId: first.id,
                channel: first.mainChannel,
                additional: false,
                active: true,
                token: tokenThree,
            });
            equal(restart?.ok, true, `The restart failed: ${JSON.stringify(restart)}`);

            assertTransmitPush(
                await client.waitForPush(TRANSMIT_PUSH, (push) => push?.active === true && push?.token === tokenThree, timeout),
                { active: true, radioId: first.id, token: tokenThree },
            );
            log?.(`Owner restarted with token ${tokenThree.slice(-4)}`);
            openToken = tokenThree;
        }
    } finally {
        // Releasing the interest is the backstop for a still-open transmission.
        await setInterest(client, false).catch(() => undefined);
    }

    // ---- the release force-ends whatever is still open -----------------
    if (openToken === null) {
        log?.('Every owner ended cleanly; the force-end check has nothing to wait for');
    } else {
        try {
            // The open transmission carries the restart token; a concurrent
            // session's end push for another transmission must not satisfy it.
            await client.waitForPush(TRANSMIT_PUSH, (push) => push?.active === false && push?.token === openToken, FORCE_END_TIMEOUT_MS);
            log?.('Releasing the interest force-ended the transmission');
        } catch (error) {
            assert(error instanceof WsTimeoutError, 'The force-end produced an unexpected error');
            throw new Error('No Radio.Transmit active:false after releasing the interest (watchdog window exceeded)');
        }
    }

}
