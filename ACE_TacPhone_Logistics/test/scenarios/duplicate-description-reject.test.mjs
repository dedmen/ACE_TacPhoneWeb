// Duplicate description + rejection (H-4 / M-10): an older queued request
// with the SAME description must not close a new send — the dialog
// correlates on the client token it sent, never on the description. When the
// server rejects the create, the dialog shows the server's message in place
// (M-10, no 10 s wait) and stays open; a later upsert carrying the sent
// token closes it as success.

import { equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    getRequestsFor,
    LOCAL_UID,
    makeRequest,
    openStubPage,
    pushState,
    pushUpsert,
    rowFor,
} from './helpers.mjs';

const DESCRIPTION = 'Resupply alpha';

const duplicateDescriptionReject = {
    name: 'duplicate-description-reject',
    description: 'a rejected create shows the server message in the dialog and only its token closes it',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            // An older request of the same description, filed by the local
            // player: with the pre-fix description matcher this would have
            // closed the dialog the moment the Error push notified.
            const older = makeRequest({
                id: 'req-older',
                description: DESCRIPTION,
                requesterUid: LOCAL_UID,
                requesterName: 'Local Player',
            });
            await pushState(page, [older]);
            await rowFor(page, 'req-older').waitFor({ state: 'visible', timeout: 10000 });

            await page.getByRole('button', { name: 'New request', exact: true }).click();
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible', timeout: 10000 });
            await page.fill('#logistics-new-description', DESCRIPTION);
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.pickResult = { kind: 'position', position: [100, 200] };
            });
            await page.getByRole('button', { name: 'Pick location', exact: true }).click();
            await page.getByText('100 200', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });

            const sendButton = page.getByRole('button', { name: 'Send request', exact: true });
            await sendButton.click();

            const [create] = await getRequestsFor(page, 'CreateRequest');
            equal(create?.description, DESCRIPTION, 'the CreateRequest carries the description');
            ok(create?.clientToken, 'the CreateRequest carries a client token');
            const token = create.clientToken;
            equal(await sendButton.isDisabled(), true, 'send disables while the upsert is awaited');

            // The server rejects the create. The older same-description
            // request must not be mistaken for this send's result.
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.push({
                    c: 'Error',
                    request: 'CreateRequest',
                    message: 'queue full',
                });
            });

            // The panel's banner (behind the overlay) shows the same text, so
            // scope the alert to the dialog.
            const dialogAlert = page.getByRole('dialog').getByRole('alert');
            await dialogAlert.waitFor({ state: 'visible', timeout: 10000 });
            equal(
                (await dialogAlert.textContent()).trim(),
                'The queue is full',
                'the dialog shows the localized server rejection message (M-10/L-19)',
            );
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible' });
            equal(await sendButton.isDisabled(), false, 'send re-enables after a rejection');
            log?.('The rejection is visible in the dialog and the send can retry');

            // A late upsert echoing the sent token closes the dialog as
            // success, no matter that an older request shares the text.
            const created = makeRequest({
                id: 'req-new',
                description: DESCRIPTION,
                requesterUid: LOCAL_UID,
                requesterName: 'Local Player',
            });
            await pushUpsert(page, created, token);
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'detached', timeout: 10000 });
            log?.('The token-matching upsert closed the dialog');

            equal(
                (await getRequestsFor(page, 'CreateRequest')).length,
                1,
                'exactly one CreateRequest was sent',
            );

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default duplicateDescriptionReject;
