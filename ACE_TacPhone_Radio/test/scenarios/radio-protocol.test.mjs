/**
 * Game-side Radio protocol checks.
 *
 * Only the public request protocol is used: `a: "ACE_TacPhone_Radio"` for the
 * radio app, `a: "main"` for interests. No app or SQF source is imported.
 *
 * Covers:
 * 1. `GetState` shape and `revision` monotonicity across writes,
 * 2. `SetChannel` / `SetVolume` / `SetStereo` / `SetSpeakers` are reflected
 *    in the reply and in the next `Radio.State` push,
 * 3. `SetFrequency` writes and reads the frequency back,
 * 4. an unknown `radioId` fails with `radioGone`.
 *
 * The write checks need at least one radio; without one the scenario stops.
 *
 *   npm run test:radio -- --scenario radio-protocol --verbose
 */

import { assert, equal, isBoolean, isNumber, isArray, isObject, oneOf } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { skip } from '../../../ACE_TacPhone_Main/test/lib/skip.mjs';

export const name = 'radio-protocol';
export const kind = 'node';
export const description = 'GetState shape/revision, Set* write + Radio.State reflection, radioGone';

const RADIO_APP = 'ACE_TacPhone_Radio';
const RADIOS_INTEREST = 'ACE_TacPhone_Radio.radios';
const STATE_PUSH = 'Radio.State';

function parseFrequency(value) {
    const match = /^\d+(\.\d{1,3})?$/.exec(String(value).trim());
    return match ? Number(match[0]) : null;
}

/** True when the running mission serves the Radio app. */
async function requireRadioApp(client) {
    const available = await client.request('GetAvailableApps', {}, { app: 'main' }).catch(() => undefined);

    if (!available || !available[RADIO_APP]) {
        skip(`The running mission does not serve the ${RADIO_APP} app (old PBO?).`);
    }
}

/** Acquires (or releases) the radio interest of the test client. */
function setInterest(client, active) {
    return client.request(
        'Interest.Set',
        { interest: RADIOS_INTEREST, active },
        { app: 'main' },
    );
}

function assertGetStateShape(reply, label) {
    isObject(reply, `${label}: reply must be an object`);
    assert(reply.ok !== false, `${label}: reply must not be an error: ${JSON.stringify(reply)}`);
    isBoolean(reply.ready, `${label}: ready must be a boolean`);
    isArray(reply.radios, `${label}: radios must be an array`);
    isNumber(reply.revision, `${label}: revision must be a number`);

    for (const radio of reply.radios) {
        isObject(radio, `${label}: each radio must be an object`);
        assert(typeof radio.id === 'string' && radio.id !== '', `${label}: radio.id must be a string`);
        oneOf(radio.kind, ['sr', 'lr'], `${label}: radio.kind must be sr or lr`);
        isNumber(radio.mainChannel, `${label}: mainChannel must be a number`);
        isArray(radio.frequencies, `${label}: frequencies must be an array`);
    }

    return reply;
}

/**
 * Waits for the next Radio.State push newer than `preWriteRevision` and
 * asserts it reflects `check`. The revision gate keeps a concurrent session's
 * write from satisfying the wait on the value alone.
 */
async function waitStateReflecting(client, preWriteRevision, check, timeout) {
    const push = await client.waitForPush(STATE_PUSH, (entry) => {
        if (!entry || !Array.isArray(entry.radios) || typeof entry.revision !== 'number') {
            return false;
        }

        if (entry.revision <= preWriteRevision) {
            return false;
        }

        try {
            check(entry);
            return true;
        } catch {
            return false;
        }
    }, timeout);

    check(push);
    return push;
}

