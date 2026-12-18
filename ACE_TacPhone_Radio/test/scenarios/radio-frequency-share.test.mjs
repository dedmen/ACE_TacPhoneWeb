/**
 * Browser check for sharing a radio frequency through the Messenger UI.
 *
 * Complementary to `radio-protocol` (which drives the Radio service directly):
 * this scenario proves the real user path — Radio card → `Share frequency` →
 * Messenger target selector → chat card → the tuned radio.
 *
 * It is modeled on `ACE_TacPhone_Map/test/scenarios/gps-shared-messenger.test.mjs`
 * and needs a `__A3_DEBUG__` game: fake players and the Messenger debug
 * toolbar. A missing Messenger app or a share dialog that never appears is
 * reported as SKIP, so the Radio suite stays usable without it.
 *
 * The chat object is checked by capturing the outgoing `SendMessage` request;
 * the payload is small (well under the 512-character gzip threshold), so it is
 * expected to stay plain on the wire. The envelope branch is still decoded for
 * forward compatibility.
 *
 * The created room and its message stay in the session (the scenario never
 * resets the Messenger database, so a running mission keeps its other rooms).
 *
 *   npm run test:radio -- --scenario radio-frequency-share --slow
 */

import { gunzipSync } from 'node:zlib';

import { assert, equal, isNumber, isString } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    activatePanelTab,
    openAppThroughChooser,
    requestApp,
} from '../../../ACE_TacPhone_Main/test/lib/host-page.mjs';
import { skip } from '../../../ACE_TacPhone_Main/test/lib/skip.mjs';
import {
    getRadioTestState,
    getRootAttributes,
    openRadioPage,
    pageT,
    waitForPageT,
} from '../lib/radio-page.mjs';

export const name = 'radio-frequency-share';
export const kind = 'browser';
export const description = 'Share frequency -> Messenger card -> tune dialog -> apply on the picked channel (debug game)';

const RADIO_PANEL_ID = 'ACE_TacPhone_Radio';
const FREQUENCY_OBJECT_KIND = 'radio.frequency';
/** Property that marks a compressed chat object on the wire. */
const ENVELOPE_KEY = '__tacphoneObject';
/** Wait for the Messenger share dialog; a missing one is a skip. */
const DIALOG_TIMEOUT_MS = 15000;

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Mirrors the app's `parseFrequency` + `formatFrequency`: plain decimals
 * with at most 3 places, rounded to the one decimal TFAR stores with a
 * collapsed zero, `"--"` for everything else (the dialog's
 * `data-tune-current` value).
 */
