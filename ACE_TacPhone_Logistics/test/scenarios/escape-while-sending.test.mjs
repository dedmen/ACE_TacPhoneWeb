// Escape must not close the dialog while a create is in flight (M-5): the
// request is already on the wire, so the dialog stays visible to show the
// result, then closes on the upsert that echoes its token.

import { equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    getRequestsFor,
    LOCAL_UID,
    makeRequest,
    openStubPage,
    pushUpsert,
} from './helpers.mjs';

const DESCRIPTION = 'Esc during send';

const escapeWhileSending = {
    name: 'escape-while-sending',
    description: 'Escape is ignored while a send is in flight; the matching upsert still closes the dialog',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await page.getByRole('button', { name: 'New request', exact: true }).click();
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible', timeout: 10000 });
            await page.fill('#logistics-new-description', DESCRIPTION);
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.pickResult = { kind: 'position', position: [200, 300] };
            });
            await page.getByRole('button', { name: 'Pick location', exact: true }).click();
            await page.getByText('200 300', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });

            const sendButton = page.getByRole('button', { name: 'Send request', exact: true });
            await sendButton.click();

            const [create] = await getRequestsFor(page, 'CreateRequest');
            ok(create?.clientToken, 'the CreateRequest carries a client token');
            const token = create.clientToken;
            equal(await sendButton.isDisabled(), true, 'send disables while the upsert is awaited');

            // The send is in flight: Escape must be ignored.
            await page.keyboard.press('Escape');
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible', timeout: 1000 });
            log?.('Escape did not close the dialog while the send was in flight');

            // The matching upsert still closes the dialog as success.
            await pushUpsert(
                page,
                makeRequest({
                    id: 'req-esc',
                    description: DESCRIPTION,
                    requesterUid: LOCAL_UID,
                    requesterName: 'Local Player',
                }),
                token,
            );
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'detached', timeout: 10000 });
            log?.('The token-matching upsert closed the dialog after the ignored Escape');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default escapeWhileSending;
