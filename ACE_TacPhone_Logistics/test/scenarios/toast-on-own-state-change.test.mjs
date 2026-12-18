// A state-change push for an OWN request shows a toast; the same change for
// another player's request must not (the module only notifies requesters).

import { assert, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    getNotifications,
    LOCAL_UID,
    makeRequest,
    NO_TOAST_SETTLE_MS,
    openStubPage,
    pushState,
    pushUpsert,
    rowFor,
} from './helpers.mjs';

const toastOnOwnStateChange = {
    name: 'toast-on-own-state-change',
    description: 'a state-change push for an own request toasts; other players\' changes do not',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await pushState(page, [
                makeRequest({
                    id: 'req-mine',
                    requesterUid: LOCAL_UID,
                    requesterName: 'Alice',
                    state: 'queued',
                }),
                makeRequest({ id: 'req-other', requesterName: 'Bob', state: 'queued' }),
            ]);
            await rowFor(page, 'req-mine').waitFor({ state: 'visible', timeout: 10000 });

            equal((await getNotifications(page)).length, 0, 'no toast before any state change');

            // Own request moves queued -> packing: the requester is toasted.
            await pushUpsert(
                page,
                makeRequest({
                    id: 'req-mine',
                    requesterUid: LOCAL_UID,
                    requesterName: 'Alice',
                    state: 'packing',
                    history: [
                        { state: 'queued', byUid: 'system', byName: 'System', at: '1767225600' },
                        { state: 'packing', byUid: 'worker-1', byName: 'Worker', at: '1767225660' },
                    ],
                }),
            );

            const notifications = await page
                .waitForFunction(
                    () => window.__LOGISTICS_TEST__.notifications.length === 1,
                    null,
                    { timeout: 10000 },
                )
                .then(() => getNotifications(page));
            equal(notifications.length, 1, 'one toast for the own state change');
            assert(
                notifications[0].body.includes('req-mine') && notifications[0].body.includes('Packing'),
                `the toast body must name the request and its new state (got "${notifications[0]?.body}")`,
            );
            // M-7: the title goes through the localization key, so compare it
            // against the stub's own lookup (a stub override would prove the
            // key path, not just the English word).
            const expectedTitle = await page.evaluate(() =>
                window.TacPhone.localization.t('STR_ACE_Tacphone_Logistics_PanelTitle'),
            );
            equal(
                notifications[0].title,
                expectedTitle,
                'the toast title is the localized panel title (M-7)',
            );
            log?.('The own-request state change toasted');

            // Another player's request moves queued -> done: no new toast.
            await pushUpsert(
                page,
                makeRequest({
                    id: 'req-other',
                    requesterName: 'Bob',
                    state: 'done',
                    history: [
                        { state: 'queued', byUid: 'system', byName: 'System', at: '1767225600' },
                        { state: 'done', byUid: 'worker-1', byName: 'Worker', at: '1767225720' },
                    ],
                }),
            );
            await page.waitForTimeout(NO_TOAST_SETTLE_MS); // allow (a missing) toast to appear
            equal(
                (await getNotifications(page)).length,
                1,
                'a state change of another player\'s request must not toast the requester of other requests',
            );
            log?.('The other player\'s state change did not toast');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default toastOnOwnStateChange;
