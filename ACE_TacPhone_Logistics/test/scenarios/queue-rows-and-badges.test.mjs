// Queue rows render with state badges, in newest-first order, and the "Mine"
// badge appears only on the local player's requests.

import { assert, deepEqual } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    LOCAL_UID,
    makeRequest,
    openStubPage,
    pushState,
    rowFor,
} from './helpers.mjs';

const queueRowsAndBadges = {
    name: 'queue-rows-and-badges',
    description: 'queue rows render with state badges and the "Mine" badge for the local uid',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            // Sent deliberately out of order; the module must sort newest first.
            await pushState(page, [
                makeRequest({
                    id: 'req-b',
                    created: '1767225700',
                    requesterName: 'Bob',
                    location: { kind: 'marker', marker: 'Blue Depot', position: [500, 600] },
                }),
                makeRequest({
                    id: 'req-a',
                    created: '1767225600',
                    requesterUid: LOCAL_UID,
                    requesterName: 'Alice',
                }),
                makeRequest({
                    id: 'req-c',
                    created: '1767225800',
                    state: 'done',
                    requesterName: 'Carol',
                }),
            ]);

            for (const id of ['req-c', 'req-b', 'req-a']) {
                await rowFor(page, id).waitFor({ state: 'visible', timeout: 10000 });
            }

            // Newest first: the snapshot above arrived in b, a, c order.
            // Row structure: button > span(rowTop) > span(rowId) + ...
            const visibleIds = await page.evaluate(() =>
                [...document.querySelectorAll('button')]
                    .map((row) => {
                        const top = row.querySelector('span');
                        return top?.firstElementChild?.textContent ?? '';
                    })
                    .filter((text) => text.startsWith('req-')),
            );
            deepEqual(
                visibleIds,
                ['req-c', 'req-b', 'req-a'],
                'the queue must render newest first',
            );

            // State badges. The tag is uppercased by CSS, so compare the rendered
            // text case-insensitively (innerText returns the transformed casing).
            const rowC = rowFor(page, 'req-c');
            await rowC.locator('span[data-state="done"]').waitFor({ state: 'visible', timeout: 10000 });
            assert(
                /arrived \/ done/i.test(await rowC.locator('span[data-state="done"]').innerText()),
                'the done row shows the "Arrived / Done" state badge',
            );
            assert(
                /queued/i.test(await rowFor(page, 'req-a').locator('span[data-state="queued"]').innerText()),
                'the queued row shows the "Queued" state badge',
            );

            // The "Mine" badge: only on the local player's row.
            assert(
                (await rowFor(page, 'req-a').getByText('Mine', { exact: true }).count()) === 1,
                'the local player\'s row shows the "Mine" badge',
            );
            assert(
                (await rowFor(page, 'req-b').getByText('Mine', { exact: true }).count()) === 0,
                'other players\' rows must not show the "Mine" badge',
            );
            assert(
                (await rowFor(page, 'req-c').getByText('Mine', { exact: true }).count()) === 0,
                'other players\' rows must not show the "Mine" badge',
            );

            // Each row carries a rendered local time (HH:MM).
            for (const id of ['req-a', 'req-b', 'req-c']) {
                const row = rowFor(page, id);
                await row.getByText(/\b\d{2}:\d{2}\b/).first().waitFor({ state: 'visible', timeout: 10000 });
            }
            log?.('Queue rows render with state badges, the Mine badge and local times');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default queueRowsAndBadges;
