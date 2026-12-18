// Canvas host for the sling scope.
//
// Mirrors `HudCanvas` structurally: a ResizeObserver on the parent tracks
// the CSS size, the backing store is multiplied by devicePixelRatio, and
// the rAF loop pauses while the document is hidden or the canvas is not
// visible (offsetParent null / zero width). The scope is 5 Hz data with no
// interpolation, so each frame just builds the model from the latest
// `Vehicle.Sling` sample and draws it (reduced motion and full rate are
// the same path).
//
// Colours: the canvas paints on a near-black field, so the neutral chrome
// (rings, labels, heli, FWD) and the semantic tier colours come from the
// active page palette via `window.TacPhone.theme.palette()` — the same
// allowlisted source `hudTheme.ts` reads (`paletteOf`), just the active
// variant instead of a fixed HUD mode, so the scope follows the page
// theme like the rest of the control panel. A neutral fallback covers a
// host without a theme API. Both caches (palette, localized strings) are
// invalidated on theme / localization changes, never per frame.

import React from 'react';

import { t } from './i18n';
import { buildSlingScopeModel, type SlingScopeModel } from './slingModel';
import type { SlingPayload } from './types';
import { vehicleModule } from './VehicleModule';
import styles from './VehiclePanel.module.scss';

interface SlingScopeProps {
    /** View radius in metres (20, 40 or 50); the scan radius is the game's (see `slingModel`). */
    range: 20 | 40 | 50;
    /** True while the last `Vehicle.Sling` push is older than 1 s. */
    stale: boolean;
}

/** Every colour the scope renderer may use. */
interface SlingScopePalette {
    /** Near-black canvas background (the HUD's black token). */
    bg: string;
    /** Faint lines: rings, crosshair. */
    line: string;
    /** Secondary text: FWD marker, target names. */
    label: string;
    /** De-emphasized: 'no' tier, empty state. */
    faint: string;
    /** Hook pick, heli glyph, attached cargo. */
    accent: string;
    onAccent: string;
    ok: string;
    warn: string;
    danger: string;
    /** Mono (data) and UI font stacks from the --tp-* tokens. */
    fontMono: string;
    fontUi: string;
}

/** Localized strings drawn into the canvas (never hardcoded in the draw path). */
interface SlingScopeStrings {
    noCargo: string;
    stale: string;
    below: string;
    attached: string;
    unavailable: string;
}

/** Neutral fallback for a host that cannot provide a palette. */
const NEUTRAL: SlingScopePalette = {
    bg: '#070805',
    line: 'rgba(224, 177, 140, 0.18)',
    label: 'rgba(224, 177, 140, 0.55)',
    faint: 'rgba(224, 177, 140, 0.32)',
    accent: '#efbb55',
    onAccent: '#120d09',
    ok: '#9ab55d',
    warn: '#e0a03a',
    danger: '#e88a70',
    fontMono: 'ui-monospace, monospace',
    fontUi: 'system-ui, sans-serif',
};

const paletteCache: { palette: SlingScopePalette | null } = { palette: null };

/** Resolves the scope palette once per theme variant; never allocates per frame. */
function getSlingScopePalette(): SlingScopePalette {
    if (paletteCache.palette) {
        return paletteCache.palette;
    }
    let palette = NEUTRAL;
    try {
        const api = window.TacPhone?.theme;
        if (api !== undefined) {
            const p = api.palette();
            palette = {
                bg: p.black,
                line: withAlpha(p.textMuted, 0.35),
                label: p.textMuted,
                faint: p.textFaint,
                accent: p.accentStrong,
                onAccent: p.onAccent,
                ok: p.ok,
                warn: p.warn,
                danger: p.dangerText,
                fontMono: NEUTRAL.fontMono,
                fontUi: NEUTRAL.fontUi,
            };
            const sheet = getComputedStyle(document.documentElement);
            const mono = sheet.getPropertyValue('--tp-font-data').trim();
            const ui = sheet.getPropertyValue('--tp-font-ui').trim();
            if (mono !== '') {
                palette = { ...palette, fontMono: mono };
            }
            if (ui !== '') {
                palette = { ...palette, fontUi: ui };
            }
        }
    } catch {
        palette = NEUTRAL;
    }
    paletteCache.palette = palette;
    return palette;
}

const stringsCache: { strings: SlingScopeStrings | null } = { strings: null };

