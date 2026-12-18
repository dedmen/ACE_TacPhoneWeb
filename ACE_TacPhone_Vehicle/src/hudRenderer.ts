// Canvas renderer for the Air HUD.
//
// Draws the layers of plan section 7.2 in order:
//
//   1. attitude (style option: `classic` fills the sky/ground field opaque,
//      `digitblock` a translucent sky/ground wash, `rotorcraft` fully
//      see-through) + pitch ladder (10 deg classic, real 5 deg step for the
//      line styles) + optional whole-screen sky fade towards the horizon
//   2. roll cue (style option: `classic` draws the roll scale - arc, ticks,
//      zero triangle, turning with the horizon; the line styles draw a fixed
//      boresight reticle) + optional roll vector (line-and-dot, any style)
//   3. heading tape at the top edge (+/-13 deg, 2 deg ticks, 10 deg labels, HDG box)
//   4. flight path (centre waterline symbol, FPM ring with left/top/right dashes
//      at the (alpha, beta) offset)
//   5. slip ball from beta
//   6. instrument data (style option: box column, or `digitblock`'s big
//      speed/altitude digit blocks; both keep the AOA/G/Mach row)
//   7. flag badges (NO DATA > STALE > HOVER > GND) + rotor damage in red
//
// Every size and stroke is multiplied by `options.scale` (the HUD size mode).
// With `reducedMotion` the FPM snaps to whole degrees instead of gliding.
// No user-facing text is hardcoded here: badges come in via `HudBadges`, the
// box labels are instrument names/units, which the plan keeps as literals.
//
// The module is browser-free at import time: it only draws into the passed
// canvas context.

import type { HudAttitudeStyle, HudBadges, HudFrame } from './types';
import { PITCH_FOV_DEG, fpmOffsetPixels } from './attitudeMath';
import type { HudTheme } from './hudTheme';

export type { HudTheme } from './hudTheme';

/** Renderer options; all sizing derives from `scale`. */
export interface HudRenderOptions {
    scale: number;
    showPitchLadder: boolean;
    reducedMotion: boolean;
    showRawValues: boolean;
    attitudeStyle: HudAttitudeStyle;
    rollVector: boolean;
    skyFade: boolean;
}

/**
 * Screen-space y (canvas coordinates, unrotated) of every 10 deg pitch ladder
 * line that can be on screen at the given aircraft pitch.
 *
 * The pitch line at aircraft pitch `p` sits at
 * `y = cy - (p - pitchDeg) * (heightPx / PITCH_FOV_DEG) * scale`; lines whose
 * offset from the centre exceeds the canvas half-diagonal are dropped, so the
 * rotated corners still get ladder coverage. 5 deg minor ticks are derived by
 * the renderer between the returned lines.
 */
export function pitchLadderTicks(
    pitchDeg: number,
    widthPx: number,
    heightPx: number,
    scale: number,
): Array<{ y: number; label: number }> {
    const cy = heightPx / 2;
    const pxPerDeg = (heightPx / PITCH_FOV_DEG) * scale;
    const limit = Math.hypot(widthPx, heightPx) / 2;
    const ticks: Array<{ y: number; label: number }> = [];

    for (let p = -90; p <= 90; p += 10) {
        const y = cy - (p - pitchDeg) * pxPerDeg;
        if (Math.abs(y - cy) <= limit) {
            ticks.push({ y, label: p });
        }
    }
    return ticks;
}

/** Degrees to radians, clockwise positive in canvas coordinates (y down). */
function degToRad(deg: number): number {
    return (deg * Math.PI) / 180;
}

/**
 * Rotation of the roll scale, in radians, for an aircraft roll in degrees. The
 * scale turns with the horizon (counter-clockwise for a right bank, the same
 * negated rotation the attitude field uses); the zero triangle stays fixed as
 * the bank readout.
 */
export function rollScaleRotation(rollDeg: number): number {
    const rad = degToRad(rollDeg);
    // Normalize -0: canvas treats it as 0, the unit tier pins exact values.
    return rad === 0 ? 0 : -rad;
}

/**
 * Screen-space y of every 5 deg ladder line (rotorcraft style): the AH-64 line
 * of the design survey draws minors between the labelled 10 deg marks, so the
 * tick set itself carries the 5 deg step instead of deriving midpoints.
 */
