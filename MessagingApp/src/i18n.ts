/** Localized text helper for the Messenger app (the shared `t` from the contract). */
export { t } from '@ace-tacphone/api';

/**
 * Base-game stringtable keys used by the Messenger app.
 *
 * They are not part of the add-on stringtable, so the app preloads them from
 * the game in bulk during `init()`, before any panel renders.
 */
export const MESSENGER_BASE_GAME_STRINGS: readonly string[] = [
    'STR_A3_TargetBootcampTable_direct',
    'str_a3_cfgvehicles_modulecuratoraddaddons_f_arguments_mode_values_remove',
    'str_a3_cfgvehicles_modulecuratoraddeditableobjects_arguments_addcrew_values_yes',
    'str_a3_forward',
    'str_a3_orange_hub_post_timelinelabel',
    'str_a3_rscdisplaycurator_modegroups_tooltip',
    'str_a3_rscdisplaydynamicgroups_button_join',
    'str_a3_rscdisplaydynamicgroups_players',
    'str_a3_rscdisplaydynamicgroups_you',
    'str_disp_close',
    'str_network_creating',
    'str_a3_rscdisplayremotemissions_buttonlog',
    'str_a3_c_man_messenger_01_f0',
    'str_brief_group',
    'str_disp_multi_join',
    'str_network_sending',
    'STR_3DEN_Attributes_Radar_RadarOff_text',
    'STR_3DEN_Display3DEN_ControlsHint_Cancel',
    'str_3den_display3den_menubar_search_text',
    'STR_MISSION_PUBLIC',
];
