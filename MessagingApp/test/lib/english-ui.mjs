/**
 * Locale guard for the Messenger Playwright scenarios.
 *
 * The browser scenarios drive the UI by its English labels (the app chooser
 * tile, "New chat", the debug toolbar, the public-rooms section). The host
 * page renders in the game language, so on a non-English mission every one of
 * those locators would time out with no hint that the locale is the cause. The
 * guard reads the page's active language once the host stringtable is loaded
 * and skips the scenario with a clear message instead.
 */

import { skip } from '../../../ACE_TacPhone_Main/test/lib/skip.mjs';

/** Skips with a clear message when the page does not render in English. */
export async function requireEnglishUi(page) {
    const language = await page
        .evaluate(async () => {
            const localization = window.TacPhone?.localization;
            if (!localization) {
                return '';
            }

            await localization.whenReady?.();
            return localization.language?.() ?? '';
        })
        .catch(() => '');

    const isEnglish =
        /^en(-|$)/i.test(language.trim()) ||
        /^english$/i.test(language.trim());

    if (!isEnglish) {
        skip(
            `The page renders in "${language || 'an unknown language'}"; the scenario drives the UI with English labels. ` +
                'Run it with the game language set to English.',
        );
    }
}