export function rotorLadderTicks(
    pitchDeg: number,
    widthPx: number,
    heightPx: number,
    scale: number,
): Array<{ y: number; major: boolean; label: number }> {
    const cy = heightPx / 2;
    const pxPerDeg = (heightPx / PITCH_FOV_DEG) * scale;
    const limit = Math.hypot(widthPx, heightPx) / 2;
    const ticks: Array<{ y: number; major: boolean; label: number }> = [];

    for (let p = -90; p <= 90; p += 5) {
        const y = cy - (p - pitchDeg) * pxPerDeg;
        if (Math.abs(y - cy) <= limit) {
            ticks.push({ y, major: p % 10 === 0, label: p });
        }
    }
    return ticks;
}

/**
 * Rotation of the roll vector cue from the fixed top index, clockwise-positive
 * for a right bank (the opposite sign of `rollScaleRotation`, which turns the
 * scale with the horizon).
 */
export function rollVectorAngle(rollDeg: number): number {
    const rad = degToRad(rollDeg);
    return rad === 0 ? 0 : rad;
}

/**
 * Heading tape labels across the 0/360 wrap.
 *
 * Returns one entry per 10 deg mark inside the +/-13 deg tape: `label` is the
 * 3-digit heading of that mark, `x` is its signed degree offset from the
 * centre (the renderer multiplies by the tape's px/deg).
 */
export function headingTapeLabels(headingDeg: number): Array<{ label: string; x: number }> {
    const labels: Array<{ label: string; x: number }> = [];
    for (const offset of [-10, 0, 10]) {
        const mark = Math.round((headingDeg + offset) % 360 + 360) % 360;
        labels.push({ label: String(mark).padStart(3, '0'), x: offset });
    }
    return labels;
}

function pad3(value: number): string {
    const mark = ((Math.round(value) % 360) + 360) % 360;
    return String(mark).padStart(3, '0');
}

/**
 * Draws one HUD frame. `widthPx`/`heightPx` are the canvas' backing-store
 * size (DPR already applied by the caller).
 */
export function drawHudFrame(
    ctx: CanvasRenderingContext2D,
    widthPx: number,
    heightPx: number,
    frame: HudFrame,
    theme: HudTheme,
    options: HudRenderOptions,
    badges: HudBadges,
): void {
    const s = options.scale;
    const cx = widthPx / 2;
    const cy = heightPx / 2;
    const pxPerDeg = (heightPx / PITCH_FOV_DEG) * s;
    const rollRad = (frame.roll * Math.PI) / 180;

    ctx.save();
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, widthPx, heightPx);

    drawAttitude(ctx, widthPx, heightPx, cx, cy, pxPerDeg, rollRad, frame, theme, options);
    if (options.attitudeStyle === 'classic') {
        drawRollScale(ctx, cx, cy, frame.roll, theme, s);
    } else {
        // Both line styles carry the fixed boresight reticle instead of the
        // roll scale; the bank then reads off the tilted horizon (and the
        // optional roll vector).
        drawNoseReticle(ctx, cx, cy, theme, s);
    }
    drawHeadingTape(ctx, widthPx, cx, frame.heading, theme, s);
    drawFlightPath(ctx, cx, cy, widthPx, heightPx, frame, theme, options, s);
    if (options.rollVector) {
        drawRollVector(ctx, cx, cy, frame.roll, theme, s);
    }
    drawSlipBall(ctx, cx, heightPx, frame.slip, theme, s);
    drawBoxes(ctx, widthPx, heightPx, frame, theme, options, s);
    drawBadges(ctx, frame, theme, badges, s);

    ctx.restore();
}

// ---------------------------------------------------------------------------
// Layer 1: attitude
// ---------------------------------------------------------------------------

