// An `Error` push (a rejected command) shows the error banner with the
// localized game message (L-19 maps the raw wire string to a stringtable
// key); the close button clears it, the same message can reappear, and an
// unmapped string falls back to the generic text.

import { equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    openStubPage,
} from './helpers.mjs';

const errorBanner = {
    name: 'error-banner',
    description: 'an Error push shows the dismissible error banner; mapped and unmapped messages render localized',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            const banner = page.getByRole('alert');
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.push({ c: 'Error', message: 'queue full' });
            });
            await banner.waitFor({ state: 'visible', timeout: 10000 });
            equal((await banner.textContent()).trim(), 'The queue is full', 'the banner shows the localized server message (L-19)');
            log?.('The error banner shows the localized server rejection');

            await page.getByRole('button', { name: 'Close', exact: true }).click();
            await banner.waitFor({ state: 'detached', timeout: 10000 });
            log?.('The close button dismissed the banner');

            // Cleared errors can be reported again (the module compares
            // against its current banner, not a lifetime set).
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.push({ c: 'Error', message: 'queue full' });
            });
            await banner.waitFor({ state: 'visible', timeout: 10000 });
            log?.('The same message reappears after being dismissed');

            // A wire string with no mapping (a future server message) shows
            // the generic text, never the raw string.
            await page.getByRole('button', { name: 'Close', exact: true }).click();
            await banner.waitFor({ state: 'detached', timeout: 10000 });
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.push({ c: 'Error', message: 'some future error' });
            });
            await banner.waitFor({ state: 'visible', timeout: 10000 });
            equal((await banner.textContent()).trim(), 'The request failed', 'an unmapped message shows the generic text');
            log?.('An unmapped message falls back to the generic text');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default errorBanner;