function buildSlingStrings(): SlingScopeStrings {
    if (!stringsCache.strings) {
        stringsCache.strings = {
            noCargo: t('STR_ACE_Tacphone_Vehicle_SlingScope_NoCargo'),
            stale: t('STR_ACE_Tacphone_Vehicle_Stale'),
            below: t('STR_ACE_Tacphone_Vehicle_SlingScope_Below'),
            attached: t('STR_ACE_Tacphone_Vehicle_SlingScope_Attached'),
            unavailable: t('STR_ACE_Tacphone_Vehicle_SlingScope_Unavailable'),
        };
    }
    return stringsCache.strings;
}

/** Converts a #rrggbb / #rgb colour to an rgba() string at the given alpha. */
function withAlpha(color: string, alpha: number): string {
    const hex = color.trim();
    if (!hex.startsWith('#')) {
        return color;
    }
    let r = 0;
    let g = 0;
    let b = 0;
    if (hex.length === 4) {
        r = parseInt(hex.slice(1, 2), 16) * 17;
        g = parseInt(hex.slice(2, 3), 16) * 17;
        b = parseInt(hex.slice(3, 4), 16) * 17;
    } else if (hex.length === 7) {
        r = parseInt(hex.slice(1, 3), 16);
        g = parseInt(hex.slice(3, 5), 16);
        b = parseInt(hex.slice(5, 7), 16);
    } else {
        return color;
    }
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function tierColor(palette: SlingScopePalette, tier: SlingScopeModel['targets'][number]['tier']): string {
    switch (tier) {
        case 'ok':
            return palette.ok;
        case 'warn':
            return palette.warn;
        case 'danger':
            return palette.danger;
        case 'no':
            return palette.faint;
    }
}

/**
 * Draws one sling scope frame. `widthPx`/`heightPx` are CSS pixels (the
 * caller applied the DPR transform).
 */
function drawSlingScope(
    ctx: CanvasRenderingContext2D,
    widthPx: number,
    heightPx: number,
    model: SlingScopeModel,
    palette: SlingScopePalette,
    strings: SlingScopeStrings,
    stale: boolean,
): void {
    const cx = widthPx / 2;
    const cy = heightPx / 2;

    // 1. Near-black backdrop (the HUD's black token).
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, widthPx, heightPx);

    // 2. Range rings with metre labels (tiny mono, faint).
    ctx.lineWidth = 1;
    ctx.font = `10px ${palette.fontMono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const ring of model.rings) {
        const radius = ring.metres * model.pxPerM;
        ctx.strokeStyle = palette.line;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = palette.faint;
        ctx.fillText(`${ring.metres}`, cx, cy - radius + 7);
    }

    // 3. Faint crosshair at the heli.
    ctx.strokeStyle = palette.line;
    ctx.beginPath();
    ctx.moveTo(cx - 16, cy);
    ctx.lineTo(cx + 16, cy);
    ctx.moveTo(cx, cy - 16);
    ctx.lineTo(cx, cy + 16);
    ctx.stroke();

    // 3b. Hook reach: a true-scale circle at the pilot hook's horizontal
    //     reach (the sample's `hookReachM`, `HOOK_REACH_M` when omitted) —
    //     the cargo inside this circle is what the hook can grab. It
    //     scales with the view like the rings; the accent tone marks it
    //     against the faint range rings (at the 20 m view it sits on the
    //     first ring, which is the reach itself).
    ctx.strokeStyle = withAlpha(palette.accent, 0.55);
    ctx.beginPath();
    ctx.arc(cx, cy, model.hookReachPx, 0, Math.PI * 2);
    ctx.stroke();

    // 4. FWD marker at the top edge (forward is up, always).
    ctx.fillStyle = palette.label;
    ctx.font = `700 10px ${palette.fontUi}`;
    ctx.fillText('FWD', cx, 10);
    ctx.beginPath();
    ctx.moveTo(cx - 4, 17);
    ctx.lineTo(cx + 4, 17);
    ctx.lineTo(cx, 11);
    ctx.closePath();
    ctx.fill();

    // 5. Targets: the footprint rect rotated to the target's heading (the box
    //    length axis is the nose-to-tail direction), in the tier colour, with
    //    name + clearance labels.
    ctx.font = `10px ${palette.fontUi}`;
    for (const target of model.targets) {
        const x = cx + target.x;
        const y = cy + target.y;
        const color = target.attached ? palette.accent : tierColor(palette, target.tier);

        // Axis-aligned envelope of the rotated box: label and tag placement.
        const rotRad = (target.rotDeg * Math.PI) / 180;
        const rotCos = Math.abs(Math.cos(rotRad));
        const rotSin = Math.abs(Math.sin(rotRad));
        const envHalfW = (target.wPx / 2) * rotCos + (target.hPx / 2) * rotSin;
        const envHalfH = (target.wPx / 2) * rotSin + (target.hPx / 2) * rotCos;

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rotRad);
        ctx.fillStyle = withAlpha(color, 0.14);
        ctx.fillRect(-target.wPx / 2, -target.hPx / 2, target.wPx, target.hPx);
        ctx.strokeStyle = color;
        ctx.strokeRect(-target.wPx / 2, -target.hPx / 2, target.wPx, target.hPx);
        // Hook pick: an accent outline ring hugging the rotated box.
        if (target.isHookPick) {
            ctx.strokeRect(-target.wPx / 2 - 4, -target.hPx / 2 - 4, target.wPx + 8, target.hPx + 8);
        }
        ctx.restore();

        // Name (muted UI font) beside the box, clearance line below it. A
        // negative clearance (the cargo roof pokes above the belly — the
        // scan allows it within the 0.5 m below-filter) reads as level with
        // the hook, so the label floors at 0.
        const clearanceLabel = target.clearance !== null
            ? Math.max(0, target.clearance).toFixed(1)
            : '--';
        const labelX = target.labelSide === 'left' ? x - envHalfW - 5 : x + envHalfW + 5;
        ctx.textAlign = target.labelSide === 'left' ? 'right' : 'left';
        ctx.fillStyle = palette.label;
        ctx.font = `10px ${palette.fontUi}`;
        ctx.fillText(target.name, labelX, y - 4);
        let stateText: string;
        let stateColor: string;
        if (target.attached) {
            stateText = strings.attached.replace('%1', clearanceLabel);
            stateColor = palette.accent;
        } else if (target.tier === 'no') {
            stateText = strings.unavailable;
            stateColor = palette.faint;
        } else {
            stateText = strings.below.replace('%1', clearanceLabel);
            stateColor = tierColor(palette, target.tier);
        }
        ctx.font = `10px ${palette.fontMono}`;
        ctx.fillStyle = stateColor;
        ctx.fillText(stateText, labelX, y + 8);

        // Hook pick: a HOOK tag above the envelope (below it when clipped).
        if (target.isHookPick) {
            ctx.font = `700 9px ${palette.fontUi}`;
            const tagWidth = ctx.measureText('HOOK').width + 10;
            const tagX = x - tagWidth / 2;
            let tagY = y - envHalfH - 19;
            if (tagY < 2) {
                tagY = y + envHalfH + 6;
            }
            ctx.fillStyle = palette.accent;
            ctx.fillRect(tagX, tagY, tagWidth, 13);
            ctx.fillStyle = palette.onAccent;
            ctx.textAlign = 'center';
            ctx.fillText('HOOK', x, tagY + 7);
        }
    }

    // 6. Rope line from the heli to the carried cargo, under the glyph.
    for (const target of model.targets) {
        if (!target.attached) {
            continue;
        }
        ctx.save();
        ctx.strokeStyle = palette.accent;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + target.x, cy + target.y);
        ctx.stroke();
        ctx.restore();
    }

    // 7. Heli glyph, drawn last so it stays on top of the rope line. A
    //    neutral tone: the accent belongs to the hook-reach circle, so the
    //    fixed-size glyph never reads as the reach indicator.
    drawHeliGlyph(ctx, cx, cy, palette.faint);

    // 8. Empty state: rings + glyph only, faint centered word.
    if (model.empty) {
        ctx.fillStyle = palette.faint;
        ctx.font = `700 11px ${palette.fontUi}`;
        ctx.textAlign = 'center';
        ctx.fillText(strings.noCargo.toUpperCase(), cx, cy + 26);
    }

    // 9. Stale: dim the last sample and flag it (the existing Stale pattern).
    if (stale) {
        ctx.fillStyle = withAlpha(palette.bg, 0.55);
        ctx.fillRect(0, 0, widthPx, heightPx);
        ctx.font = `700 11px ${palette.fontUi}`;
        const text = strings.stale.toUpperCase();
        const width = ctx.measureText(text).width + 28;
        ctx.fillStyle = withAlpha(palette.bg, 0.9);
        ctx.fillRect(cx - width / 2, cy - 12, width, 24);
        ctx.strokeStyle = palette.warn;
        ctx.strokeRect(cx - width / 2, cy - 12, width, 24);
        ctx.fillStyle = palette.warn;
        ctx.textAlign = 'center';
        ctx.fillText(text, cx, cy);
    }
}

/** Small top-down heli (rotor disc, blades, fuselage, tail), nose up. */
function drawHeliGlyph(ctx: CanvasRenderingContext2D, cx: number, cy: number, accent: string): void {
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.fillStyle = accent;
    ctx.lineWidth = 1;

    // Rotor disc + blades.
    ctx.beginPath();
    ctx.arc(cx, cy - 2, 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 8, cy - 2);
    ctx.lineTo(cx + 8, cy - 2);
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx, cy + 6);
    ctx.stroke();

    // Fuselage (nose up) with tail boom.
    ctx.beginPath();
    ctx.ellipse(cx, cy + 3, 3, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy + 8);
    ctx.lineTo(cx, cy + 13);
    ctx.stroke();
    // Tail rotor.
    ctx.beginPath();
    ctx.moveTo(cx - 3, cy + 13);
    ctx.lineTo(cx + 3, cy + 13);
    ctx.stroke();

    ctx.restore();
}

export function SlingScope({ range, stale }: SlingScopeProps): React.JSX.Element {
    const containerRef = React.useRef<HTMLDivElement>(null);
    const canvasRef = React.useRef<HTMLCanvasElement>(null);
    // Latest props for the rAF loop without re-binding the effect.
    const viewRef = React.useRef({ range, stale });
    viewRef.current = { range, stale };
    // Idempotent loop starter, set by the main effect; the re-render effect
    // below uses it to re-assert the loop when the panel becomes visible.
    const startLoopRef = React.useRef<() => void>(() => undefined);

    React.useEffect(() => {
        const container = containerRef.current;
        const canvas = canvasRef.current;
        if (!container || !canvas) {
            return;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            return;
        }

        let cssWidth = 0;
        let cssHeight = 0;
        let raf = 0;

        const resize = (): void => {
            const dpr = window.devicePixelRatio || 1;
            cssWidth = container.clientWidth;
            cssHeight = container.clientHeight;
            canvas.width = Math.max(1, Math.round(cssWidth * dpr));
            canvas.height = Math.max(1, Math.round(cssHeight * dpr));
        };

        const isPaused = (): boolean =>
            document.visibilityState === 'hidden'
            || container.offsetParent === null
            || container.clientWidth === 0;

        const draw = (): void => {
            if (cssWidth === 0 || cssHeight === 0) {
                return;
            }
            const view = viewRef.current;
            const dpr = window.devicePixelRatio || 1;
            const snapshot = vehicleModule.getSnapshot();
            const sling: SlingPayload | null = snapshot.sling ?? null;
            const model = buildSlingScopeModel(sling, {
                widthPx: cssWidth,
                heightPx: cssHeight,
                rangeM: view.range,
            });

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            drawSlingScope(ctx, cssWidth, cssHeight, model, getSlingScopePalette(), buildSlingStrings(), view.stale);
        };

        const loop = (): void => {
            raf = 0;
            if (!isPaused()) {
                draw();
                raf = requestAnimationFrame(loop);
            }
        };

        const start = (): void => {
            if (raf === 0) {
                raf = requestAnimationFrame(loop);
            }
        };

        const stop = (): void => {
            if (raf !== 0) {
                cancelAnimationFrame(raf);
                raf = 0;
            }
        };

        const observer = new ResizeObserver(() => {
            resize();
            start(); // a visible size again resumes the loop
        });
        observer.observe(container);

        const onVisibilityChange = (): void => {
            start();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);

        resize();
        start();
        startLoopRef.current = start;

        // Caches: rebuild on a theme / table change, and once here on mount
        // so a switch while unmounted cannot serve stale values.
        paletteCache.palette = null;
        stringsCache.strings = null;
        const stopThemeWatch = window.TacPhone.theme.onDidChange(() => {
            paletteCache.palette = null;
        });
        const stopStringsWatch = window.TacPhone.localization.onDidChange(() => {
            stringsCache.strings = null;
        });

        return () => {
            stop();
            observer.disconnect();
            document.removeEventListener('visibilitychange', onVisibilityChange);
            stopThemeWatch();
            stopStringsWatch();
            startLoopRef.current = () => undefined;
        };
    }, []);

    // Re-assert the loop after every render: a background tab becoming
    // visible fires neither visibilitychange nor a size change, but the 5 Hz
    // sling pushes keep re-rendering the panel. `start` is idempotent and a
    // paused container reschedules nothing.
    React.useEffect(() => {
        startLoopRef.current();
    });

    return (
        <div className={styles.slingCanvasHost} ref={containerRef}>
            <canvas ref={canvasRef} className={styles.slingCanvas} />
        </div>
    );
}