function drawAttitude(
    ctx: CanvasRenderingContext2D,
    widthPx: number,
    heightPx: number,
    cx: number,
    cy: number,
    pxPerDeg: number,
    rollRad: number,
    frame: HudFrame,
    theme: HudTheme,
    options: HudRenderOptions,
): void {
    const s = options.scale;
    const reach = Math.hypot(widthPx, heightPx);
    const horizonY = frame.pitch * pxPerDeg;

    ctx.save();
    ctx.translate(cx, cy);
    // The world horizon rotates opposite to the bank (roll positive = right
    // bank), so the canvas rotation is negated.
    ctx.rotate(-rollRad);

    // Only the classic style fills the field opaque; rotorcraft draws its
    // line + ladder over the see-through world (design survey, 2026-12-18),
    // and digitblock gets a translucent sky/ground wash so the horizon still
    // reads by colour while the world stays visible (same-day follow-up: the
    // pure see-through digitblock read as a black void).
    const filled = options.attitudeStyle === 'classic';
    if (filled) {
        ctx.fillStyle = theme.sky;
        ctx.fillRect(-reach, -reach, reach * 2, reach + horizonY);
        ctx.fillStyle = theme.ground;
        ctx.fillRect(-reach, horizonY, reach * 2, reach - horizonY);
    } else if (options.attitudeStyle === 'digitblock') {
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = theme.sky;
        ctx.fillRect(-reach, -reach, reach * 2, reach + horizonY);
        ctx.fillStyle = theme.ground;
        ctx.fillRect(-reach, horizonY, reach * 2, reach - horizonY);
        ctx.globalAlpha = 1;
    }

    // Whole-screen fade towards the horizon (option, every style): darkest at
    // the screen edges, clear at the horizon line, in both halves at once. It
    // rides the rotated frame, so it stays perpendicular to the horizon in a
    // bank.
    if (options.skyFade) {
        const stop = Math.min(0.99, Math.max(0.01, (horizonY + reach) / (2 * reach)));
        const fade = ctx.createLinearGradient(0, -reach, 0, reach);
        fade.addColorStop(0, 'rgba(0, 0, 0, 0.5)');
        fade.addColorStop(stop, 'rgba(0, 0, 0, 0)');
        fade.addColorStop(1, 'rgba(0, 0, 0, 0.35)');
        ctx.fillStyle = fade;
        ctx.fillRect(-reach, -reach, reach * 2, reach * 2);
    }

    ctx.strokeStyle = theme.line;
    ctx.lineWidth = (filled ? 2 : 2.5) * s;
    ctx.beginPath();
    ctx.moveTo(-reach, horizonY);
    ctx.lineTo(reach, horizonY);
    ctx.stroke();

    if (options.showPitchLadder) {
        // Classic draws the 10 deg lines from pitchLadderTicks (the unit tier
        // pins it) with 5 deg minors derived between consecutive lines; the
        // line styles draw rotorLadderTicks, whose tick set carries the 5 deg
        // step itself. The helpers' canvas y maps to this local (pre-rotation)
        // coordinate by subtracting the centre.
        const drawTick = (y: number, half: number, width: number, label: number): void => {
            ctx.lineWidth = width * s;
            ctx.beginPath();
            ctx.moveTo(-half, y);
            ctx.lineTo(half, y);
            ctx.stroke();
            if (label !== 0) {
                ctx.fillStyle = theme.label;
                ctx.font = `${11 * s}px monospace`;
                ctx.textAlign = 'left';
                ctx.textBaseline = 'middle';
                ctx.fillText(String(Math.abs(label)), half + 4 * s, y);
            }
        };
        if (!filled) {
            // Wider rungs and a real 5 deg step: the line styles trade the
            // filled field for readability over a busy map.
            for (const tick of rotorLadderTicks(frame.pitch, widthPx, heightPx, s)) {
                ctx.strokeStyle = tick.label >= 0 ? theme.ladderSky : theme.ladderGround;
                drawTick(tick.y - cy, (tick.major ? 30 : 16) * s, tick.major ? 1.5 : 1, tick.label);
            }
        } else {
            const ticks = pitchLadderTicks(frame.pitch, widthPx, heightPx, s);
            ctx.strokeStyle = theme.line;
            for (let i = 0; i < ticks.length; i += 1) {
                drawTick(ticks[i].y - cy, 22 * s, 1.5, ticks[i].label);
                if (i + 1 < ticks.length) {
                    drawTick((ticks[i].y + ticks[i + 1].y) / 2 - cy, 12 * s, 1, 0);
                }
            }
        }
    }

    ctx.restore();
}

// ---------------------------------------------------------------------------
// Layer 2: roll scale
// ---------------------------------------------------------------------------

