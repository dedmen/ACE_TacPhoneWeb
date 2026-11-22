// Detail-view back navigation: opening a request row shows the detail (id in
// the head, back button), and the back button returns to the queue.

import { assert, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    makeRequest,
    openStubPage,
    pushState,
    rowFor,
} from './helpers.mjs';

const detailBackNavigation = {
    name: 'detail-back-navigation',
    description: 'detail view back navigation returns to the queue',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await pushState(page, [
                makeRequest({ id: 'req-back' }),
            ]);
            await rowFor(page, 'req-back').waitFor({ state: 'visible', timeout: 10000 });

            // Open the detail view.
            await rowFor(page, 'req-back').click();
            // `exact: true`: the default name match is a case-insensitive
            // substring, which would also hit the `req-back` queue row.
            const backButton = page.getByRole('button', { name: 'Back', exact: true });
            await backButton.waitFor({ state: 'visible', timeout: 10000 });
            await page.getByText('req-back', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
            // The queue rows are gone while the detail is up.
            equal(
                await rowFor(page, 'req-back').count(),
                0,
                'the queue row is replaced by the detail view',
            );
            log?.('The detail view is open with its back button');

            // Back returns to the queue.
            await backButton.click();
            await rowFor(page, 'req-back').waitFor({ state: 'visible', timeout: 10000 });
            await page
                .getByRole('button', { name: 'New request', exact: true })
                .waitFor({ state: 'visible', timeout: 10000 });
            assert(
                (await backButton.count()) === 0,
                'the back button belongs to the detail view and is gone in the queue',
            );
            log?.('Back navigation returned to the queue');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default detailBackNavigation;
