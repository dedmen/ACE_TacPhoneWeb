// The Air HUD panel: holds the data interests for the lifetime of the mount
// and renders the canvas.
//
// - `anim` is always held; `state` (20 Hz) is held by the module whenever the
//   panel wants it. The module applies the eco policy itself: its own option
//   subscription acquires and releases the state interest on
//   `updateRate` changes, so a runtime option switch never remounts the
//   canvas and the hold/release pairs here stay balanced.
// - The six HUD options are read from the host options store and passed
//   through as a prop; the canvas keeps its instance (stable position in the
//   tree), so an option change re-draws but never remounts.
// - A thin banner above the canvas reports stale/no-data state; the canvas
//   itself also draws the localized badges.

import React from 'react';

import { t } from './i18n';
import { getHudFlags, HudCanvas } from './HudCanvas';
import type { HudOptions } from './types';
import { VEHICLE_APP, vehicleModule } from './VehicleModule';
import styles from './VehiclePanel.module.scss';

const THEME_CHOICES = ['night', 'day', 'highContrast'] as const;
const SIZE_CHOICES = ['compact', 'normal', 'large'] as const;
const RATE_CHOICES = ['full', 'eco'] as const;

/**
 * Reads one option; `options.get` can throw before the host options store is
 * ready, which reads as an absent value so the caller's fallback applies.
 * Same guard semantics as `VehicleModule.currentUpdateRateIsEco`.
 */
function getOption(key: string): unknown {
    try {
        return window.TacPhone.options.get<unknown>(VEHICLE_APP, key);
    } catch {
        return undefined;
    }
}

function readChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
    const value = getOption(key);
    return typeof value === 'string' && (allowed as readonly string[]).includes(value)
        ? value as T
        : fallback;
}

function readBool(key: string, fallback: boolean): boolean {
    const value = getOption(key);
    return typeof value === 'boolean' ? value : fallback;
}

/** The six HUD options from the options store, validated with fallbacks. */
export function readHudOptions(): HudOptions {
    return {
        hudTheme: readChoice('hudTheme', THEME_CHOICES, 'night'),
        hudSize: readChoice('hudSize', SIZE_CHOICES, 'normal'),
        updateRate: readChoice('updateRate', RATE_CHOICES, 'full'),
        showPitchLadder: readBool('showPitchLadder', true),
        reducedMotion: readBool('reducedMotion', false),
        showRawValues: readBool('showRawValues', false),
    };
}

export function HudPanel(): React.JSX.Element {
    const [options, setOptions] = React.useState<HudOptions>(() => readHudOptions());
    // The tick is passed to the module reads below for the same reason as in
    // VehiclePanel: it keeps the React Compiler's memo cache honest across
    // module notifications.
    const [tick, bump] = React.useReducer((value: number) => value + 1, 0);

    // Option changes re-read the store; the canvas is not keyed, so it never
    // remounts on a theme/size/rate change.
    React.useEffect(() => {
        return window.TacPhone.options.onDidChange((change) => {
            if (change.app === VEHICLE_APP) {
                setOptions(readHudOptions());
            }
        });
    }, []);

    // Interests and subscription for the lifetime of the mount (reference
    // counted in the module; StrictMode's double mount is harmless).
    React.useEffect(() => {
        vehicleModule.init();
        vehicleModule.holdAnim();
        vehicleModule.holdState();
        const unsubscribe = vehicleModule.subscribe(bump);
        return () => {
            unsubscribe();
            vehicleModule.releaseState();
            vehicleModule.releaseAnim();
        };
    }, []);

    // The module notifies on staleness flips; re-render here so the banner
    // tracks it without its own timer. Same flags the canvas draws, so the
    // banner and the canvas badges always agree.
    const flags = getHudFlags(options, tick);
    const noData = flags.noData;
    const stale = flags.stale;

    // Closing is the host's job: the tab chrome carries the close button, so
    // the panel renders none of its own.

    return (
        <div className={styles.hudPanel}>
            {(stale || noData) && (
                <div className={styles.hudBanner} role="status">
                    {noData
                        ? t('STR_ACE_Tacphone_Vehicle_NoData')
                        : t('STR_ACE_Tacphone_Vehicle_Stale')}
                </div>
            )}
            <HudCanvas options={options} />
        </div>
    );
}