function drawRollScale(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rollDeg: number,
    theme: HudTheme,
    s: number,
): void {
    const radius = Math.min(cx, cy) * 0.86;
    const point = (deg: number, r: number): [number, number] => [
        r * Math.sin(degToRad(deg)),
        -r * Math.cos(degToRad(deg)),
    ];

    ctx.save();
    ctx.translate(cx, cy);
    // The scale turns with the horizon; the fixed zero triangle is the readout.
    ctx.rotate(rollScaleRotation(rollDeg));

    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 1.5 * s;
    ctx.beginPath();
    ctx.arc(0, 0, radius, degToRad(-90 - 75), degToRad(-90 + 75));
    ctx.stroke();

    for (const deg of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) {
        const [x1, y1] = point(deg, radius);
        const [x2, y2] = point(deg, radius - 8 * s);
        ctx.lineWidth = (deg % 30 === 0 ? 1.5 : 1) * s;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        if (Math.abs(deg) === 30 || Math.abs(deg) === 60) {
            const [lx, ly] = point(deg, radius - 16 * s);
            ctx.fillStyle = theme.label;
            ctx.font = `${9 * s}px monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(Math.abs(deg)), lx, ly);
        }
    }

    ctx.restore();

    // Zero triangle above the scale, never rotated.
    const zx = cx;
    const zy = cy - radius;
    ctx.fillStyle = theme.line;
    ctx.beginPath();
    ctx.moveTo(zx - 5 * s, zy - 8 * s);
    ctx.lineTo(zx + 5 * s, zy - 8 * s);
    ctx.lineTo(zx, zy);
    ctx.closePath();
    ctx.fill();
}

// ---------------------------------------------------------------------------
// Layer 2b: nose reticle and roll vector (line styles)
// ---------------------------------------------------------------------------

/**
 * Fixed boresight reticle for the line styles: a ring with four diagonal
 * ticks at the screen centre. Diagonal ticks keep it clear of the waterline
 * symbol's horizontal dashes; like the waterline it never rotates - the
 * aircraft symbol is the aircraft.
 */
function drawNoseReticle(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    theme: HudTheme,
    s: number,
): void {
    const r = 5.5 * s;
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    const k = Math.SQRT1_2;
    ctx.beginPath();
    for (const [dx, dy] of [
        [k, -k],
        [k, k],
        [-k, k],
        [-k, -k],
    ] as const) {
        ctx.moveTo(cx + dx * (r + 2 * s), cy + dy * (r + 2 * s));
        ctx.lineTo(cx + dx * (r + 6 * s), cy + dy * (r + 6 * s));
    }
    ctx.stroke();
}

/**
 * Roll vector cue (design survey round 1, the line-and-dot the maintainer
 * picked): a line from the boresight that swings with the bank - clockwise
 * for a right bank - with a dot at the tip. It reads as the bank angle
 * against the fixed top index and grafts onto any attitude style.
 */
function drawRollVector(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rollDeg: number,
    theme: HudTheme,
    s: number,
): void {
    const rad = rollVectorAngle(rollDeg);
    const inner = 12 * s;
    const outer = 52 * s;
    const sin = Math.sin(rad);
    const cos = Math.cos(rad);

    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 1.5 * s;
    ctx.beginPath();
    ctx.moveTo(cx + sin * inner, cy - cos * inner);
    ctx.lineTo(cx + sin * outer, cy - cos * outer);
    ctx.stroke();

    ctx.fillStyle = theme.line;
    ctx.beginPath();
    ctx.arc(cx + sin * outer, cy - cos * outer, 3 * s, 0, Math.PI * 2);
    ctx.fill();
}

// ---------------------------------------------------------------------------
// Layer 3: heading tape
// ---------------------------------------------------------------------------

function drawHeadingTape(
    ctx: CanvasRenderingContext2D,
    widthPx: number,
    cx: number,
    headingDeg: number,
    theme: HudTheme,
    s: number,
): void {
    // Pinned to the top edge of the display: the attitude field centre must
    // stay clear for the waterline symbol and the FPM. The top-left flag
    // badges start below the tape (see drawBadges).
    const tapeY = 10 * s;
    const tapeHalf = widthPx * 0.3;
    const pxPerDeg = tapeHalf / 13;

    ctx.fillStyle = theme.boxBg;
    ctx.fillRect(cx - tapeHalf, tapeY - 10 * s, tapeHalf * 2, 20 * s);
    ctx.strokeStyle = theme.box;
    ctx.lineWidth = 1 * s;
    ctx.strokeRect(cx - tapeHalf + 0.5 * s, tapeY - 10 * s + 0.5 * s, tapeHalf * 2 - s, 20 * s - s);

    ctx.strokeStyle = theme.label;
    for (let offset = -13; offset <= 13; offset += 2) {
        const x = cx + offset * pxPerDeg;
        const tick = (offset % 10 === 0 ? 6 : 3) * s;
        ctx.lineWidth = 1 * s;
        ctx.beginPath();
        ctx.moveTo(x, tapeY - 10 * s);
        ctx.lineTo(x, tapeY - 10 * s + tick);
        ctx.stroke();
    }

    ctx.fillStyle = theme.label;
    ctx.font = `${9 * s}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const { label, x } of headingTapeLabels(headingDeg)) {
        ctx.fillText(label, cx + x * pxPerDeg, tapeY + 4 * s);
    }

    // Centre marker.
    ctx.fillStyle = theme.line;
    ctx.beginPath();
    ctx.moveTo(cx - 4 * s, tapeY - 10 * s);
    ctx.lineTo(cx + 4 * s, tapeY - 10 * s);
    ctx.lineTo(cx, tapeY - 3 * s);
    ctx.closePath();
    ctx.fill();

    // HDG box.
    const boxY = tapeY + 14 * s;
    const boxW = 64 * s;
    const boxH = 15 * s;
    ctx.fillStyle = theme.boxBg;
    ctx.fillRect(cx - boxW / 2, boxY, boxW, boxH);
    ctx.strokeStyle = theme.box;
    ctx.strokeRect(cx - boxW / 2 + 0.5 * s, boxY + 0.5 * s, boxW - s, boxH - s);
    ctx.fillStyle = theme.label;
    ctx.font = `${10 * s}px monospace`;
    ctx.fillText(`HDG ${pad3(headingDeg)}`, cx, boxY + boxH / 2);
}

// ---------------------------------------------------------------------------
// Layer 4: flight path
// ---------------------------------------------------------------------------

function drawFlightPath(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    widthPx: number,
    heightPx: number,
    frame: HudFrame,
    theme: HudTheme,
    options: HudRenderOptions,
    s: number,
): void {
    // Centre waterline symbol.
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 1.5 * s;
    ctx.beginPath();
    ctx.moveTo(cx - 14 * s, cy);
    ctx.lineTo(cx - 4 * s, cy);
    ctx.moveTo(cx + 4 * s, cy);
    ctx.lineTo(cx + 14 * s, cy);
    ctx.stroke();
    ctx.fillStyle = theme.line;
    ctx.beginPath();
    ctx.arc(cx, cy, 1.5 * s, 0, Math.PI * 2);
    ctx.fill();

    if (!frame.fpmVisible) {
        return;
    }

    // Reduced motion: snap the FPM to whole degrees instead of gliding, with
    // the same canvas size the view model used for fpmX/fpmY.
    const fpm = options.reducedMotion
        ? fpmOffsetPixels(Math.round(frame.alpha), Math.round(frame.beta), widthPx, heightPx)
        : { x: frame.fpmX, y: frame.fpmY };
    const fx = cx + fpm.x * s;
    const fy = cy + fpm.y * s;

    // Glass-cockpit FPM: a ring with the left, top and right dashes.
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 2 * s;
    ctx.beginPath();
    ctx.arc(fx, fy, 7 * s, 0, Math.PI * 2);
    ctx.moveTo(fx - 16 * s, fy);
    ctx.lineTo(fx - 10 * s, fy);
    ctx.moveTo(fx, fy - 16 * s);
    ctx.lineTo(fx, fy - 10 * s);
    ctx.moveTo(fx + 10 * s, fy);
    ctx.lineTo(fx + 16 * s, fy);
    ctx.stroke();

    if (frame.speedMs !== null) {
        ctx.fillStyle = theme.label;
        ctx.font = `${12 * s}px monospace`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(
            options.showRawValues ? frame.speedMs.toFixed(1) : String(Math.round(frame.speedMs)),
            fx + 20 * s,
            fy,
        );
    }
}

// ---------------------------------------------------------------------------
// Layer 5: slip ball
// ---------------------------------------------------------------------------

function drawSlipBall(
    ctx: CanvasRenderingContext2D,
    cx: number,
    heightPx: number,
    slipDeg: number,
    theme: HudTheme,
    s: number,
): void {
    const y = heightPx - 44 * s;
    const track = 24 * s;

    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 1 * s;
    ctx.beginPath();
    ctx.moveTo(cx - track, y);
    ctx.lineTo(cx + track, y);
    ctx.stroke();
    for (const mark of [-track, 0, track]) {
        ctx.beginPath();
        ctx.moveTo(cx + mark, y - 3 * s);
        ctx.lineTo(cx + mark, y + 3 * s);
        ctx.stroke();
    }

    const offset = Math.max(-track, Math.min(track, (slipDeg / 30) * track));
    ctx.fillStyle = theme.line;
    ctx.beginPath();
    ctx.arc(cx + offset, y, 3.5 * s, 0, Math.PI * 2);
    ctx.fill();
}

// ---------------------------------------------------------------------------
// Layer 6: instrument boxes
// ---------------------------------------------------------------------------

function drawBoxes(
    ctx: CanvasRenderingContext2D,
    widthPx: number,
    heightPx: number,
    frame: HudFrame,
    theme: HudTheme,
    options: HudRenderOptions,
    s: number,
): void {
    // The altitude animation sources' phase is metres, so the boxes show whole
    // metres with a unit (a gauge fraction would read `1000000%` at 10 km).
    const altitude = (value: number | null): string =>
        value === null
            ? '--'
            : options.showRawValues
                ? `${value.toFixed(1)} m`
                : `${Math.round(value)} m`;

    const box = (x: number, y: number, w: number, h: number): void => {
        ctx.fillStyle = theme.boxBg;
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = theme.box;
        ctx.lineWidth = 1 * s;
        ctx.strokeRect(x + 0.5 * s, y + 0.5 * s, w - s, h - s);
    };
    const text = (x: number, y: number, value: string, size: number, align: CanvasTextAlign = 'left'): void => {
        ctx.fillStyle = theme.label;
        ctx.font = `${size * s}px monospace`;
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';
        ctx.fillText(value, x, y);
    };

    if (options.attitudeStyle === 'digitblock') {
        drawDigitBlocks(ctx, widthPx, heightPx, frame, theme, options, s);
    } else {

    // Altitude in metres (baro/radar animation phases are metres) - right
    // column, below the panel's close button (top-right corner).
    const colX = widthPx - 84 * s;
    const altY = 40 * s;
    box(colX, altY, 76 * s, 32 * s);
    text(colX + 4 * s, altY + 8 * s, 'BARO', 8);
    text(colX + 72 * s, altY + 8 * s, altitude(frame.altBaro), 9, 'right');
    text(colX + 4 * s, altY + 22 * s, 'RADAR', 8);
    text(colX + 72 * s, altY + 22 * s, altitude(frame.altRadar), 9, 'right');

    // Speed (real m/s from the velocity vector, plus km/h); two lines so the
    // two units never overlap at high speed.
    const speedY = altY + 38 * s;
    box(colX, speedY, 76 * s, 26 * s);
    if (frame.speedMs !== null) {
        const mps = options.showRawValues ? frame.speedMs.toFixed(1) : String(Math.round(frame.speedMs));
        const kmh = String(Math.round(frame.speedMs * 3.6));
        text(colX + 4 * s, speedY + 7 * s, `${mps} m/s`, 8);
        text(colX + 4 * s, speedY + 19 * s, `${kmh} km/h`, 8);
    } else {
        text(colX + 4 * s, speedY + 13 * s, '-- m/s', 9);
    }

    // Vertical speed in m/s (positive up), derived from the altitude history.
    const vsY = speedY + 32 * s;
    box(colX, vsY, 76 * s, 18 * s);
    text(colX + 4 * s, vsY + 9 * s, 'VS', 8);
    if (frame.vs !== null) {
        const vsText = `${frame.vs >= 0 ? '+' : '-'}${Math.abs(frame.vs).toFixed(1)}`;
        text(colX + 72 * s, vsY + 9 * s, vsText, 9, 'right');
    } else {
        text(colX + 72 * s, vsY + 9 * s, '--', 9, 'right');
    }
    }

    // AOA / G / Mach row - bottom left.
    const rowY = heightPx - 24 * s;
    const cellW = 62 * s;
    const cellH = 17 * s;
    const cells: Array<[string, string]> = [
        ['AOA', frame.aoa === null ? '--' : `${frame.aoa.toFixed(1)} deg`],
        ['G', frame.g === null ? '--' : frame.g.toFixed(1)],
        ['MACH', frame.mach === null ? '--' : frame.mach.toFixed(2)],
    ];
    for (let i = 0; i < cells.length; i++) {
        const x = 8 * s + i * (cellW + 5 * s);
        box(x, rowY, cellW, cellH);
        text(x + 4 * s, rowY + 5 * s, cells[i][0], 7);
        text(x + 4 * s, rowY + 12 * s, cells[i][1], 9);
    }
}

/**
 * Digit-block layout (F-35 lineage, design survey round 2): speed and altitude
 * become the biggest numbers on the panel, flanking the attitude art at mid
 * height. The classic right column and speed box step aside; the bottom
 * AOA/G/Mach row (drawn by the caller) stays.
 */
function drawDigitBlocks(
    ctx: CanvasRenderingContext2D,
    widthPx: number,
    heightPx: number,
    frame: HudFrame,
    theme: HudTheme,
    options: HudRenderOptions,
    s: number,
): void {
    const cy = heightPx / 2;
    const big = (x: number, y: number, value: string, align: CanvasTextAlign): void => {
        ctx.fillStyle = theme.label;
        ctx.font = `${26 * s}px monospace`;
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';
        ctx.fillText(value, x, y);
    };
    const small = (x: number, y: number, value: string, align: CanvasTextAlign): void => {
        ctx.fillStyle = theme.box;
        ctx.font = `${9 * s}px monospace`;
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';
        ctx.fillText(value, x, y);
    };

    // Speed block at the left edge, big number over its units.
    if (frame.speedMs !== null) {
        const mps = options.showRawValues ? frame.speedMs.toFixed(1) : String(Math.round(frame.speedMs));
        big(10 * s, cy - 6 * s, mps, 'left');
        small(10 * s, cy + 14 * s, 'm/s', 'left');
        small(10 * s, cy + 26 * s, `${Math.round(frame.speedMs * 3.6)} km/h`, 'left');
    } else {
        big(10 * s, cy - 6 * s, '--', 'left');
        small(10 * s, cy + 14 * s, 'm/s', 'left');
    }

    // Altitude block at the right edge: baro as the big number, radar below.
    const baro =
        frame.altBaro === null
            ? '--'
            : options.showRawValues
                ? frame.altBaro.toFixed(1)
                : String(Math.round(frame.altBaro));
    big(widthPx - 10 * s, cy - 6 * s, baro, 'right');
    small(widthPx - 10 * s, cy + 14 * s, 'BARO m', 'right');
    small(
        widthPx - 10 * s,
        cy + 26 * s,
        frame.altRadar === null ? 'RADAR --' : `RADAR ${Math.round(frame.altRadar)}`,
        'right',
    );
}

// ---------------------------------------------------------------------------
// Layer 7: flag badges
// ---------------------------------------------------------------------------

function drawBadges(
    ctx: CanvasRenderingContext2D,
    frame: HudFrame,
    theme: HudTheme,
    badges: HudBadges,
    s: number,
): void {
    const x = 8 * s;
    // Below the heading tape, which is pinned to the top edge (0..20*s): a
    // long badge ("No live data", "Tail rotor damage") would cover the tape's
    // left end at 280 px panel widths.
    let y = 26 * s;

    const badge = (text: string, color: string): void => {
        ctx.font = `${10 * s}px monospace`;
        const w = ctx.measureText(text).width + 10 * s;
        const h = 15 * s;
        ctx.fillStyle = theme.boxBg;
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1 * s;
        ctx.strokeRect(x + 0.5 * s, y + 0.5 * s, w - s, h - s);
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x + 5 * s, y + h / 2);
        y += h + 4 * s;
    };

    // Precedence: noData > stale > hover > ground.
    const flags = frame.flags;
    if (flags.noData) {
        badge(badges.noData, theme.danger);
    } else if (flags.stale) {
        badge(badges.stale, theme.warning);
    } else if (flags.hover) {
        badge(badges.hover, theme.warning);
    } else if (flags.onGround) {
        badge(badges.ground, theme.badge);
    }
    if (flags.rotorDamage) {
        badge(badges.rotorDamage, theme.danger);
    }
    if (flags.tailRotorDamage) {
        badge(badges.tailRotorDamage, theme.danger);
    }
}
