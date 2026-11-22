// Late upsert after the timeout (M-9): the server answers `pending` but its
// upsert arrives only AFTER the dialog's 10 s timeout. The timeout must show
// the "No response yet" text (not a final failure) while keeping the sent
// token, so the late upsert still closes the dialog as success — the user is
// not left retrying a request that already exists. The fake clock replaces
// the 10 s real wait with `page.clock.fastForward(10_500)`.

import { equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    getRequestsFor,
    LOCAL_UID,
    makeRequest,
    openStubPage,
    pushState,
    pushUpsert,
} from './helpers.mjs';

const lateUpsertAfterTimeout = {
    name: 'late-upsert-after-timeout',
    description: 'a create upsert after the 10 s timeout still closes the dialog as success',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log, undefined, { fakeClock: true });

            await page.getByRole('button', { name: 'New request', exact: true }).click();
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible', timeout: 10000 });
            await page.fill('#logistics-new-description', 'Slow server create');
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.pickResult = { kind: 'position', position: [300, 400] };
            });
            await page.getByRole('button', { name: 'Pick location', exact: true }).click();
            await page.getByText('300 400', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });

            const sendButton = page.getByRole('button', { name: 'Send request', exact: true });
            await sendButton.click();

            const [create] = await getRequestsFor(page, 'CreateRequest');
            ok(create?.clientToken, 'the CreateRequest carries a client token');
            const token = create.clientToken;

            // The server is slow: nothing arrives for the 10 s the dialog
            // waits. Advance the fake clock past the send timeout.
            await page.clock.fastForward(10_500);
            log?.('The fake clock crossed the 10 s send timeout');

            const dialogAlert = page.getByRole('dialog').getByRole('alert');
            await dialogAlert.waitFor({ state: 'visible', timeout: 10000 });
            equal(
                (await dialogAlert.textContent()).trim(),
                'No response yet',
                'the timeout says no answer has arrived yet, not that the send failed',
            );
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible' });
            equal(await sendButton.isDisabled(), false, 'send re-enables after the timeout');

            // A snapshot in between (common on reconnect) must not clear the
            // echoed token: the late upsert still matches.
            await pushState(page, []);

            await pushUpsert(
                page,
                makeRequest({
                    id: 'req-late',
                    description: 'Slow server create',
                    requesterUid: LOCAL_UID,
                    requesterName: 'Local Player',
                }),
                token,
            );
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'detached', timeout: 10000 });
            log?.('The late token-matching upsert closed the dialog as success');

            equal(
                (await getRequestsFor(page, 'CreateRequest')).length,
                1,
                'exactly one CreateRequest was sent (no duplicate from a "failed" send)',
            );

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default lateUpsertAfterTimeout;
