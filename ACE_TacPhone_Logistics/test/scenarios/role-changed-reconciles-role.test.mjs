// H-2: a `Role.Changed` for the local UID whose value the role map already
// holds must still reconcile `localRole` instead of being dropped by the
// early return. The page starts without a UID, applies a snapshot that already
// says "worker", then the identity arrives and the server re-asserts the same
// role: the worker state control must be visible.

import { assert, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    LOCAL_UID,
    makeRequest,
    openDetail,
    openStubPage,
    pushRole,
    pushState,
    rowFor,
} from './helpers.mjs';

const STATE_SELECT = '#logistics-state-select';

const roleChangedReconcilesRole = {
    name: 'role-changed-reconciles-role',
    description: 'a repeated Role.Changed for the local uid still reconciles the local role',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log, { playerUid: '' });

            // Snapshot first (role map already "worker"), identity later.
            await pushState(
                page,
                [makeRequest({ id: 'req-open', requesterName: 'Other Player' })],
                { [LOCAL_UID]: 'worker' },
            );
            await rowFor(page, 'req-open').waitFor({ state: 'visible', timeout: 10000 });

            await page.evaluate((uid) => window.__LOGISTICS_TEST__.setPlayerUid(uid), LOCAL_UID);
            await openDetail(page, 'req-open', log);

            // The server re-asserts the role it already stored for the UID.
            await pushRole(page, LOCAL_UID, 'worker');

            await page.locator(STATE_SELECT).waitFor({ state: 'visible', timeout: 10000 });
            equal(
                await page.getByText('Only logistics workers can change the state', { exact: true }).count(),
                0,
                'the worker role must be visible after the repeated Role.Changed push',
            );
            assert(
                (await page.evaluate(() => window.__LOGISTICS_TEST__.module.localRole)) === 'worker',
                'the module localRole must be worker',
            );
            log?.('The repeated Role.Changed reconciled the local role');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default roleChangedReconcilesRole;
