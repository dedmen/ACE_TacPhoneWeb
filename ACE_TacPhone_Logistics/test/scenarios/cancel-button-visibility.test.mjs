// Cancel-button visibility: shown for the requester and for workers, hidden
// on closed (done/cancelled) requests and for other players' requests in
// player role. Cancelling sends a CancelRequest.

import { equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    assertSent,
    clickRole,
    getRequests,
    LOCAL_UID,
    makeRequest,
    openDetail,
    openStubPage,
    pushState,
    rowFor,
} from './helpers.mjs';

const cancelButtonVisibility = {
    name: 'cancel-button-visibility',
    description: 'cancel is shown for requester and workers, hidden on closed requests and for others in player role',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        const cancelButton = (page) => page.getByRole('button', { name: 'Cancel request', exact: true });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await pushState(page, [
                makeRequest({ id: 'req-mine', requesterUid: LOCAL_UID, requesterName: 'Alice' }),
                makeRequest({ id: 'req-other', requesterName: 'Bob' }),
                makeRequest({ id: 'req-mine-done', requesterUid: LOCAL_UID, requesterName: 'Alice', state: 'done' }),
            ]);
            await rowFor(page, 'req-mine').waitFor({ state: 'visible', timeout: 10000 });

            // Player role: the requester sees the cancel button on their open
            // request; cancelling it sends CancelRequest.
            await openDetail(page, 'req-mine', log);
            await cancelButton(page).waitFor({ state: 'visible', timeout: 10000 });
            await cancelButton(page).click();
            assertSent(
                await getRequests(page),
                'CancelRequest',
                { a: 'ACE_TacPhone_Logistics', requestId: 'req-mine' },
                'cancelling must send a CancelRequest with the request id',
            );
            await page.getByRole('button', { name: 'Back' }).click();
            await rowFor(page, 'req-mine').waitFor({ state: 'visible', timeout: 10000 });

            // Player role: another player's open request has no cancel button.
            await openDetail(page, 'req-other', log);
            equal(
                await cancelButton(page).count(),
                0,
                'player role must not see cancel on another player\'s request',
            );
            await page.getByRole('button', { name: 'Back' }).click();
            await rowFor(page, 'req-other').waitFor({ state: 'visible', timeout: 10000 });

            // Worker role: a worker sees cancel on another player's request.
            await clickRole(page, 'worker');
            await openDetail(page, 'req-other', log);
            await cancelButton(page).waitFor({ state: 'visible', timeout: 10000 });
            await page.getByRole('button', { name: 'Back' }).click();
            await rowFor(page, 'req-mine-done').waitFor({ state: 'visible', timeout: 10000 });

            // Closed requests: no cancel button, even for the owner as worker.
            await openDetail(page, 'req-mine-done', log);
            equal(
                await cancelButton(page).count(),
                0,
                'closed (done) requests must not offer cancel',
            );
            log?.('Cancel visibility follows role, ownership and request state');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default cancelButtonVisibility;
