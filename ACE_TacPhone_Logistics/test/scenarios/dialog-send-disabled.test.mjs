// The new-request dialog's send button stays disabled without a description
// and/or without a picked location, and the disabled state comes with the
// matching field-level message (L-15): "Enter a description" while the
// description is empty, "Pick a delivery location" once only the location is
// missing.

import { equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    closeDialog,
    openStubPage,
} from './helpers.mjs';

const sendButton = (page) => page.getByRole('button', { name: 'Send request', exact: true });

// L-15: the field-level error is always visible while invalid, scoped to the
// dialog (the panel may carry its own alerts).
const dialogAlert = (page) => page.getByRole('dialog').getByRole('alert');

async function openDialog(page) {
    await page.getByRole('button', { name: 'New request', exact: true }).click();
    await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible', timeout: 10000 });
}

const dialogSendDisabled = {
    name: 'dialog-send-disabled',
    description: 'send is disabled without a description and/or location, with the field-level message',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            // Fresh dialog: no description and no location -> disabled, with
            // the description message under the field.
            await openDialog(page);
            equal(await sendButton(page).isDisabled(), true, 'send is disabled with neither description nor location');
            await dialogAlert(page).waitFor({ state: 'visible', timeout: 10000 });
            equal(
                (await dialogAlert(page).textContent()).trim(),
                'Enter a description',
                'the missing description shows its field-level message (L-15)',
            );

            // A description alone is not enough (no location picked yet):
            // the message moves to the location field.
            await page.fill('#logistics-new-description', 'Need a crate of supplies');
            equal(await sendButton(page).isDisabled(), true, 'send is disabled with a description but no location');
            equal(
                (await dialogAlert(page).textContent()).trim(),
                'Pick a delivery location',
                'the missing location shows its field-level message (L-15)',
            );

            // Location alone is not enough either.
            await closeDialog(page);
            await openDialog(page);
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.pickResult = {
                    kind: 'marker',
                    marker: 'Green Base',
                    name: 'Green Base',
                    position: [100, 200],
                };
            });
            await page.getByRole('button', { name: 'Pick location', exact: true }).click();
            await page.getByText('Green Base', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
            equal(
                await sendButton(page).isDisabled(),
                true,
                'send is disabled with a picked location but no description',
            );
            equal(
                (await dialogAlert(page).textContent()).trim(),
                'Enter a description',
                'the message follows the first invalid field (description)',
            );

            log?.('The send button is disabled without a description and/or without a location, with the matching message');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default dialogSendDisabled;
