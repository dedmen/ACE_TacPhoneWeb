// Send timeout: the server answers the CreateRequest with `pending` but
// never pushes the matching upsert, so after the dialog's 10 s timeout the
// "No response yet" alert appears (M-9: a late upsert can still arrive, so
// the dialog stays open and the token is kept; the user can retry or close).
// The fake clock replaces the 10 s real wait with `page.clock.fastForward`,
// like late-upsert-after-timeout.

import { equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    getRequests,
    openStubPage,
} from './helpers.mjs';

const sendTimeout = {
    name: 'send-timeout',
    description: 'a send without a matching upsert shows the "No response yet" alert after the timeout',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log, undefined, { fakeClock: true });

            await page.getByRole('button', { name: 'New request', exact: true }).click();
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible', timeout: 10000 });
            await page.fill('#logistics-new-description', 'Never acked request');
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.pickResult = { kind: 'position', position: [500, 600] };
            });
            await page.getByRole('button', { name: 'Pick location', exact: true }).click();
            await page.getByText('500 600', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });

            const sendButton = page.getByRole('button', { name: 'Send request', exact: true });
            equal(await sendButton.isDisabled(), false, 'send is enabled with a description and a location');
            await sendButton.click();

            const createRequests = (await getRequests(page)).filter((request) => request.c === 'CreateRequest');
            equal(
                createRequests.length,
                1,
                'the CreateRequest request must be sent once',
            );
            equal(
                await sendButton.isDisabled(),
                true,
                'send disables while the upsert is awaited',
            );
            // The dialog's send timeout (10 s in NewRequestDialog.tsx),
            // advanced by the fake clock instead of a real wait.
            log?.('Sent; advancing the fake clock past the 10 s send timeout (no upsert arrives)');
            await page.clock.fastForward(10_500);

            const alert = page.getByRole('alert');
            await alert.waitFor({ state: 'visible', timeout: 10000 });
            equal(
                (await alert.textContent()).trim(),
                'No response yet',
                'the timeout shows the no-answer-yet text (M-9)',
            );
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible' });
            equal(await sendButton.isDisabled(), false, 'send re-enables after the timeout');
            log?.('The timeout alert appeared and the dialog stayed open');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default sendTimeout;
