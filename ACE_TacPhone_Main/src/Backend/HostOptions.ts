// Host-owned options registered with the per-app options registry.
//
// The host is not an app, but its options want the same UI: the Options panel
// renders every registered schema, so the host registers a small one under
// `HOST_OPTIONS_APP`. `registerHostOptions()` is called from the built-in
// main app's `init()`, once the stringtable is ready, and is idempotent.

import { appOptions } from "./AppOptions";
import { audio } from "./Audio";
import { t } from "./i18n";

/** Registry name of the host's own options. */
export const HOST_OPTIONS_APP = "ACE_TacPhone_Host";
/** Key of the master volume option. */
export const AUDIO_VOLUME_KEY = "audioVolume";

let registered = false;

/**
 * Registers the host options and applies the current master volume. Safe to
 * call repeatedly: a second call (StrictMode / a host re-init) returns early,
 * and `register()` keeps the values the user already chose.
 */
export function registerHostOptions(): void {
    if (registered)
        return;

    registered = true;

    appOptions.register({
        app: HOST_OPTIONS_APP,
        title: t('STR_A3_Audio1'),
        options: [
            {
                key: AUDIO_VOLUME_KEY,
                label: t('STR_ACE_Tacphone_Options_AudioVolume'),
                description: t('STR_ACE_Tacphone_Options_AudioVolume_Description'),
                type: 'number',
                default: 100,
                min: 0,
                max: 100,
                step: 1,
            },
            {
                key: "audioTestSound",
                label: t('STR_ACE_Tacphone_Options_AudioTestSound'),
                type: 'action',
                // The click is the user gesture that unlocks the audio context.
                onClick: () => audio.playTestSound(appOptions.get<number>(HOST_OPTIONS_APP, AUDIO_VOLUME_KEY)),
            },
        ],
    });

    applyAudioVolume();

    // Follow slider changes, resets and a reloaded saved layout.
    appOptions.onDidChange(change => {
        if (change.app !== HOST_OPTIONS_APP)
            return;

        if (change.key !== undefined && change.key !== AUDIO_VOLUME_KEY)
            return;

        applyAudioVolume();
    });
}

/** Applies the stored master volume (default 100) to the audio engine. */
function applyAudioVolume(): void {
    const value = appOptions.get<number>(HOST_OPTIONS_APP, AUDIO_VOLUME_KEY);
    if (typeof value === "number" && Number.isFinite(value))
        audio.setMasterVolume(value);
}
