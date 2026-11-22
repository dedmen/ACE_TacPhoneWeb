// The progress-state control is worker-only: player role sees the
// "workers only" notice instead of the select, workers get the select (five
// progress states, no cancelled) and changing it sends SetRequestState.
// Closed requests show no state control at all.

import { assert, deepEqual, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    clickRole,
    getRequestsFor,
    makeRequest,
    openDetail,
    openStubPage,
    pushState,
    rowFor,
} from './helpers.mjs';

const STATE_SELECT = '#logistics-state-select';

const stateControlWorkerOnly = {
    name: 'state-control-worker-only',
    description: 'the state control (progress states) is worker-only and hidden for closed requests',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await pushState(page, [
                makeRequest({ id: 'req-open' }),
                makeRequest({ id: 'req-done', state: 'done' }),
            ]);
            await rowFor(page, 'req-open').waitFor({ state: 'visible', timeout: 10000 });

            // Player role: the notice instead of the select.
            await openDetail(page, 'req-open', log);
            await page
                .getByText('Only logistics workers can change the state', { exact: true })
                .waitFor({ state: 'visible', timeout: 10000 });
            equal(await page.locator(STATE_SELECT).count(), 0, 'player role must not get the state select');
            await page.getByRole('button', { name: 'Back' }).click();
            await rowFor(page, 'req-open').waitFor({ state: 'visible', timeout: 10000 });

            // Worker role: the select with the five progress states.
            await clickRole(page, 'worker');
            await openDetail(page, 'req-open', log);
            await page.locator(STATE_SELECT).waitFor({ state: 'visible', timeout: 10000 });
            const optionValues = await page.locator(`${STATE_SELECT} option`).evaluateAll((options) =>
                options.map((option) => option.value),
            );
            deepEqual(
                optionValues,
                ['queued', 'packing', 'waiting_delivery', 'delivering', 'done'],
                'the state select offers the five progress states (no cancelled)',
            );

            // Changing it sends SetRequestState with the new state.
            await page.locator(STATE_SELECT).selectOption('packing');
            const setRequests = await getRequestsFor(page, 'SetRequestState');
            assert(
                setRequests.some((request) => request.requestId === 'req-open' && request.state === 'packing'),
                'changing the state must send a SetRequestState with the new state',
            );
            await page.getByRole('button', { name: 'Back' }).click();
            await rowFor(page, 'req-done').waitFor({ state: 'visible', timeout: 10000 });

            // Closed request: no state control at all, even for a worker.
            await openDetail(page, 'req-done', log);
            equal(await page.locator(STATE_SELECT).count(), 0, 'closed requests must not offer the state select');
            assert(
                (await page.getByText('Only logistics workers can change the state', { exact: true }).count()) === 0,
                'closed requests must not show the workers-only notice either',
            );
            log?.('The state control is worker-only and absent for closed requests');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default stateControlWorkerOnly;
