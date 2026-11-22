// A command whose transport rejects has no server Error push, so it used to
// fail silently (L-13). Now the module sets a generic "Could not reach the
// game" banner: clicking Cancel on a rejecting transport shows it, and the
// banner is dismissible.

import { equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    getRequestsFor,
    LOCAL_UID,
    makeRequest,
    openDetail,
    openStubPage,
    pushState,
} from './helpers.mjs';

const commandFailedBanner = {
    name: 'command-failed-banner',
    description: 'a transport-rejected CancelRequest shows the generic "Could not reach the game" banner',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await pushState(page, [
                makeRequest({
                    id: 'req-cancel',
                    requesterUid: LOCAL_UID,
                    requesterName: 'Local Player',
                }),
            ]);
            await openDetail(page, 'req-cancel', log);

            // From now on every command the app sends is rejected by the
            // transport (the server never sees it, so no Error push follows).
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.setRequestResult({ reject: true });
            });

            await page.getByRole('button', { name: 'Cancel request', exact: true }).click();

            const cancels = await getRequestsFor(page, 'CancelRequest');
            equal(cancels.length, 1, 'the CancelRequest was sent once');

            const banner = page.getByRole('alert');
            await banner.waitFor({ state: 'visible', timeout: 10000 });
            equal(
                (await banner.textContent()).trim(),
                'Could not reach the game',
                'the rejected command shows the generic transport-failure message (L-13)',
            );
            log?.('The transport-rejected command surfaced in the banner');

            await page.getByRole('button', { name: 'Close', exact: true }).click();
            await banner.waitFor({ state: 'detached', timeout: 10000 });
            log?.('The banner is dismissible');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default commandFailedBanner;