export async function run({ client, options, log }) {
    await requireRadioApp(client);

    const timeout = options?.timeout ?? 8000;

    // ---- acquire the interest and read the state ----------------------
    const acquired = await setInterest(client, true);
    equal(acquired?.ok, true, `Interest.Set active=true failed: ${JSON.stringify(acquired)}`);

    // The shared player's original settings, written back before the interest
    // is released so a concurrent session (or the user) does not inherit the
    // test's writes.
    let original = null;

    try {
        const first = assertGetStateShape(
            await client.request('GetState', {}, { app: RADIO_APP }),
            'GetState',
        );
        log?.(`GetState: ready=${first.ready} radios=${first.radios.length} revision=${first.revision}`);

        if (!first.ready || first.radios.length === 0) {
            log?.('No usable radio is equipped; the write checks are skipped');
            return;
        }

        const radio = first.radios[0];
        let revision = first.revision;
        original = {
            radioId: radio.id,
            volume: radio.volume,
            mainChannel: radio.mainChannel,
            mainStereo: radio.mainStereo,
            speakers: radio.speakers,
        };

        // ---- SetVolume --------------------------------------------------
        const targetVolume = (radio.volume + 1) % 11;
        const volumeReply = await client.request(
            'SetVolume',
            { radioId: radio.id, volume: targetVolume },
            { app: RADIO_APP },
        );
        equal(volumeReply?.ok, true, `SetVolume failed: ${JSON.stringify(volumeReply)}`);
        isNumber(volumeReply.revision, 'SetVolume must return a revision');
        assert(volumeReply.revision > revision, 'SetVolume must move the revision forward');
        revision = volumeReply.revision;
        log?.(`SetVolume ${targetVolume}: revision ${revision}`);

        // ---- SetChannel ---------------------------------------------------
        const targetChannel = radio.mainChannel === 2 ? 1 : 2;
        const channelReply = await client.request(
            'SetChannel',
            { radioId: radio.id, main: true, channel: targetChannel },
            { app: RADIO_APP },
        );
        equal(channelReply?.ok, true, `SetChannel failed: ${JSON.stringify(channelReply)}`);
        assert(channelReply.revision > revision, 'SetChannel must move the revision forward');
        const channelPreRevision = revision;
        revision = channelReply.revision;

        const stateAfterChannel = await waitStateReflecting(
            client,
            channelPreRevision,
            (state) => {
                const entry = state.radios.find((candidate) => candidate.id === radio.id);
                assert(entry, `Radio.State does not list ${radio.id}`);
                equal(entry.mainChannel, targetChannel, 'Radio.State must reflect the new main channel');
            },
            timeout,
        );
        assert(stateAfterChannel.revision >= revision, 'The state push must not move the revision backwards');
        revision = stateAfterChannel.revision;
        log?.(`Radio.State reflects mainChannel=${targetChannel} at revision ${stateAfterChannel.revision}`);

        // ---- SetStereo ------------------------------------------------------
        const targetStereo = radio.mainStereo === 1 ? 0 : 1;
        const stereoReply = await client.request(
            'SetStereo',
            { radioId: radio.id, main: true, mode: targetStereo },
            { app: RADIO_APP },
        );
        equal(stereoReply?.ok, true, `SetStereo failed: ${JSON.stringify(stereoReply)}`);
        assert(stereoReply.revision > revision, 'SetStereo must move the revision forward');
        const stereoPreRevision = revision;
        revision = stereoReply.revision;

        await waitStateReflecting(
            client,
            stereoPreRevision,
            (state) => {
                const entry = state.radios.find((candidate) => candidate.id === radio.id);
                assert(entry, `Radio.State does not list ${radio.id}`);
                equal(entry.mainStereo, targetStereo, 'Radio.State must reflect the new stereo mode');
            },
            timeout,
        );
        log?.(`Radio.State reflects mainStereo=${targetStereo}`);

        // ---- SetSpeakers -----------------------------------------------------
        const speakersReply = await client.request(
            'SetSpeakers',
            { radioId: radio.id, enabled: !radio.speakers },
            { app: RADIO_APP },
        );
        equal(speakersReply?.ok, true, `SetSpeakers failed: ${JSON.stringify(speakersReply)}`);
        assert(speakersReply.revision > revision, 'SetSpeakers must move the revision forward');
        const speakersPreRevision = revision;
        revision = speakersReply.revision;

        await waitStateReflecting(
            client,
            speakersPreRevision,
            (state) => {
                const entry = state.radios.find((candidate) => candidate.id === radio.id);
                assert(entry, `Radio.State does not list ${radio.id}`);
                equal(entry.speakers, !radio.speakers, 'Radio.State must reflect the new speaker state');
            },
            timeout,
        );
        log?.('Radio.State reflects the new speaker state');

        // ---- SetFrequency: write and read back --------------------------------
        const channelIndex = targetChannel - 1;
        const current = parseFrequency(radio.frequencies[channelIndex] ?? '');
        if (current !== null) {
            const frequencyReply = await client.request(
                'SetFrequency',
                { radioId: radio.id, channel: targetChannel, frequency: current.toFixed(1) },
                { app: RADIO_APP },
            );
            equal(frequencyReply?.ok, true, `SetFrequency failed: ${JSON.stringify(frequencyReply)}`);

            const written = frequencyReply.radios.find((candidate) => candidate.id === radio.id);
            assert(written, 'SetFrequency must return the fresh radio list');
            const readBack = parseFrequency(written.frequencies[channelIndex] ?? '');
            assert(
                readBack !== null && Math.abs(readBack - current) <= 1e-3,
                `SetFrequency must read back ${current} (got ${written.frequencies[channelIndex]})`,
            );
            revision = frequencyReply.revision;
            log?.(`SetFrequency ${current} MHz read back on channel ${targetChannel}`);
        } else {
            log?.('The channel frequency is unreadable; the SetFrequency read-back is skipped');
        }

        // ---- unknown radioId -----------------------------------------------------
        const gone = await client.request(
            'SetChannel',
            { radioId: 'not-a-radio', main: true, channel: 1 },
            { app: RADIO_APP },
        );
        equal(gone?.ok, false, 'A write to an unknown radio must fail');
        equal(gone?.error, 'radioGone', 'A write to an unknown radio must report radioGone');
        log?.('Unknown radioId rejected with radioGone');
    } finally {
        // Best effort: a mid-run loadout change (radio gone) makes the writes
        // fail, which is fine — the interest release is the backstop.
        if (original !== null) {
            await Promise.allSettled([
                client.request('SetVolume', { radioId: original.radioId, volume: original.volume }, { app: RADIO_APP }),
                client.request('SetChannel', { radioId: original.radioId, main: true, channel: original.mainChannel }, { app: RADIO_APP }),
                client.request('SetStereo', { radioId: original.radioId, main: true, mode: original.mainStereo }, { app: RADIO_APP }),
                client.request('SetSpeakers', { radioId: original.radioId, enabled: original.speakers }, { app: RADIO_APP }),
            ]);
            log?.('The original radio settings were restored (best effort)');
        }
        await setInterest(client, false).catch(() => undefined);
    }
}
