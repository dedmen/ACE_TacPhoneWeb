// HUD palettes and size scaling.
//
// The three HUD modes are functional instrument modes, independent of the page
// theme variant:
// - `night` / `day`: neutral chrome (lines, labels, boxes, badges, warnings and
//   danger) comes from the matching theme palette, so the HUD follows the same
//   visual language as the rest of the terminal. Sky/ground attitude art and
//   the translucent backdrop stay app-owned because they must stay legible over
//   terrain.
// - `highContrast`: a self-contained aviation palette, app-owned.
//
// `getHudTheme` is called once per animation frame, so every palette is built
// once and cached; it never allocates during rendering.

import type { ThemePalette } from '@ace-tacphone/api';

import type { HudSizeMode, HudThemeName } from './types';

/** Every colour the HUD renderer may use, per theme. */
export interface HudThemeColors {
    /** Full-canvas backdrop (translucent; the map shows through). */
    bg: string;
    /** Sky side of the attitude field. */
    sky: string;
    /** Ground side of the attitude field. */
    ground: string;
    /** Primary lines: horizon, ladder, tapes, markers. */
    line: string;
    /** Rotorcraft-style ladder: sky-side and ground-side tick colour. */
    ladderSky: string;
    ladderGround: string;
    /** Text and tick labels. */
    label: string;
    /** Instrument box borders. */
    box: string;
    /** Instrument box fill. */
    boxBg: string;
    /** Warning badges (HOVER, STALE). */
    warning: string;
    /** Damage badges (rotor damage). */
    danger: string;
    /** Neutral badges (GND) and the HDG box text. */
    badge: string;
}

/** Alias used by the renderer signature. */
export type HudTheme = HudThemeColors;

/** Attitude art and backdrop: instrument geometry, app-owned and allowlisted.
 * The sky side is always lighter than the ground side, so the horizon reads
 * "up" by luminance, not only by the horizon line. */
const ART: Record<HudThemeName, { bg: string; sky: string; ground: string; ladderSky: string; ladderGround: string }> = {
    night: {
        bg: 'rgba(0, 0, 0, 0.45)',
        sky: '#16291c',
        ground: '#07130b',
        ladderSky: '#7fd4e8',
        ladderGround: '#b08968',
    },
    day: {
        bg: 'rgba(255, 255, 255, 0.78)',
        sky: '#cfe8ff',
        ground: '#93a884',
        ladderSky: '#33628f',
        ladderGround: '#6f5b40',
    },
    highContrast: {
        bg: 'rgba(0, 0, 0, 0.88)',
        sky: '#1c1c1c',
        ground: '#000000',
        ladderSky: '#ffffff',
        ladderGround: '#ffffff',
    },
};

/** The high-contrast mode is a complete aviation palette, not theme chrome. */
const HIGH_CONTRAST: HudThemeColors = {
    bg: ART.highContrast.bg,
    sky: ART.highContrast.sky,
    ground: ART.highContrast.ground,
    ladderSky: ART.highContrast.ladderSky,
    ladderGround: ART.highContrast.ladderGround,
    line: '#ffffff',
    label: '#ffffff',
    box: '#ffffff',
    boxBg: 'rgba(0, 0, 0, 0.9)',
    warning: '#ffffff',
    danger: '#ff3b3b',
    badge: '#ffffff',
};

/** Neutral chrome fallback for a host that cannot provide a palette. */
const NEUTRAL_FALLBACK: Record<'night' | 'day', {
    text: string;
    muted: string;
    panel: string;
    warning: string;
    danger: string;
}> = {
    night: {
        text: '#e0b18c',
        muted: '#b3886a',
        panel: '#120d09',
        warning: '#e0a03a',
        danger: '#f0937a',
    },
    day: {
        text: '#17180f',
        muted: '#3f3d2f',
        panel: '#c7c0a9',
        warning: '#7a4c07',
        danger: '#7a2412',
    },
};

/** Resolves one frozen theme palette, or null outside a host page. */
function paletteFor(mode: 'night' | 'day'): ThemePalette | null {
    if (typeof window === 'undefined')
        return null;

    try {
        const api = window.TacPhone?.theme;
        if (api === undefined)
            return null;

        return api.paletteOf(mode);
    } catch {
        return null;
    }
}

function buildHudTheme(name: HudThemeName): HudThemeColors {
    if (name === 'highContrast')
        return HIGH_CONTRAST;

    const art = ART[name];
    const palette = paletteFor(name);
    const fallback = NEUTRAL_FALLBACK[name];

    return {
        bg: art.bg,
        sky: art.sky,
        ground: art.ground,
        ladderSky: art.ladderSky,
        ladderGround: art.ladderGround,
        line: palette?.text ?? fallback.text,
        label: palette?.text ?? fallback.text,
        box: palette?.textMuted ?? fallback.muted,
        boxBg: palette?.panel ?? fallback.panel,
        warning: palette?.warn ?? fallback.warning,
        danger: palette?.dangerText ?? fallback.danger,
        badge: palette?.text ?? fallback.text,
    };
}

const CACHE = new Map<HudThemeName, HudThemeColors>();

/** Resolves one HUD theme by name; cached after the first call. */
export function getHudTheme(name: HudThemeName): HudTheme {
    const cached = CACHE.get(name);
    if (cached !== undefined)
        return cached;

    const built = buildHudTheme(name);
    CACHE.set(name, built);
    return built;
}

/** Line/font size multiplier for a HUD size mode. */
export function scaleForSizeMode(size: HudSizeMode): number {
    switch (size) {
        case 'compact':
            return 0.75;
        case 'large':
            return 1.25;
        case 'normal':
        default:
            return 1;
    }
}
