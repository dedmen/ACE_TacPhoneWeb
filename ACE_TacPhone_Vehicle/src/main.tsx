// App module entry for ACE_TacPhone_Vehicle.
//
// Registers the two panels (control panel + Air HUD) and the six HUD options
// in the host Options panel. Game pushes
// (`Vehicle.Anim` / `Vehicle.State` / `Vehicle.Changed` / `Vehicle.Crew`) are
// handed to the page-wide `vehicleModule` singleton; the panels subscribe to
// the module themselves, so nothing else needs to know about the pushes.
//
// StrictMode-safe: `init()` is guarded (a second call returns early, so the
// localization listener is registered at most once) and GetTacPhoneApps()
// only builds a plain panel list.

import type { AppPanelInfo, AppOptionDefinition } from '@ace-tacphone/api';
import { TACPHONE_API_VERSION } from '@ace-tacphone/api';

import {
    VEHICLE_APP,
    VEHICLE_HUD_PANEL_ID,
    VEHICLE_PANEL_ID,
    vehicleModule,
} from './VehicleModule';
import { t, VEHICLE_BASE_GAME_STRINGS } from './i18n';
import { HudPanel } from './HudPanel';
import { installVehicleTestHooks } from './testHook';
import { VehiclePanel } from './VehiclePanel';

/** Contract version this app was built against; checked by the host. */
export const apiVersion = TACPHONE_API_VERSION;

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export const VEHICLE_OPTION_KEYS = {
    hudTheme: 'hudTheme',
    hudSize: 'hudSize',
    updateRate: 'updateRate',
    showPitchLadder: 'showPitchLadder',
    reducedMotion: 'reducedMotion',
    showRawValues: 'showRawValues',
} as const;

const VEHICLE_OPTIONS = (): readonly AppOptionDefinition[] => [
    {
        key: VEHICLE_OPTION_KEYS.hudTheme,
        label: t('STR_ACE_Tacphone_Vehicle_Options_HudTheme_Label'),
        type: 'select',
        default: 'night',
        choices: [
            { label: t('str_a3_cfgvehicles_modulestrategicmapmoduleopen_f_arguments_daytime_values_night_0'), value: 'night' },
            { label: t('str_a3_cfgvehicles_modulestrategicmapmoduleopen_f_arguments_daytime_values_day_0'), value: 'day' },
            { label: t('STR_A3_OPTIONS_CONTRAST_HIGH'), value: 'highContrast' },
        ],
    },
    {
        key: VEHICLE_OPTION_KEYS.hudSize,
        label: t('STR_ACE_Tacphone_Vehicle_Options_HudSize_Label'),
        type: 'select',
        default: 'normal',
        choices: [
            { label: t('STR_ACE_Tacphone_Vehicle_Options_HudSize_Compact'), value: 'compact' },
            { label: t('str_a3_normal'), value: 'normal' },
            { label: t('str_large'), value: 'large' },
        ],
    },
    {
        key: VEHICLE_OPTION_KEYS.updateRate,
        label: t('STR_ACE_Tacphone_Vehicle_Options_UpdateRate_Label'),
        type: 'select',
        default: 'full',
        choices: [
            { label: t('STR_ACE_Tacphone_Vehicle_Options_UpdateRate_Full'), value: 'full' },
            { label: t('STR_ACE_Tacphone_Vehicle_Options_UpdateRate_Eco'), value: 'eco' },
        ],
    },
    {
        key: VEHICLE_OPTION_KEYS.showPitchLadder,
        label: t('STR_ACE_Tacphone_Vehicle_Options_ShowPitchLadder_Label'),
        type: 'boolean',
        default: true,
    },
    {
        key: VEHICLE_OPTION_KEYS.reducedMotion,
        label: t('STR_ACE_Tacphone_Vehicle_Options_ReducedMotion_Label'),
        type: 'boolean',
        default: false,
    },
    {
        key: VEHICLE_OPTION_KEYS.showRawValues,
        label: t('STR_ACE_Tacphone_Vehicle_Options_ShowRawValues_Label'),
        type: 'boolean',
        default: false,
    },
];

/**
 * Registers (or replaces) the Vehicle option schema. Called from init() and
 * re-called when the string table changes, so option labels resolve once the
 * strings arrive; the host keeps the values the user already chose.
 */
