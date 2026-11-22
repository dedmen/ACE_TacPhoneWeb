/**
 * The bundled stringtable must be the active table before the apps load.
 *
 * On a fresh page nothing has resolved panel content yet, so the probe keys
 * below were never touched by a `t()` call. If the bundled table decoded only
 * after `Localization.Info` arrived, the active table would still be empty and
 * the keys would resolve only on first use (on-demand `Localization.Get`).
 */

import { assert } from '../lib/assertions.mjs';
import { launchHostPage } from '../lib/host-page.mjs';
import { skip } from '../lib/skip.mjs';

export const name = 'localization-preload';
export const description = 'Bundled stringtable is active before app load';

// Keys that ship in the bundled stringtable but are only rendered inside app
// panels; a fresh page has not resolved any of them.
const PROBE_KEYS = [
    'STR_ACE_Tacphone_Radio_Card_Lr',
    'STR_ACE_Tacphone_Radio_Card_Sr',
];

export async function run({ pageUrl }) {
    const { browser, page } = await launchHostPage({ pageUrl });

    try {
        const appsLoaded = await page
            .waitForFunction(() => (window.TacPhone?.apps?.knownPanels?.size ?? 0) > 0, null, { timeout: 30000 })
            .then(() => true)
            .catch(() => false);

        if (!appsLoaded) {
            skip('The host page did not load any app; nothing to preload against.');
        }

        const missing = await page.evaluate(
            (keys) => keys.filter((key) => !window.TacPhone.localization.has(key)),
            PROBE_KEYS,
        );

        assert(
            missing.length === 0,
            `Bundled strings were not preloaded before app load (first use only): ${missing.join(', ')}`,
        );
    } finally {
        await browser.close().catch(() => {});
    }
}
