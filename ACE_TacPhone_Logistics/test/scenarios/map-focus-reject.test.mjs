// The stub Map's focusMarker() rejects (M-6): clicking "Show on map" for a
// marker location must not surface an unhandled page error — the Logistics
// link awaits the promise inside its try/catch.

import {
    assertNoPageErrors,
    makeRequest,
    openStubPage,
    openDetail,
    pushState,
} from './helpers.mjs';

const mapFocusReject = {
    name: 'map-focus-reject',
    description: 'a rejecting focusMarker does not produce an unhandled page error',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(
                context,
                pageUrl,
                log,
                { mapFocusRejects: true },
            );

            await pushState(page, [
                makeRequest({
                    id: 'req-map',
                    location: { kind: 'marker', marker: 'h_q', position: [10, 20] },
                }),
            ]);
            await openDetail(page, 'req-map', log);

            await page.getByRole('button', { name: 'Show on map', exact: true }).click();

            // Wait until the stub recorded the focusMarker call (the
            // rejection is resolved by then), then give any escaped
            // rejection a beat to surface as a page error.
            await page.waitForFunction(() =>
                window.__LOGISTICS_TEST__.mapCalls.some((call) => call.method === 'focusMarker'),
                null,
                { timeout: 10000 },
            );
            await page.waitForTimeout(200);
            log?.('focusMarker rejected and the page stayed clean');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default mapFocusReject;
