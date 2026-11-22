/**
 * Deterministic screen-space decluttering for persisted polyline measurement
 * labels.
 *
 * Every label of every visible polyline is tested, in a fixed order (entry
 * id, then label order), against the boxes of the labels already placed. A
 * colliding label is nudged through a fixed vertical ladder before it is
 * dropped. The result is stable for a given view, so labels neither flicker
 * while the map is at rest nor depend on feature insertion order.
 *
 * Pure geometry: no map, no DOM. Label widths come from the caller, and the
 * anchor-to-screen conversion assumes the north-up view the Map app enforces
 * (rotation is disabled), i.e. screen position is derived from the view
 * center and resolution only.
 */

/** A nudge added to the label's own pixel offset, or `null` to drop it. */
export type MeasurementLabelPlacement = { dx: number; dy: number } | null;

/** Placements per entry id, then per label index. */
export type MeasurementLayoutResult = Map<string, Map<number, MeasurementLabelPlacement>>;

export interface MeasurementLayoutView {
    /** View center in map units. */
    center: readonly [number, number];
    /** Meters per pixel. */
    resolution: number;
    /** Viewport size in pixels. */
    width: number;
    height: number;
}

/**
 * A label to lay out; the measurement descriptors from
 * `PolylineMeasurements.ts` satisfy this structurally.
 */
export interface MeasurementLabelLike {
    index: number;
    anchor: readonly [number, number];
    offsetX: number;
    offsetY: number;
    text: string;
    textAlign: 'center' | 'left';
}

export interface MeasurementLayoutEntry {
    /** Stable id of the owning polyline (the marker name). */
    id: string;
    labels: readonly MeasurementLabelLike[];
}

/** Height of a 12 px label box, halo included. */
const LABEL_BOX_HEIGHT_PX = 18;
/** Extra width around the measured glyph run, for the halo. */
const LABEL_BOX_WIDTH_PADDING_PX = 4;
/**
 * Vertical nudge candidates, in order, relative to the label's own offset.
 * The first entry is the natural position; after the last one the label is
 * dropped instead of stacking on the labels already placed.
 */
const LABEL_NUDGE_STEPS_PX: readonly number[] = [0, 20, -20, 40, -40];

interface LabelBox {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

function boxesIntersect(a: LabelBox, b: LabelBox): boolean {
    return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function labelBox(
    label: MeasurementLabelLike,
    screenX: number,
    screenY: number,
    width: number,
): LabelBox {
    const left = label.textAlign === 'left' ? screenX : screenX - width / 2;
    const top = screenY - LABEL_BOX_HEIGHT_PX / 2;
    return { left, top, right: left + width, bottom: top + LABEL_BOX_HEIGHT_PX };
}

/**
 * Greedy placement of measurement labels in screen space.
 *
 * Entries may arrive in any order; they are sorted by id so the winner of a
 * collision does not depend on feature insertion order. Returns, per entry
 * id, a placement per label index: `{ dx, dy }` added to the label's own
 * offset, or `null` when every nudge candidate collided and the label is
 * dropped.
 */
export function layoutMeasurementLabels(
    entries: readonly MeasurementLayoutEntry[],
    view: MeasurementLayoutView,
    measureWidth: (text: string) => number,
): MeasurementLayoutResult {
    const result: MeasurementLayoutResult = new Map();
    if (
        !Number.isFinite(view.resolution)
        || view.resolution <= 0
        || view.width <= 0
        || view.height <= 0
    ) {
        return result;
    }

    const placed: LabelBox[] = [];
    const sorted = [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    for (const entry of sorted) {
        const placements = new Map<number, MeasurementLabelPlacement>();

        for (const label of entry.labels) {
            const screenX =
                (label.anchor[0] - view.center[0]) / view.resolution + view.width / 2;
            const screenY =
                (view.center[1] - label.anchor[1]) / view.resolution + view.height / 2;
            const width = measureWidth(label.text) + LABEL_BOX_WIDTH_PADDING_PX;

            let placement: MeasurementLabelPlacement = null;
            let box: LabelBox | null = null;

            for (const step of LABEL_NUDGE_STEPS_PX) {
                const candidate = labelBox(label, screenX, screenY + step, width);
                if (placed.every((other) => !boxesIntersect(candidate, other))) {
                    placement = step === 0 ? { dx: 0, dy: 0 } : { dx: 0, dy: step };
                    box = candidate;
                    break;
                }
            }

            if (box) {
                placed.push(box);
            }

            placements.set(label.index, placement);
        }

        result.set(entry.id, placements);
    }

    return result;
}