function formatChannelFrequency(raw) {
    const text = String(raw ?? '').trim();
    if (!/^\d+(\.\d{1,3})?$/.test(text)) {
        return '--';
    }
    const rounded = Math.round(Number(text) * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Decodes a compressed chat envelope, when present. */
function objectPayload(object) {
    const envelope = object[ENVELOPE_KEY];
    if (!envelope) {
        return object;
    }

    equal(envelope.v, 1, 'The object envelope should be version 1');
    equal(envelope.codec, 'gzip', 'The object envelope should use gzip');
    equal(envelope.enc, 'base64', 'The object envelope should be base64');
    assert(typeof envelope.d === 'string' && envelope.d !== '', 'The object envelope needs a payload');
    return JSON.parse(gunzipSync(Buffer.from(envelope.d, 'base64')).toString('utf8'));
}

export async function run({ pageUrl, options, log }) {
    const { browser, page, consoleErrors } = await openRadioPage({
        pageUrl,
        headed: options?.headed === true,
        slowMo: options?.slow ?? 0,
        log,
    });

    try {
        // ---- a usable TFAR radio is required ----------------------------
        // `unknown` is not a decision: wait for the first GetState reply.
        await page.waitForFunction(() => {
            const value = document.querySelector('[data-tfar]')?.getAttribute('data-tfar');
            return value === 'absent-radios' || value === 'ready';
        }, null, { timeout: 30000 });
        const attributes = await getRootAttributes(page);
        if (attributes?.tfar !== 'ready') {
            skip(`No usable radio (data-tfar="${attributes?.tfar ?? 'missing'}"); the share checks are skipped`);
        }

        // The debug hook is installed only on dev pages and in debug games;
        // on a non-debug page reached via --page-url the scenario is a SKIP.
        const state = await getRadioTestState(page);
        if (!state || !state.snapshot) {
            skip('The debug radio hook is missing (non-debug page or game); the share checks are skipped');
        }
        const radio = state.snapshot.radios?.[0];
        assert(radio, 'The panel has no radio to share a frequency from');

        // ---- Messenger next to the Radio panel --------------------------
        // The Messenger tile title is a base-game key; the host asks the
        // game for it on demand, so wait for the resolved text first.
        const messengerTitle = await waitForPageT(page, 'str_a3_c_man_messenger_01_f0');
        const newChatLabel = await pageT(page, 'STR_ACE_Tacphone_Messenger_RoomList_NewChat');
        const createDialogTitle = await pageT(page, 'STR_ACE_Tacphone_Messenger_CreateRoom_Title');
        const createRoomLabel = await pageT(page, 'STR_ACE_Tacphone_Messenger_CreateRoom_CreateRoom');
        await openAppThroughChooser(page, 'Messaging', { tileTitle: messengerTitle, tabsetIndex: 1 });
        await page.getByRole('button', { name: newChatLabel }).first()
            .waitFor({ state: 'visible', timeout: DIALOG_TIMEOUT_MS });
        assert(
            await activatePanelTab(page, RADIO_PANEL_ID),
            'The Radio tab is not available after opening Messenger',
        );

        const panels = await page.evaluate(() => window.TacPhone.panels.list().map((entry) => entry.panelId));
        assert(panels.includes(RADIO_PANEL_ID), 'The Radio panel should stay mounted next to Messenger');
        assert(panels.includes('Messaging'), 'The Messenger panel should be mounted');
        log?.('Radio and Messenger panels are both mounted');

        // The whole flow needs the Messenger debug store (fake players, the
        // toolbar and `__messengerStore`). A release page has none of it.
        const hasDebugStore = await page.evaluate(() => Boolean(window.__messengerStore));
        if (!hasDebugStore) {
            skip('Messenger is not available in this build (no debug store)');
        }

        // ---- fake players and a room, through the Messenger UI ----------
        // The debug toolbar labels are debug-only English by design (they
        // are not in the stringtable), so they stay hardcoded.
        const debugButton = page.getByRole('button', { name: 'Messenger debug tools' });
        if (await debugButton.count() > 0) {
            await debugButton.click();
            await page.getByRole('button', { name: 'Add fake players' }).click();
        } else {
            log?.('Debug toolbar is unavailable; adding fake players through the debug request');
            await requestApp(page, 'Messaging', 'Messaging.Debug.AddFakePlayers', { count: 4 });
        }

        await page.waitForFunction(
            () => (window.__messengerStore?.getSnapshot().players.length ?? 0) > 0,
            null,
            { timeout: DIALOG_TIMEOUT_MS },
        );

        const collapseDebug = page.getByRole('button', { name: 'Collapse debug tools' });
        if (await collapseDebug.count() > 0) {
            await collapseDebug.click();
        }

        const roomName = `TacPhone radio ${Date.now()}`;
        await page.getByRole('button', { name: newChatLabel }).first().click();
        const createDialog = page.getByRole('dialog', { name: createDialogTitle });
        await createDialog.waitFor({ state: 'visible', timeout: 10000 });
        await page.locator('#messenger-room-name').fill(roomName);
        // The fake player names are game-supplied (SQF) and not localized.
        const playerOption = page.getByRole('option', { name: /^Fake Alpha 1\b/ }).first();
        await playerOption.waitFor({ state: 'visible', timeout: 10000 });
        await playerOption.click();
        await createDialog.getByRole('button', { name: createRoomLabel }).click();
        await createDialog.waitFor({ state: 'detached', timeout: DIALOG_TIMEOUT_MS });
        await page.getByText(roomName, { exact: true }).first()
            .waitFor({ state: 'visible', timeout: DIALOG_TIMEOUT_MS });
        log?.(`Created room ${roomName}`);

        // ---- capture the stored (wire) objects of SendMessage -----------
        await page.evaluate(() => {
            const networking = window.TacPhone.networking;
            const hadOwn = Object.prototype.hasOwnProperty.call(networking, 'Request');
            const original = networking.Request;

            window.__tacphoneSentObjects = [];
            window.__tacphoneRestoreRequest = () => {
                if (hadOwn) {
                    networking.Request = original;
                } else {
                    delete networking.Request;
                }
            };

            networking.Request = function requestWithObjectCapture(request) {
                if (request && request.c === 'SendMessage' && Array.isArray(request.objects)) {
                    window.__tacphoneSentObjects.push(request.objects);
                }

                return original.call(this, request);
            };
        });

        // ---- share the frequency through the Radio card -----------------
        const card = page.locator('section[data-radio-id]').first();
        const shareLabel = await pageT(page, 'STR_ACE_Tacphone_Radio_Card_ShareFrequency');
        await card.getByRole('button', { name: shareLabel, exact: true }).click();

        const dialogTitle = await pageT(page, 'STR_ACE_Tacphone_Messenger_Target_ShareTitle');
        const shareDialog = page.getByRole('dialog', { name: dialogTitle });

        try {
            await shareDialog.waitFor({ state: 'visible', timeout: DIALOG_TIMEOUT_MS });
        } catch {
            skip('Messenger is not available in this build (the share dialog did not appear)');
        }

        const roomOption = shareDialog.getByRole('option', { name: new RegExp(escapeRegExp(roomName)) });
        await roomOption.waitFor({ state: 'visible', timeout: 10000 });
        await roomOption.click();
        const confirmLabel = await pageT(page, 'STR_ACE_Tacphone_Messenger_Target_Share');
        await shareDialog.getByRole('button', { name: confirmLabel, exact: true }).click();
        await shareDialog.waitFor({ state: 'detached', timeout: DIALOG_TIMEOUT_MS });
        log?.('Shared the frequency into the room');

        // ---- the stored chat object --------------------------------------
        const sent = await page.evaluate(() => window.__tacphoneSentObjects);
        assert(sent.length > 0, 'The share did not send a message with objects');

        const object = sent
            .flat()
            .find((entry) => entry && entry.kind === FREQUENCY_OBJECT_KIND);
        assert(
            object,
            `No ${FREQUENCY_OBJECT_KIND} object was sent: `
                + JSON.stringify(sent.map((entries) => entries.map((entry) => entry?.kind))),
        );
        equal(object.version, 1, 'The shared frequency object should be version 1');

        const payload = objectPayload(object);
        assert(!object[ENVELOPE_KEY], 'A small frequency payload should stay plain on the wire');

        equal(payload.data?.v, 1, 'The frequency payload should be v: 1');
        isNumber(payload.data.frequency, 'The frequency payload needs a frequency');
        assert(Number.isFinite(payload.data.frequency), 'The frequency must be finite');
        isString(payload.data.author, 'The frequency payload needs an author');
        assert(payload.data.author !== '', 'The author must not be empty');

        assert(payload.preview && typeof payload.preview.title === 'string', 'The stored object needs a preview');
        assert(/^\d+(\.\d)?$/.test(payload.preview.title), 'The preview title is the frequency at one decimal');

        equal(payload.action?.service, 'radio', 'The action must target the radio service');
        equal(payload.action?.panelId, RADIO_PANEL_ID, 'The action must target the Radio panel');
        equal(payload.action?.method, 'tuneTo', 'The action must call tuneTo');
        equal(payload.action?.policy, 'ask', 'The action must ask for its target');
        assert(
            Array.isArray(payload.action?.args)
                && payload.action.args.length === 1
                && payload.action.args[0]?.frequency === payload.data.frequency,
            'The action must carry the shared payload as its single argument',
        );
        log?.(`Stored frequency object: ${payload.preview.title} (author ${payload.data.author})`);

        // ---- click the card: the tune dialog opens -----
        const conversationName = await pageT(page, 'STR_ACE_Tacphone_Messenger_ChatView_Conversation');
        const conversation = page.getByRole('region', { name: conversationName });
        const chatCard = conversation.getByRole('button', { name: new RegExp(escapeRegExp(payload.preview.title)) }).first();
        await chatCard.waitFor({ state: 'visible', timeout: DIALOG_TIMEOUT_MS });
        await chatCard.click();
        log?.('Clicked the shared frequency card');

        // The renderer resolves the radio service directly; a host target
        // chooser only appears for the ask policy with several candidate
        // panels. Wait for whichever outcome appears first instead of a
        // fixed sleep.
        const tuneTitle = await pageT(page, 'STR_ACE_Tacphone_Radio_Tune_DialogTitle');
        const tuneDialog = page.getByRole('dialog', { name: tuneTitle });
        // Click the first VISIBLE tile: the mounted (inactive) app-chooser
        // tab also carries a Radio tile in the DOM.
        const chooserTile = page.locator(`button[title*="${RADIO_PANEL_ID}"]`)
            .filter({ visible: true })
            .first();
        const outcome = await Promise.race([
            chooserTile.waitFor({ state: 'visible', timeout: DIALOG_TIMEOUT_MS })
                .then(() => 'chooser')
                .catch(() => 'none'),
            tuneDialog.waitFor({ state: 'visible', timeout: DIALOG_TIMEOUT_MS })
                .then(() => 'dialog')
                .catch(() => 'none'),
        ]);
        if (outcome === 'chooser') {
            await chooserTile.click();
            log?.('Picked the Radio panel in the target chooser');
        } else if (outcome === 'dialog') {
            log?.('The renderer resolved the radio service directly');
        } else {
            throw new Error('Neither the target chooser nor the tune dialog appeared after clicking the card');
        }

        // `tuneTo` without a channel opens the channel-selection dialog.
        await tuneDialog.waitFor({ state: 'visible', timeout: DIALOG_TIMEOUT_MS });
        log?.('The tune dialog is open');

        // The dialog preselects the channel that already carries the
        // frequency and shows its current frequency.
        const before = await getRadioTestState(page);
        const tunedRadio = before?.snapshot?.radios?.[0];
        assert(tunedRadio, 'The tuned radio is missing from the probe state');

        const targetText = formatChannelFrequency(payload.data.frequency);
        const preselectedChannel = Number(
            await tuneDialog.locator('[data-tune-selected="true"]').first().getAttribute('data-tune-channel'),
        );
        assert(
            Number.isInteger(preselectedChannel) && preselectedChannel >= 1 && preselectedChannel <= 8,
            'The dialog preselects a channel',
        );
        equal(
            await tuneDialog.locator('[data-tune-current]').first().getAttribute('data-tune-current'),
            formatChannelFrequency(tunedRadio.frequencies[preselectedChannel - 1]),
            'The dialog shows the preselected channel frequency',
        );

        // Pick a channel that does not carry the frequency yet, so the
        // write is observable.
        let pick = null;
        for (let channel = 1; channel <= 8; channel += 1) {
            if (formatChannelFrequency(tunedRadio.frequencies[channel - 1]) !== targetText) {
                pick = channel;
                break;
            }
        }
        if (pick === null) {
            skip('Every channel already carries the shared frequency; the write would be a no-op');
        }

        await tuneDialog.getByRole('button', { name: String(pick), exact: true }).click();
        equal(
            await tuneDialog.locator('[data-tune-current]').first().getAttribute('data-tune-current'),
            formatChannelFrequency(tunedRadio.frequencies[pick - 1]),
            'The dialog shows the picked channel frequency before the write',
        );

        const applyLabel = await pageT(page, 'str_ui_debug_but_apply');
        await tuneDialog.getByRole('button', { name: applyLabel, exact: true }).click();
        await tuneDialog.waitFor({ state: 'detached', timeout: DIALOG_TIMEOUT_MS });
        log?.(`Applied the shared frequency to channel ${pick}`);

        // The write lands on the picked channel, reported by its number.
        await page.waitForFunction(
            ({ key, channel, app }) => {
                const expected = window.TacPhone.localization.t(key, String(channel));
                return window.TacPhone.notifications.getSnapshot()
                    .some((notification) => notification.app === app && notification.title === expected);
            },
            { key: 'STR_ACE_Tacphone_Radio_Notify_Tune_Written', channel: pick, app: RADIO_PANEL_ID },
            { timeout: DIALOG_TIMEOUT_MS },
        );

        const after = await getRadioTestState(page);
        const written = after?.snapshot?.radios?.[0]?.frequencies[pick - 1];
        assert(
            formatChannelFrequency(written) === targetText,
            `Channel ${pick} should read back ${targetText} MHz (got ${written})`,
        );
        log?.(`Channel ${pick} reads back the shared frequency`);

        if (consoleErrors.length > 0) {
            throw new Error(`The page raised uncaught errors: ${consoleErrors.join(' | ')}`);
        }
    } finally {
        await page.evaluate(() => window.__tacphoneRestoreRequest?.()).catch(() => {});
        await page.close().catch(() => {});
        await browser.close().catch(() => {});
    }
}
