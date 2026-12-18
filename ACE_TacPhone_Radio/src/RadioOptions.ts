// Options the Radio app exposes in the host Options panel.
//
// The schema is a factory: labels are `t()` lookups resolved when the schema
// is built, and `init()` re-registers it when the localization table changes.

import type { AppOptionDefinition } from '@ace-tacphone/api';
import { onAppOptionsChanged, readOptionBool, readOptionChoice, readOptionNumber } from '@ace-tacphone/api';
import { t } from './i18n';

/** App name used as the options registration key. */
export const RADIO_APP = 'ACE_TacPhone_Radio';

/**
 * Radio push interval (ms): the single owner of the default and bounds on the
 * web side. The SQF mirrors the same values as PUSH_MS_DEFAULT / PUSH_MS_MIN
 * next to MAX_PUSH_MS in apps/radio/script_component.hpp; change both.
 */
export const PUSH_MS = 250;
export const PUSH_MS_MIN = 100;
export const PUSH_MS_MAX = 2000;

export const RADIO_OPTION_KEYS = {
    showRadios: 'showRadios',
    layout: 'layout',
    pushMs: 'pushMs',
    allowRemoteTransmit: 'allowRemoteTransmit',
    notifyRemoteTransmit: 'notifyRemoteTransmit',
} as const;

/** The settings the panel reads. */
export interface RadioSettings {
    showRadios: 'both' | 'sr' | 'lr';
    layout: 'normal' | 'compact';
    pushMs: number;
    allowRemoteTransmit: boolean;
    notifyRemoteTransmit: boolean;
}

export const RADIO_DEFAULTS: RadioSettings = {
    showRadios: 'both',
    layout: 'normal',
    pushMs: PUSH_MS,
    allowRemoteTransmit: true,
    notifyRemoteTransmit: true,
};

/** The option schema; built on demand so labels always use the active table. */
const RADIO_OPTIONS = (): readonly AppOptionDefinition[] => [
    {
        key: RADIO_OPTION_KEYS.showRadios,
        label: t('STR_ACE_Tacphone_Radio_Options_ShowRadios'),
        type: 'select',
        default: RADIO_DEFAULTS.showRadios,
        choices: [
            { label: t('STR_ACE_Tacphone_Radio_Options_Both'), value: 'both' },
            { label: t('STR_ACE_Tacphone_Radio_Options_Sr'), value: 'sr' },
            { label: t('STR_ACE_Tacphone_Radio_Options_Lr'), value: 'lr' },
        ],
    },
    {
        key: RADIO_OPTION_KEYS.layout,
        label: t('str_a3_rscdisplaygameoptions_buttonlayout'),
        type: 'select',
        default: RADIO_DEFAULTS.layout,
        choices: [
            { label: t('str_a3_normal'), value: 'normal' },
            { label: t('STR_ACE_Tacphone_Radio_Options_LayoutCompact'), value: 'compact' },
        ],
    },
    {
        key: RADIO_OPTION_KEYS.pushMs,
        label: t('STR_ACE_Tacphone_Radio_Options_PushRate'),
        type: 'number',
        default: RADIO_DEFAULTS.pushMs,
        min: PUSH_MS_MIN,
        max: PUSH_MS_MAX,
        step: 100,
        unit: 'ms',
    },
    {
        key: RADIO_OPTION_KEYS.allowRemoteTransmit,
        label: t('STR_ACE_Tacphone_Radio_Options_AllowRemoteTransmit'),
        type: 'boolean',
        default: RADIO_DEFAULTS.allowRemoteTransmit,
    },
    {
        key: RADIO_OPTION_KEYS.notifyRemoteTransmit,
        label: t('STR_ACE_Tacphone_Radio_Options_NotifyRemoteTransmit'),
        type: 'boolean',
        default: RADIO_DEFAULTS.notifyRemoteTransmit,
    },
];

/** Registers the Radio option schema; called from the app's init(). */
export function registerRadioOptions(): void {
    window.TacPhone.options.register({
        app: RADIO_APP,
        title: t('STR_ACE_Tacphone_Radio_Panel_Title'),
        options: RADIO_OPTIONS(),
    });
}

function readPushMs(fallback: number): number {
    const value = readOptionNumber(RADIO_APP, RADIO_OPTION_KEYS.pushMs, fallback);
    return Math.min(PUSH_MS_MAX, Math.max(PUSH_MS_MIN, Math.round(value)));
}

/** Reads and validates the current Radio settings. */
export function readRadioSettings(): RadioSettings {
    return {
        showRadios: readOptionChoice(RADIO_APP, RADIO_OPTION_KEYS.showRadios, ['both', 'sr', 'lr'], RADIO_DEFAULTS.showRadios),
        layout: readOptionChoice(RADIO_APP, RADIO_OPTION_KEYS.layout, ['normal', 'compact'], RADIO_DEFAULTS.layout),
        pushMs: readPushMs(RADIO_DEFAULTS.pushMs),
        allowRemoteTransmit: readOptionBool(RADIO_APP, RADIO_OPTION_KEYS.allowRemoteTransmit, RADIO_DEFAULTS.allowRemoteTransmit),
        notifyRemoteTransmit: readOptionBool(RADIO_APP, RADIO_OPTION_KEYS.notifyRemoteTransmit, RADIO_DEFAULTS.notifyRemoteTransmit),
    };
}

/** Calls `listener` with fresh settings after any Radio option changes. */
export function onRadioSettingsChanged(listener: (settings: RadioSettings) => void): () => void {
    return onAppOptionsChanged(RADIO_APP, () => {
        listener(readRadioSettings());
    });
}
