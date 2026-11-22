// Theme store: the active display variant and its JS palette.
//
// Apps that cannot read CSS custom properties (canvas, SVG, OpenLayers) call
// `window.TacPhone.theme.palette()`. The palette is a frozen object that only
// changes when the variant changes, so a 10 Hz or 20 Hz renderer can call it in
// render without allocating.
//
// `Backend/Theme.ts` and `theme/tokens.css` are the two allowlisted sources of
// raw colour values (see scripts/check-styles.mjs and AGENTS/style.md).

import type { ThemePalette, ThemeVariant } from "@ace-tacphone/api";

/** Every display variant, in host display order. */
export const THEME_VARIANTS: readonly ThemeVariant[] = ["field", "night", "day"];

/** Default variant used before a host display option exists. */
export const DEFAULT_THEME_VARIANT: ThemeVariant = "field";

/** Stable, frozen palette per variant; keep in lockstep with `theme/tokens.css`. */
const PALETTES: Record<ThemeVariant, ThemePalette> = {
    field: Object.freeze({
        black: "#070805",
        bg: "#0d0f0a",
        panel: "#14170f",
        surface: "#1b1f15",
        raised: "#242a1c",
        inset: "#0a0c07",
        line: "#343b28",
        lineStrong: "#4c553a",
        text: "#d9ddc7",
        textMuted: "#a2a88f",
        textFaint: "#757c63",
        accent: "#d5a13c",
        accentStrong: "#efbb55",
        onAccent: "#12140d",
        onDanger: "#0b0705",
        ok: "#9ab55d",
        warn: "#e0a03a",
        danger: "#c4553c",
        dangerText: "#e88a70",
        focus: "#f0c46a",
        iconPlate: "#b9b7a4",
        iconInk: "#20231a",
    }),
    night: Object.freeze({
        black: "#050302",
        bg: "#0a0705",
        panel: "#120d09",
        surface: "#1a120c",
        raised: "#251a11",
        inset: "#070403",
        line: "#3a2a1d",
        lineStrong: "#553d28",
        text: "#e0b18c",
        textMuted: "#b3886a",
        textFaint: "#7f614c",
        accent: "#e08a45",
        accentStrong: "#f2a25c",
        onAccent: "#120a05",
        onDanger: "#0b0503",
        ok: "#c08a55",
        warn: "#e0a03a",
        danger: "#e0603f",
        dangerText: "#f0937a",
        focus: "#f2a25c",
        iconPlate: "#b9b7a4",
        iconInk: "#20231a",
    }),
    day: Object.freeze({
        black: "#17180f",
        bg: "#b5ae97",
        panel: "#c7c0a9",
        surface: "#d4cdb6",
        raised: "#ded8c2",
        inset: "#a8a18b",
        line: "#8c846c",
        lineStrong: "#6d6550",
        text: "#17180f",
        textMuted: "#3f3d2f",
        textFaint: "#5d5947",
        accent: "#6a4a12",
        accentStrong: "#4f360b",
        onAccent: "#f2ead2",
        onDanger: "#f7eee0",
        ok: "#3f5a1c",
        warn: "#7a4c07",
        danger: "#8d2c18",
        dangerText: "#7a2412",
        focus: "#4a3209",
        iconPlate: "#efe9d6",
        iconInk: "#20231a",
    }),
};

type ThemeListener = (variant: ThemeVariant) => void;

/**
 * The active variant plus change notifications.
 *
 * Only one variant is active per page in v1. `ThemeRoot` may override the
 * variant of a subtree for a deliberate preview, but the store stays the
 * source for `theme.palette()`.
 */
class ThemeStore {
    private active: ThemeVariant = DEFAULT_THEME_VARIANT;
    private readonly listeners = new Set<ThemeListener>();

    constructor() {
        this.apply();
    }

    /** Active display variant. */
    variant(): ThemeVariant {
        return this.active;
    }

    /** Frozen palette of the active variant. */
    palette(): ThemePalette {
        return PALETTES[this.active];
    }

    /** Frozen palette of one variant, for previews and tests. */
    paletteOf(variant: ThemeVariant): ThemePalette {
        return PALETTES[variant];
    }

    /** Subscribes to variant changes; returns the unsubscribe function. */
    onDidChange(listener: ThemeListener): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    /**
     * Host-only setter (not part of the app `ThemeApi`): switch the page variant
     * and repaint every subscriber. Apps only read the active variant.
     */
    setVariant(variant: ThemeVariant): void {
        if (variant === this.active)
            return;

        this.active = variant;
        this.apply();

        for (const listener of [...this.listeners]) {
            try {
                listener(variant);
            } catch (error) {
                console.error("TacPhone theme listener failed:", error);
            }
        }
    }

    /** Writes the variant to the document so `[data-tp-theme]` CSS applies. */
    private apply(): void {
        if (typeof document === "undefined")
            return;

        document.documentElement.dataset.tpTheme = this.active;
    }
}

/** The one page-wide theme store. */
export const theme = new ThemeStore();
