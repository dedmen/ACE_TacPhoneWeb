/** Localized text helper for the Radio app. */
export const t = (key: string, ...args: Array<string | number>): string =>
    window.TacPhone.localization.t(key, ...args);

/**
 * Base-game stringtable keys used by the Radio app.
 *
 * The app's own keys live in the add-on stringtable (the `Radio` container of
 * `addons/tacphone/stringtable.xml`) and are loaded by the host, so only the
 * base-game keys below need preloading.
 */
export const RADIO_BASE_GAME_STRINGS: readonly string[] = [
    'STR_3DEN_Display3DEN_ControlsHint_Cancel',
    'str_a3_cfgvehicles_modulechat_f_arguments_channel_0',
    'str_a3_cfgvehicles_modulevolume_f_0',
    'str_a3_left',
    'str_a3_normal',
    'str_a3_right',
    'str_a3_rscdisplaygameoptions_buttonlayout',
    'str_a3_stop',
    'str_radio',
    'str_ui_debug_but_apply',
    'str_xbox_voice_speakers',
];
