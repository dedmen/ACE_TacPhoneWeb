// Open chat with a denied join: the stub messenger's joinRoom() resolves
// `{ ok: false }`, so the detail view shows the "You cannot join this room"
// alert, records the joinRoom attempt, and never calls openRoom.

import { equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    LOCAL_UID,
    makeRequest,
    openDetail,
    openStubPage,
    pushState,
} from './helpers.mjs';

const openChatDenied = {
    name: 'open-chat-denied',
    description: 'a denied messenger join shows the JoinDenied alert and skips openRoom',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await page.evaluate(() => window.__LOGISTICS_TEST__.setJoinRoomResult({ ok: false }));
            await pushState(page, [
                makeRequest({
                    id: 'req-chat',
                    requesterUid: LOCAL_UID,
                    requesterName: 'Local Player',
                    roomId: 'room-chat',
                }),
            ]);
            await openDetail(page, 'req-chat', log);

            await page.getByRole('button', { name: 'Open chat', exact: true }).click();
            const alert = page.getByRole('alert');
            await alert.waitFor({ state: 'visible', timeout: 10000 });
            equal((await alert.textContent()).trim(), 'You cannot join this room', 'the denied join shows the JoinDenied text');
            log?.('The denied join shows the JoinDenied alert');

            const calls = await page.evaluate(() => [...window.__LOGISTICS_TEST__.messengerCalls]);
            ok(
                calls.some((call) => call.method === 'joinRoom' && call.roomId === 'room-chat'),
                `the denied join must record a joinRoom attempt, got ${JSON.stringify(calls)}`,
            );
            ok(
                !calls.some((call) => call.method === 'openRoom'),
                `openRoom must not run after a denied join, got ${JSON.stringify(calls)}`,
            );

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default openChatDenied;
