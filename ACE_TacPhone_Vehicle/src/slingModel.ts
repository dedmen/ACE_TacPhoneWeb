// Pure, draw-ready model for the sling scope canvas.
//
// `buildSlingScopeModel` is the single step between one `Vehicle.Sling`
// sample and the canvas: it applies the scope's rotation convention, the
// true-scale view mapping, the clearance tiering and the hook-pick rule.
// The canvas component only draws the returned model; it contains no
// positioning or tier logic of its own.
//
// Rotation convention (pinned by test/unit/sling-model.unit.mjs): the canvas
// is rotated so the heli's forward points up (screen −Y), with the world
// frame X = east, Y = north. For heli heading H (degrees) a world offset
// (relX, relY) maps to screen space (y down) as
//
//   sx =  (relX · cos H − relY · sin H) · scale
//   sy = −(relX · sin H + relY · cos H) · scale
//
// Worked example (heading 90°, heli facing east): a target due north
// (relX 0, relY +50) renders LEFT of centre, and one due east
// (relX +50, relY 0, in front of the heli) renders ABOVE centre.
//
// Browser-free: no window/DOM access, so the unit tier can import it
// straight through the in-memory bundle.

import type { SlingPayload, SlingTarget } from './types';

/** Clearance tier: ok > 10 m, warn 3..10 m, danger < 3 m, no = unloadable. */
export type SlingTier = 'ok' | 'warn' | 'danger' | 'no';

/** One range ring to draw, at `metres` from the centre. */
export interface SlingScopeRing {
    metres: number;
}

/** One target placed in screen space, relative to the canvas centre (y down). */
export interface SlingScopeTarget {
    netId: string;
    name: string;
    x: number;
    y: number;
    /** Footprint width in px (body-frame lateral extent), clamped to the minimum. */
    wPx: number;
    /** Footprint length in px (body-frame extent along the target's heading), clamped to the minimum. */
    hPx: number;
    /**
     * Canvas rotation (degrees, y-down clockwise) that aligns the box's length
     * axis (its height) with the target's forward direction: the target's
     * heading minus the view heading, normalized to (−180, 180]. 0 when the
     * target flies with the heli, or when the sample omits the target heading.
     */
    rotDeg: number;
    tier: SlingTier;
    /** The side of the box (farther from centre) the name label sits on. */
    labelSide: 'left' | 'right';
    /** True when this target is the cargo the heli currently carries. */
    attached: boolean;
    /** True when this is the hook pick (nearest canLoad, non-attached). */
    isHookPick: boolean;
    /** Metres of clearance below the hook; null when the sample omitted it. */
    clearance: number | null;
    /** Horizontal range from the heli in metres (placement distance). */
    rangeM: number;
}

/** The draw-ready model for one sling sample. */
export interface SlingScopeModel {
    /** Helicopter heading in degrees (the rotation applied). */
    heading: number;
    /**
     * View radius in metres (the outer ring; the game caps the scan at
     * 50 m 3D — mirrors `SLING_SCAN_RADIUS` in
     * apps/vehicle/script_component.hpp).
     */
    rangeM: 20 | 40 | 50;
    /** True-scale mapping, pixels per metre. */
    pxPerM: number;
    /** Hook reach circle radius in px (true scale: the sample's `hookReachM`, `HOOK_REACH_M` when omitted). */
    hookReachPx: number;
    rings: SlingScopeRing[];
    targets: SlingScopeTarget[];
    /** NetId of the hook pick; null when there is none. */
    primaryNetId: string | null;
    /** True when the sample carries no targets (the canvas shows the empty state). */
    empty: boolean;
}

/** The view the model builds for; `rangeM` is the view radius, not the scan. */
export interface SlingScopeView {
    widthPx: number;
    heightPx: number;
    rangeM: 20 | 40 | 50;
    /** Replaces the sample's heading (tests, fixed-view previews). */
    headingOverride?: number;
}

/** A 2 m footprint is invisible at 50 m view; keep tiny crates visible. */
export const MIN_FOOTPRINT_PX = 3;
/**
 * The pilot hook's horizontal reach in metres, the default when a sample
 * omits `hookReachM` (the game sends it in every `Vehicle.Sling` push,
 * mirroring the game-side `SLING_ATTACH_2D`). The scope draws it as a
 * true-scale circle at the centre so the pilot sees which cargo is inside
 * the hook's grab distance.
 */
export const HOOK_REACH_M = 5;
/** Ring spacing per view radius (20 m view → 5 m rings, 40 m view → 10 m rings, 50 m view → 10 m rings). */
const RING_SPACING: Record<20 | 40 | 50, number> = { 20: 5, 40: 10, 50: 10 };

/**
 * Clearance tier for one target. `canLoad !== true` is always 'no' (the
 * target is drawn but de-emphasized); an omitted clearance cannot be tiered
 * either. Boundaries: > 10 ok, 3..10 warn (3 inclusive), < 3 danger.
 */
