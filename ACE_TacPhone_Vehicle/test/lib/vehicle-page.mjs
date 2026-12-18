/**
 * Vehicle-specific Playwright helpers shared by the browser and the
 * interactive suites.
 *
 * The generic host helpers (`launchHostPage`, `openAppThroughChooser`,
 * `requestApp`) live in the shared harness at
 * `ACE_TacPhone_Main/test/lib/host-page.mjs`; this file only keeps what is
 * about the Vehicle app: opening the Air HUD panel and reading UI strings
 * through the page's own localization table, so text waits and branches work
 * in any game language.
 */

/** The Air HUD panel id (the app's `VEHICLE_HUD_PANEL_ID`). */
export const VEHICLE_HUD_PANEL_ID = 'ACE_TacPhone_Vehicle_Hud';

/**
 * Resolves a localized string in the page, so text assertions are language
 * agnostic. The Vehicle app preloads its base-game keys during init(), so a
 * one-shot read is safe once the panel is open.
 */
export function vehicleT(page, key, ...args) {
    return page.evaluate(
        ({ localizationKey, formatArgs }) => window.TacPhone.localization.t(localizationKey, ...formatArgs),
        { localizationKey: key, formatArgs: args },
    );
}

/**
 * App chooser tile title: the localized `str_dn_vehicle`. The host answers
 * an unknown key with the key itself and asks the game for it on demand, so
 * trigger one resolution first, then wait until the table provides text.
 */
export async function vehicleTileTitle(page) {
    const key = 'str_dn_vehicle';
    await page.evaluate((name) => window.TacPhone.localization.t(name), key);

    const value = await page.waitForFunction(
        (name) => {
            const text = window.TacPhone.localization.t(name);
            return text === name ? undefined : text;
        },
        key,
        { timeout: 10000 },
    );

    return value.jsonValue();
}

/** Opens the Air HUD panel: the panel's Open-HUD button, else the API. */
export async function openHudPanel(page) {
    const label = await vehicleT(page, 'STR_ACE_Tacphone_Vehicle_OpenHud');
    const button = page.getByRole('button', { name: label });

    if (await button.count() > 0) {
        await button.first().click();
        return;
    }

    // The button is driver-only; without it (or if the label did not
    // resolve) open the HUD through the panel API instead.
    await page.evaluate(
        (id) => window.TacPhone.panels.open(id, { placement: 'float' }),
        VEHICLE_HUD_PANEL_ID,
    );
}
