// Filter switching: All / Open / Done. `done` and `cancelled` requests are
// terminal and appear under Done.

import { assert, deepEqual, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    makeRequest,
    openStubPage,
    pushState,
    rowFor,
} from './helpers.mjs';

async function visibleRowIds(page) {
    return page.evaluate(() =>
        [...document.querySelectorAll('button')]
            .map((row) => {
                const top = row.querySelector('span');
                return top?.firstElementChild?.textContent ?? '';
            })
            .filter((text) => text.startsWith('req-')),
    );
}

const filterSwitching = {
    name: 'filter-switching',
    description: 'All/Open/Done filter switching, with cancelled requests under Done',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await pushState(page, [
                makeRequest({ id: 'req-open', state: 'queued' }),
                makeRequest({ id: 'req-done', state: 'done' }),
                makeRequest({ id: 'req-cancelled', state: 'cancelled' }),
            ]);
            await rowFor(page, 'req-open').waitFor({ state: 'visible', timeout: 10000 });

            // All: every request.
            await page.getByRole('button', { name: 'All', exact: true }).click();
            deepEqual(
                await visibleRowIds(page),
                ['req-open', 'req-done', 'req-cancelled'],
                'the All filter shows every request',
            );

            // Open: only non-terminal requests.
            await page.getByRole('button', { name: 'Open', exact: true }).click();
            equal(
                await page.getByRole('button', { name: 'Open', exact: true }).getAttribute('data-active'),
                'true',
                'the Open filter button is active',
            );
            deepEqual(
                await visibleRowIds(page),
                ['req-open'],
                'the Open filter shows only open requests',
            );

            // Done: the terminal states, including cancelled.
            await page.getByRole('button', { name: 'Done', exact: true }).click();
            deepEqual(
                await visibleRowIds(page),
                ['req-done', 'req-cancelled'],
                'the Done filter shows done and cancelled requests',
            );

            // All again: the list is back to the full queue.
            await page.getByRole('button', { name: 'All', exact: true }).click();
            assert(
                (await visibleRowIds(page)).length === 3,
                'switching back to All restores the full queue',
            );
            log?.('Filter switching works, with cancelled requests under Done');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default filterSwitching;