export function slingTier(target: SlingTarget): SlingTier {
    if (target.canLoad !== true) {
        return 'no';
    }
    const clearance = target.clearance;
    if (typeof clearance !== 'number' || !Number.isFinite(clearance)) {
        return 'no';
    }
    if (clearance > 10) {
        return 'ok';
    }
    if (clearance >= 3) {
        return 'warn';
    }
    return 'danger';
}

/**
 * The target the Hook action will pick: the NEAREST (horizontal range)
 * target with `canLoad === true` that is not already attached. This must
 * stay in lockstep with the game's `fnc_doSlingLoad` scan (nearest-first
 * canLoad). Returns null when nothing is pickable (or the sample is absent).
 */
export function primaryTarget(payload: SlingPayload | null | undefined): SlingTarget | null {
    if (payload === null || payload === undefined) {
        return null;
    }
    let best: SlingTarget | null = null;
    let bestRange = Number.POSITIVE_INFINITY;
    for (const target of payload.targets) {
        if (target.canLoad !== true || target.attached === true) {
            continue;
        }
        if (typeof target.relX !== 'number' || typeof target.relY !== 'number') {
            // An unplaceable target cannot be the nearest: the game's scan
            // positions every target it reports.
            continue;
        }
        const range = Math.hypot(target.relX, target.relY);
        if (range < bestRange) {
            bestRange = range;
            best = target;
        }
    }
    return best;
}

/**
 * World offset (metres) → screen space (px, y down) relative to the canvas
 * centre, for the given heading. See the module header for the convention.
 */
export function worldToScreen(
    relX: number,
    relY: number,
    headingDeg: number,
    pxPerM: number,
): { x: number; y: number } {
    const hRad = (headingDeg * Math.PI) / 180;
    const cos = Math.cos(hRad);
    const sin = Math.sin(hRad);
    return {
        x: (relX * cos - relY * sin) * pxPerM,
        y: -(relX * sin + relY * cos) * pxPerM,
    };
}

/**
 * Normalizes a heading delta to (−180, 180], so 190° reads as −170° and the
 * canvas takes the short way around for every target rotation.
 */
export function normalizeHeadingDelta(deg: number): number {
    let d = deg % 360;
    if (d <= -180) {
        d += 360;
    }
    if (d > 180) {
        d -= 360;
    }
    return d;
}

/**
 * Builds the draw-ready model for one sample. A stale sample (the last one
 * before the 1 s silence) is drawn as-is: the model is the frozen last
 * sample, and the canvas adds its own dim overlay.
 */
export function buildSlingScopeModel(
    payload: SlingPayload | null,
    view: SlingScopeView,
): SlingScopeModel {
    const heading = view.headingOverride
        ?? (typeof payload?.heading === 'number' && Number.isFinite(payload.heading)
            ? payload.heading
            : 0);
    const pxPerM = Math.max(1, Math.min(view.widthPx, view.heightPx)) / 2 / view.rangeM;
    // The grab circle must stay exactly equal to what the hook grabs, so it
    // comes from the sample, not a web-side constant (tests pass samples
    // without the field and fall back to the mirrored default).
    const hookReachM = typeof payload?.hookReachM === 'number' && Number.isFinite(payload.hookReachM)
        ? payload.hookReachM
        : HOOK_REACH_M;

    const rings: SlingScopeRing[] = [];
    for (let metres = RING_SPACING[view.rangeM]; metres <= view.rangeM; metres += RING_SPACING[view.rangeM]) {
        rings.push({ metres });
    }

    const primary = primaryTarget(payload);
    const targets = (payload?.targets ?? []).map((target) => {
        const relX = typeof target.relX === 'number' ? target.relX : 0;
        const relY = typeof target.relY === 'number' ? target.relY : 0;
        const { x, y } = worldToScreen(relX, relY, heading, pxPerM);
        const wPx = Math.max(MIN_FOOTPRINT_PX, (target.width ?? 0) * pxPerM);
        const hPx = Math.max(MIN_FOOTPRINT_PX, (target.length ?? 0) * pxPerM);
        // An omitted target heading (old payload) degrades to unrotated: it
        // cannot be placed against the view heading without a value.
        const targetHeading = typeof target.heading === 'number' && Number.isFinite(target.heading)
            ? target.heading
            : heading;
        return {
            netId: target.netId,
            name: target.name,
            x,
            y,
            wPx,
            hPx,
            rotDeg: normalizeHeadingDelta(targetHeading - heading),
            tier: slingTier(target),
            labelSide: x <= 0 ? 'left' as const : 'right' as const,
            attached: target.attached === true,
            isHookPick: primary !== null && primary.netId === target.netId,
            clearance: typeof target.clearance === 'number' && Number.isFinite(target.clearance)
                ? target.clearance
                : null,
            rangeM: Math.hypot(relX, relY),
        };
    });

    return {
        heading,
        rangeM: view.rangeM,
        pxPerM,
        hookReachPx: hookReachM * pxPerM,
        rings,
        targets,
        primaryNetId: primary?.netId ?? null,
        empty: (payload?.targets ?? []).length === 0,
    };
}
