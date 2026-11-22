/** Localized text helper for the Logistics app. */
export const t = (key: string, ...args: Array<string | number>): string =>
    window.TacPhone.localization.t(key, ...args);

/**
 * Base-game stringtable keys used by the Logistics app.
 *
 * They are not part of the add-on stringtable, so the app preloads them from
 * the game in bulk during `init()`, before any panel renders.
 */
export const LOGISTICS_BASE_GAME_STRINGS: string[] = [
    'str_disp_back',
    'str_disp_close',
    'str_a3_rscattributetaskdescription_titledescription',
    'str_a3_cfgvehicles_modulezoneprotection_f_arguments_show',
    'str_support_done',
    'str_word_all',
    'STR_3DEN_Display3DEN_History',
    'STR_DISP_OPT_OPEN',
];
