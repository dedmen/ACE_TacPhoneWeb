// The error banner shows in the detail view too (L-6): a rejected command
// while looking at a request's detail (the likely place to trigger it) must
// not be invisible behind the old list-only banner.

import { equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    makeRequest,
    openDetail,
    openStubPage,
    pushState,
} from './helpers.mjs';

const errorBannerInDetail = {
    name: 'error-banner-in-detail',
    description: 'an Error push shows the dismissible banner in the detail view too',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await pushState(page, [makeRequest({ id: 'req-detail' })]);
            await openDetail(page, 'req-detail', log);

            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.push({ c: 'Error', message: 'request gone' });
            });

            const banner = page.getByRole('alert');
            await banner.waitFor({ state: 'visible', timeout: 10000 });
            equal(
                (await banner.textContent()).trim(),
                'The request is no longer available',
                'the detail view shows the localized rejected command message (L-6/L-19)',
            );
            log?.('The error banner is visible in the detail view');

            await page.getByRole('button', { name: 'Close', exact: true }).click();
            await banner.waitFor({ state: 'detached', timeout: 10000 });
            log?.('The close button dismissed the banner in the detail view');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default errorBannerInDetail;
