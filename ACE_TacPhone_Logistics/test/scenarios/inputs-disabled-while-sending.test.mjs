// While a create is in flight, the dialog's inputs are frozen (L-14): the
// textarea and the Pick button are disabled, and the recorded CreateRequest
// payload still matches what the user saw before sending.

import { equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    getRequestsFor,
    openStubPage,
} from './helpers.mjs';

const DESCRIPTION = 'Resupply gamma';
const POSITION = [300, 400];

const inputsDisabledWhileSending = {
    name: 'inputs-disabled-while-sending',
    description: 'the textarea and Pick button are disabled while a send is in flight',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await page.getByRole('button', { name: 'New request', exact: true }).click();
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible', timeout: 10000 });
            await page.fill('#logistics-new-description', DESCRIPTION);
            await page.evaluate((position) => {
                window.__LOGISTICS_TEST__.pickResult = { kind: 'position', position };
            }, POSITION);
            await page.getByRole('button', { name: 'Pick location', exact: true }).click();
            await page.getByText('300 400', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });

            const sendButton = page.getByRole('button', { name: 'Send request', exact: true });
            await sendButton.click();

            const [create] = await getRequestsFor(page, 'CreateRequest');
            equal(create?.description, DESCRIPTION, 'the CreateRequest carries the pre-send description');
            equal(
                JSON.stringify(create?.location?.position),
                JSON.stringify(POSITION),
                'the CreateRequest carries the pre-send location',
            );

            // The inputs are inert while the upsert is awaited, so the
            // visible state cannot drift from the sent payload.
            const textarea = page.locator('#logistics-new-description');
            equal(await textarea.isDisabled(), true, 'the textarea is disabled while sending (L-14)');
            equal(
                await page.getByRole('button', { name: 'Pick location', exact: true }).isDisabled(),
                true,
                'the Pick button is disabled while sending (L-14)',
            );
            equal(
                await textarea.inputValue(),
                DESCRIPTION,
                'the textarea still shows the sent description',
            );
            equal(
                (await getRequestsFor(page, 'CreateRequest')).length,
                1,
                'no second CreateRequest while the inputs are frozen',
            );
            log?.('The inputs are frozen and the sent payload matches the pre-send values');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default inputsDisabledWhileSending;
