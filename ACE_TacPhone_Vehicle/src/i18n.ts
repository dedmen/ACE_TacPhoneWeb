/** Localized text helper for the Vehicle app. */
export const t = (key: string, ...args: Array<string | number>): string =>
    window.TacPhone.localization.t(key, ...args);

/**
 * Base-game stringtable keys used by the Vehicle app.
 *
 * They are not part of the add-on stringtable, so the app preloads them from
 * the game in bulk during `init()`, before any panel renders.
 */
export const VEHICLE_BASE_GAME_STRINGS: readonly string[] = [
    'str_a3_normal',
    'str_a3_rscdisplaygarage_tab_crew',
    'str_a3_rscdisplaymain_buttoncontrols',
    'str_a3_rscdisplaydynamicgroups_you',
    'str_a3_cfgvehicles_modulestrategicmapmoduleopen_f_arguments_daytime_values_day_0',
    'str_a3_cfgvehicles_modulestrategicmapmoduleopen_f_arguments_daytime_values_night_0',
    'str_credit_fp2engine',
    'str_disp_arcunit_fuel',
    'str_dn_vehicle',
    'str_hc_menu_speed',
    'str_large',
    'STR_3DEN_Attributes_Radar_RadarOn_text',
    'STR_A3_AutoHover1',
    'STR_A3_CfgVehicles_ModuleSlingload_F_ModuleDescription_Cargo_0',
    'STR_A3_OPTIONS_CONTRAST_HIGH',
];
