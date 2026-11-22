// The role segmented control flips the active segment and sends exactly one
// `SetRole` request with the new role (and stores the app option).

import { equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    clickRole,
    getRequests,
    openStubPage,
} from './helpers.mjs';

const roleControlSendsSetrole = {
    name: 'role-control-sends-setrole',
    description: 'the role segmented control flips and sends a SetRole request with the new role',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            // Initial role is player (the module default before any push).
            await page.getByRole('button', { name: 'Normal player', exact: true })
                .waitFor({ state: 'visible', timeout: 10000 });
            equal(
                await page.getByRole('button', { name: 'Normal player', exact: true }).getAttribute('data-active'),
                'true',
                'the Normal player segment starts active',
            );

            await clickRole(page, 'worker');
            log?.('Switched the segmented control to Logistics worker');

            equal(
                await page.getByRole('button', { name: 'Logistics worker', exact: true }).getAttribute('data-active'),
                'true',
                'the Logistics worker segment becomes active after the switch',
            );

            // The switch must have sent exactly one SetRole { role: "worker" }
            // (the option listener is the single send path, M-11) and stored
            // the option. The mount-time re-assertion used role "player", so
            // the worker count must be exactly one.
            const setRoleRequests = (await getRequests(page)).filter(
                (request) => request.c === 'SetRole',
            );
            equal(
                setRoleRequests.filter((request) => request.role === 'worker').length,
                1,
                'switching to worker must send exactly one SetRole request with role "worker"',
            );
            equal(
                await page.evaluate(() => window.__LOGISTICS_TEST__.storedRole),
                'worker',
                'the role option must be stored as "worker"',
            );

            // The server confirms through a Role.Changed push for the local
            // uid; the control must stay on worker.
            await page.evaluate(() =>
                window.__LOGISTICS_TEST__.push({ c: 'Logistics.Role.Changed', uid: 'local-1', role: 'worker' }),
            );
            equal(
                await page.getByRole('button', { name: 'Logistics worker', exact: true }).getAttribute('data-active'),
                'true',
                'the worker segment stays active after the confirming push',
            );

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default roleControlSendsSetrole;
