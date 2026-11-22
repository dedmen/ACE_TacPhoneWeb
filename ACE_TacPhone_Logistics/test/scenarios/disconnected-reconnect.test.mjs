// Transport disconnect: the warning banner shows and "New request" disables;
// on reconnect the banner goes away and the module re-syncs (a GetState
// snapshot request followed by the SetRole re-assertion).

import { equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    getRequests,
    openStubPage,
} from './helpers.mjs';

const disconnectedReconnect = {
    name: 'disconnected-reconnect',
    description: 'disconnected shows the banner and blocks new requests; reconnect re-syncs',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            // `role="status"` is "name from author", so the locator matches
            // the role only; the text is asserted separately.
            const banner = page.getByRole('status');
            await banner.waitFor({ state: 'detached', timeout: 10000 });
            const newRequest = page.getByRole('button', { name: 'New request', exact: true });
            await newRequest.waitFor({ state: 'visible', timeout: 10000 });
            equal(await newRequest.isDisabled(), false, 'New request must be enabled while connected');

            await page.evaluate(() => window.__LOGISTICS_TEST__.setConnected(false));
            await banner.waitFor({ state: 'visible', timeout: 10000 });
            equal((await banner.textContent()).trim(), 'Not connected to the game', 'the banner explains the disconnect');
            equal(await newRequest.isDisabled(), true, 'New request must disable while disconnected');
            log?.('Disconnected: banner shown, New request disabled');

            // Reconnect: the banner clears and the module re-syncs (the
            // transport already sent the initial sync on mount, so everything
            // recorded after this point belongs to the reconnection).
            await page.evaluate(() => window.__LOGISTICS_TEST__.clearRequests());
            await page.evaluate(() => window.__LOGISTICS_TEST__.setConnected(true));
            await banner.waitFor({ state: 'detached', timeout: 10000 });
            equal(await newRequest.isDisabled(), false, 'New request must re-enable on reconnect');

            const commands = (await getRequests(page)).map((request) => request.c);
            const stateIndex = commands.indexOf('GetLogisticsState');
            const roleIndex = commands.indexOf('SetRole');
            ok(
                stateIndex !== -1 && roleIndex > stateIndex,
                `the reconnect must re-sync GetState then SetRole, got [${commands.join(', ')}]`,
            );
            log?.('Reconnected: banner gone, GetState and SetRole re-sent');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default disconnectedReconnect;
