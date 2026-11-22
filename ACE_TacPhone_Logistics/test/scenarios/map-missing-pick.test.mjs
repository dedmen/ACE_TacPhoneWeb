// Location pick with the Map app missing: the stub hides the map service
// from interApp resolution, so the dialog's pick button shows the "The Map
// app is not available" alert instead of picking.

import { equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { assertNoPageErrors, openStubPage } from './helpers.mjs';

const mapMissingPick = {
    name: 'map-missing-pick',
    description: 'a missing Map app shows the MapMissing alert in the dialog',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await page.evaluate(() => window.__LOGISTICS_TEST__.setMapAvailable(false));

            await page.getByRole('button', { name: 'New request', exact: true }).click();
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible', timeout: 10000 });

            await page.getByRole('button', { name: 'Pick location', exact: true }).click();
            // Scoped by text: the fresh dialog also carries the L-15 field
            // error alert ("Enter a description").
            const alert = page.getByRole('dialog').getByRole('alert').filter({ hasText: 'The Map app is not available' });
            await alert.waitFor({ state: 'visible', timeout: 10000 });
            equal(
                (await alert.textContent()).trim(),
                'The Map app is not available',
                'the pick shows the MapMissing text',
            );
            log?.('The missing Map app shows the MapMissing alert');

            // No pick was recorded on the (unavailable) stub map.
            const calls = await page.evaluate(() => [...window.__LOGISTICS_TEST__.mapCalls]);
            const pickCalls = calls.filter((call) => call.method === 'pickPosition');
            if (pickCalls.length !== 0) throw new Error(`pickPosition must not be called on a missing map: ${JSON.stringify(calls)}`);

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default mapMissingPick;
