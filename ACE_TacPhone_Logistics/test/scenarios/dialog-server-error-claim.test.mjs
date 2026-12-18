// The claimed-error freeze (M-10 render side): once the dialog has claimed a
// rejected create's server message, that exact text is what it renders — a
// later unrelated module error (another command's rejection) and the
// blank-message clear (the Debug.Reset banner wipe) must not replace it with
// their own text or degrade it to the generic fallback. A retry clears it and
// a token-matching upsert still closes the dialog as success.

import { equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    getRequestsFor,
    LOCAL_UID,
    makeRequest,
    openStubPage,
    pushUpsert,
} from './helpers.mjs';

const DESCRIPTION = 'Frozen error claim';
const CLAIMED_TEXT = 'The delivery location is invalid';

const dialogServerErrorClaim = {
    name: 'dialog-server-error-claim',
    description: 'the dialog keeps its claimed error text when a later module error or the blank clear arrives',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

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
            ok(create?.clientToken, 'the CreateRequest carries a client token');

            // The server rejects the create; the dialog claims the message.
            // The panel's banner (behind the overlay) shows the same text, so
            // scope the alert to the dialog.
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.push({
                    c: 'Error',
                    request: 'CreateRequest',
                    message: 'invalid location',
                });
            });

            const dialogAlert = page.getByRole('dialog').getByRole('alert');
            await dialogAlert.waitFor({ state: 'visible', timeout: 10000 });
            equal(
                (await dialogAlert.textContent()).trim(),
                CLAIMED_TEXT,
                'the dialog shows the localized server rejection message (M-10/L-19)',
            );
            log?.('The dialog claims the rejected create\'s server message');

            // An unrelated command's rejection replaces the module's banner
            // error, but the dialog must keep rendering the message it claimed.
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.push({
                    c: 'Error',
                    request: 'SetRole',
                    message: 'queue full',
                });
            });
            equal(
                (await dialogAlert.textContent()).trim(),
                CLAIMED_TEXT,
                'a later unrelated module error does not replace the claimed text',
            );
            log?.('A later SetRole rejection leaves the dialog text untouched');

            // The blank-message clear (the Debug.Reset banner wipe) must not
            // degrade the claimed text to the generic fallback either.
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.push({
                    c: 'Error',
                    request: 'Debug.Reset',
                    message: '',
                });
            });
            equal(
                (await dialogAlert.textContent()).trim(),
                CLAIMED_TEXT,
                'the blank-message clear does not degrade the claimed text',
            );
            log?.('The blank clear leaves the dialog text untouched');

            // A retry clears the claimed error and sends again; the newest
            // token's upsert closes the dialog as success.
            await sendButton.click();
            await dialogAlert.waitFor({ state: 'detached', timeout: 10000 });
            log?.('The retry cleared the claimed error');

            const creates = await getRequestsFor(page, 'CreateRequest');
            equal(creates.length, 2, 'the retry sent a second CreateRequest');
            const retryToken = creates[1]?.clientToken;

            await pushUpsert(
                page,
                makeRequest({
                    id: 'req-claim',
                    description: DESCRIPTION,
                    requesterUid: LOCAL_UID,
                    requesterName: 'Local Player',
                }),
                retryToken,
            );
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'detached', timeout: 10000 });
            log?.('The retry\'s token-matching upsert closed the dialog');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default dialogServerErrorClaim;
