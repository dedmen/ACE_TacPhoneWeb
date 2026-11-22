// Local-time rendering of a fixed UTC epoch-seconds string: the rendered
// HH:MM must match the runtime's own Intl result (timezone-safe).

import { assert, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    FIXED_EPOCH,
    makeRequest,
    openStubPage,
    pushState,
    rowFor,
} from './helpers.mjs';

const localTimeRendering = {
    name: 'local-time-rendering',
    description: 'a fixed UTC epoch-seconds string renders as the viewer-local time',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await pushState(page, [
                makeRequest({ id: 'req-time', created: FIXED_EPOCH }),
            ]);
            await rowFor(page, 'req-time').waitFor({ state: 'visible', timeout: 10000 });

            // The app formats with Intl.DateTimeFormat(undefined, { hour:
            // '2-digit', minute: '2-digit', hour12: false, hourCycle:
            // 'h23' }); compute the expectation in the page with the same
            // options so any timezone (and any ICU build, which may render
            // midnight as "24:00" without hourCycle) passes.
            const expected = await page.evaluate(
                (epochSeconds) =>
                    new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false, hourCycle: 'h23' })
                        .format(new Date(epochSeconds * 1000)),
                Number(FIXED_EPOCH),
            );

            const row = rowFor(page, 'req-time');
            await row.getByText(expected, { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
            log?.(`Created ${FIXED_EPOCH} renders as ${expected} in this runtime`);

            // The detail view renders the same fixed time in its full date line.
            await row.click();
            const detail = await page.getByText(new RegExp(expected)).first();
            assert(await detail.isVisible(), 'the detail date line carries the same local time');

            equal(expected.length, 5, 'the rendered time is HH:MM');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default localTimeRendering;
