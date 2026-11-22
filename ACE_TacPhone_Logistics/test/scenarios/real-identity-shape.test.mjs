// Real identity shape: the game sends two different values, a session-local
// `playerId` (`"0"` here, as in singleplayer) and the stable `playerUid`
// (`"uid-1"`). Ownership ("Mine" chip, requester cancel) must key on the UID
// only — a request whose `requesterUid` happens to equal the numeric
// `playerId` is NOT the local player's request (C-1).

import { assert, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    LOCAL_UID,
    makeRequest,
    openDetail,
    openStubPage,
    pushState,
    rowFor,
} from './helpers.mjs';

const PLAYER_ID = '0';

const realIdentityShape = {
    name: 'real-identity-shape',
    description: 'ownership matches the player UID, never the session-local player id',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        const cancelButton = (page) => page.getByRole('button', { name: 'Cancel request', exact: true });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log, {
                playerId: PLAYER_ID,
                playerUid: LOCAL_UID,
            });

            // The snapshot carries both namespaces and they differ.
            const gameInfo = await page.evaluate(() => window.TacPhone.gameInfo.get());
            equal(gameInfo.playerId, PLAYER_ID, 'the stub exposes the session-local player id');
            equal(gameInfo.playerUid, LOCAL_UID, 'the stub exposes the stable player UID');
            assert(gameInfo.playerId !== gameInfo.playerUid, 'playerId and playerUid must be distinct');

            await pushState(page, [
                makeRequest({ id: 'req-mine', requesterUid: LOCAL_UID, requesterName: 'Local Player' }),
                // requesterUid equals the numeric playerId: not an owner.
                makeRequest({ id: 'req-collide', requesterUid: PLAYER_ID, requesterName: 'Other Player' }),
            ]);
            await rowFor(page, 'req-mine').waitFor({ state: 'visible', timeout: 10000 });
            await rowFor(page, 'req-collide').waitFor({ state: 'visible', timeout: 10000 });

            // The stable UID marks the real owner's request.
            equal(
                await rowFor(page, 'req-mine').getByText('Mine', { exact: true }).count(),
                1,
                'the request filed by the local UID shows the Mine chip',
            );
            await openDetail(page, 'req-mine', log);
            await cancelButton(page).waitFor({ state: 'visible', timeout: 10000 });
            await page.getByRole('button', { name: 'Back', exact: true }).click();
            await rowFor(page, 'req-mine').waitFor({ state: 'visible', timeout: 10000 });
            log?.('The UID-owned request is mine and cancellable by its requester');

            // A requesterUid equal to the numeric playerId is someone else.
            equal(
                await rowFor(page, 'req-collide').getByText('Mine', { exact: true }).count(),
                0,
                'a request whose requesterUid equals playerId must not show the Mine chip',
            );
            await openDetail(page, 'req-collide', log);
            equal(
                await cancelButton(page).count(),
                0,
                'a request whose requesterUid equals playerId must not be cancellable in player role',
            );
            log?.('The numeric player id never grants ownership');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default realIdentityShape;
