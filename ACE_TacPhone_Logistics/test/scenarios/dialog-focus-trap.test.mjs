// The modal sheet holds Tab focus (it declares aria-modal) and returns it to
// the opener on close (L-21): Tab wraps inside the dialog, Shift+Tab wraps
// at the other end, and closing with Escape re-focuses the "New request"
// button that opened it.

import { assert, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    openStubPage,
} from './helpers.mjs';

const FOCUSABLE_SELECTOR =
    'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

const dialogFocusTrap = {
    name: 'dialog-focus-trap',
    description: 'Tab stays inside the dialog, wraps around, and the opener re-gains focus on close',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await page.getByRole('button', { name: 'New request', exact: true }).click();
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible', timeout: 10000 });

            // Focus starts on the description textarea (the dialog's focus effect).
            await page.waitForFunction(
                () => document.activeElement?.id === 'logistics-new-description',
                null,
                { timeout: 10000 },
            );

            const focusableCount = await page.evaluate((selector) =>
                document
                    .querySelector('[role="dialog"]')
                    .querySelectorAll(selector).length,
                FOCUSABLE_SELECTOR,
            );
            assert(focusableCount >= 2, `the dialog has focusable controls (got ${focusableCount})`);

            // One full Tab lap: focus never leaves the dialog and returns to
            // the first control.
            for (let press = 1; press <= focusableCount; press += 1) {
                await page.keyboard.press('Tab');
                const inside = await page.evaluate(() =>
                    document.activeElement?.closest('[role="dialog"]') !== null,
                );
                assert(inside, `focus stayed inside the dialog after Tab press ${press}`);
            }
            equal(
                await page.evaluate(() => document.activeElement?.id),
                'logistics-new-description',
                'one full Tab lap wraps to the first control',
            );
            log?.('Tab wrapped inside the dialog');

            // Shift+Tab at the first control wraps to the last one (the Back
            // button, with Send disabled in a fresh dialog).
            await page.keyboard.press('Shift+Tab');
            equal(
                (await page.evaluate(() => document.activeElement?.textContent ?? '')).trim(),
                'Back',
                'Shift+Tab wraps to the last focusable control',
            );
            log?.('Shift+Tab wrapped to the last control');

            // Close with Escape: focus returns to the opener.
            await page.keyboard.press('Escape');
            await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 10000 });
            const opener = page.getByRole('button', { name: 'New request', exact: true });
            await opener.waitFor({ state: 'visible', timeout: 10000 });
            const openerHandle = await opener.elementHandle();
            equal(
                await openerHandle.evaluate((element) => document.activeElement === element),
                true,
                'focus returns to the opener on close (L-21)',
            );
            log?.('Focus returned to the opener on close');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default dialogFocusTrap;