export function registerVehicleOptions(): void {
    window.TacPhone.options.register({
        app: VEHICLE_APP,
        title: t('str_dn_vehicle'),
        options: VEHICLE_OPTIONS(),
    });
}

// init() guard state, module-level so a reloaded app directory (or a host
// re-init) cannot accumulate localization listeners and duplicate the option
// schema.
let initialized = false;
let localizationUnsub: (() => void) | null = null;

/**
 * One-time setup, called by the host before GetTacPhoneApps(). Guarded: a
 * second init (StrictMode / host re-init) returns early, so the
 * localization listener is registered at most once.
 */
export async function init(): Promise<void> {
    if (initialized) {
        return;
    }
    // Set before the await: a second init running while the first is still
    // awaiting must not register a second listener.
    initialized = true;

    // Some UI labels reuse base-game keys; load them before the option
    // schema or a panel needs them.
    await window.TacPhone.localization.load(VEHICLE_BASE_GAME_STRINGS);

    registerVehicleOptions();

    // Labels are `t()` lookups resolved when the schema is built, so a later
    // table change (for example an on-demand key arriving) re-registers the
    // schema; the host keeps the values the user already chose. The release
    // is never called in production (the app lives as long as the page), but
    // keeping it makes the guard honest and gives a future teardown
    // something to call.
    localizationUnsub?.();
    localizationUnsub = window.TacPhone.localization.onDidChange(() => {
        registerVehicleOptions();
    });

    // The module's one-time setup (options sync); guarded inside the module.
    vehicleModule.init();

    // Live-suite probe (window.__TACPHONE_VEHICLE_TEST__).
    installVehicleTestHooks();
}

// ---------------------------------------------------------------------------
// Panels
// ---------------------------------------------------------------------------

/** Helicopter silhouette (rotor, mast, fuselage, tail, skids). */
function vehicleIcon(): string {
    return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 640 512'%3E%3Cpath d='M112 56h320a12 12 0 010 24H112a12 12 0 010-24z'/%3E%3Cpath d='M256 80h32v80h-32z'/%3E%3Cpath d='M176 160h248a88 88 0 0188 88v8a64 64 0 01-64 64H216a88 88 0 01-88-88v-8a64 64 0 0148-64z'/%3E%3Cpath d='M448 192h104v56H448z'/%3E%3Cpath d='M536 152h32v96h-32z'/%3E%3Ccircle cx='576' cy='176' r='32'/%3E%3Cpath d='M184 344h16v64h-16z'/%3E%3Cpath d='M352 344h16v64h-16z'/%3E%3Cpath d='M144 408h288a12 12 0 010 24H144a12 12 0 010-24z'/%3E%3C/svg%3E";
}

/** Attitude indicator (horizon ring, horizon line, pitch marker). */
function hudIcon(): string {
    return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 640 512'%3E%3Cpath fill-rule='evenodd' d='M320 24a248 248 0 100 496 248 248 0 000-496zm0 40a208 208 0 110 416 208 208 0 010-416z'/%3E%3Cpath d='M120 244h400v24H120z'/%3E%3Cpath d='M320 192l40 52H280z'/%3E%3C/svg%3E";
}

export function GetTacPhoneApps(): Array<AppPanelInfo> {
    return [
        {
            id: VEHICLE_PANEL_ID,
            appComponent: VehiclePanel,
            GetDefaultTitle() {
                return t('str_dn_vehicle');
            },
            GetTacPhoneIcon() {
                return vehicleIcon();
            },
        },
        {
            id: VEHICLE_HUD_PANEL_ID,
            appComponent: HudPanel,
            GetDefaultTitle() {
                return t('STR_ACE_Tacphone_Vehicle_HudTitle');
            },
            GetTacPhoneIcon() {
                return hudIcon();
            },
        },
    ];
}

// ---------------------------------------------------------------------------
// Game pushes
// ---------------------------------------------------------------------------

/**
 * Forwards every routed game push to the vehicle module. The module handles
 * the four `Vehicle.*` commands and ignores anything else, and coalesces the
 * React notifications, so both panels stay in sync from this one handler.
 */
export function OnMessageFromGame(message: object): void {
    const packet = message as { c?: unknown };
    if (typeof packet.c === 'string') {
        vehicleModule.applyPush(packet.c, message);
    }
}
