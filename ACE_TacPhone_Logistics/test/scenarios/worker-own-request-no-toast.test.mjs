// A worker is not toasted about their own new request (B7): the "New
// request" toast alerts workers to OTHER players' requests only (mirrors the
// requester filter of the state-change toast).

import { assert, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    getNotifications,
    LOCAL_UID,
    makeRequest,
    NO_TOAST_SETTLE_MS,
    openStubPage,
    pushRole,
    pushUpsert,
} from './helpers.mjs';

const workerOwnRequestNoToast = {
    name: 'worker-own-request-no-toast',
    description: 'a worker is not toasted about their own new request; another player\'s toasts',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            // The local player is a logistics worker.
            await pushRole(page, LOCAL_UID, 'worker');

            // A new request owned by the local player: no toast (B7).
            await pushUpsert(page, makeRequest({
                id: 'req-own',
                requesterUid: LOCAL_UID,
                requesterName: 'Local Player',
            }));
            await page.waitForTimeout(NO_TOAST_SETTLE_MS); // allow (a missing) toast to appear
            equal(
                (await getNotifications(page)).length,
                0,
                'no "New request" toast for the worker\'s own request (B7)',
            );
            log?.('The own new request did not toast the worker');

            // A new request from another player: the worker is toasted.
            await pushUpsert(page, makeRequest({
                id: 'req-other',
                requesterUid: 'other-2',
                requesterName: 'Bob',
            }));

            const notifications = await page
                .waitForFunction(
                    () => window.__LOGISTICS_TEST__.notifications.length === 1,
                    null,
                    { timeout: 10000 },
                )
                .then(() => getNotifications(page));
            equal(notifications.length, 1, 'one toast for the other player\'s new request');
            assert(
                notifications[0].body.includes('req-other'),
                `the toast body must name the other player's request (got "${notifications[0]?.body}")`,
            );
            log?.('The other player\'s new request toasted the worker');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default workerOwnRequestNoToast;
