// The local identity arrives late: the page starts without a player UID
// (`playerUid: ''` stub config), so the "Mine" chip and the worker role are
// unknown; when the UID arrives (setPlayerUid), the chip and the worker state
// control appear without a reload and without another game push. The snapshot
// was applied before the identity was known, so the module must re-derive the
// local role from its stored role map (H-1).

import { equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    LOCAL_UID,
    makeRequest,
    openDetail,
    openStubPage,
    pushState,
    rowFor,
} from './helpers.mjs';

const STATE_SELECT = '#logistics-state-select';

const playerIdLate = {
    name: 'player-id-late',
    description: 'the Mine chip and worker role appear when the player uid arrives after mount',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log, { playerUid: '' });

            await pushState(
                page,
                [
                    makeRequest({
                        id: 'req-mine',
                        requesterUid: LOCAL_UID,
                        requesterName: 'Local Player',
                    }),
                ],
                { [LOCAL_UID]: 'worker' },
            );
            const row = rowFor(page, 'req-mine');
            await row.waitFor({ state: 'visible', timeout: 10000 });

            // Without a known identity the request is not "mine" yet.
            equal(await row.getByText('Mine', { exact: true }).count(), 0, 'no Mine chip before the identity is known');
            log?.('Identity unknown: the Mine chip is hidden');

            // The identity arrives after the snapshot: the chip appears and the
            // worker role is re-derived from the stored role map (no new push).
            await page.evaluate((uid) => window.__LOGISTICS_TEST__.setPlayerUid(uid), LOCAL_UID);
            await row.getByText('Mine', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
            log?.('Identity arrived: the Mine chip appeared');

            await openDetail(page, 'req-mine', log);
            await page.locator(STATE_SELECT).waitFor({ state: 'visible', timeout: 10000 });
            equal(
                await page.getByText('Only logistics workers can change the state', { exact: true }).count(),
                0,
                'the worker role must be re-derived from the stored role map',
            );
            log?.('Worker state control appeared without another push');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default playerIdLate;
