/**
 * Pure geometry helpers for shape markers (RECTANGLE / ELLIPSE).
 *
 * Browser-free on purpose: the unit tier bundles this module without a page,
 * so nothing here may touch window, document or OpenLayers. MarkerLayers
 * wraps the returned coordinates in an `ol/geom/Polygon`.
 *
 * The size is the half-extents in world units around the marker position
 * (the same semantics as Arma's `markerSize` for shape markers): a size of
 * `[250, 150]` is a 500 × 300 m area. `dir` follows Arma's `setMarkerDir`:
 * degrees clockwise from north, in y-north map coordinates.
 */

/** Fallback half-extents for a missing or invalid shape size. */
const DEFAULT_SHAPE_SIZE: [number, number] = [100, 100];

/** True for the shape markers the game renders as areas (not icons/lines). */
export function isShapeMarker(shape: unknown): boolean {
    return shape === 'RECTANGLE' || shape === 'ELLIPSE';
}

/** Segments used to approximate an ellipse; smooth at phone resolutions. */
const ELLIPSE_SEGMENTS = 96;

function isValidHalfExtent(value: number): boolean {
    return Number.isFinite(value) && value > 0;
}

/**
 * Parses the size of a shape marker into half-extents `[width, height]`.
 *
 * Accepts what the protocol sends (a `[w, h]` array from `markerSize`), a
 * positive number (uniform) and `"w,h"` / `"w"` strings for robustness.
 * Anything invalid falls back to {@link DEFAULT_SHAPE_SIZE}: the icon scale
 * default of 1 would render a 2 × 2 m invisible marker instead.
 */
export function parseShapeSize(size: unknown): [number, number] {
    if (Array.isArray(size) && size.length === 2) {
        const width = Number(size[0]);
        const height = Number(size[1]);
        return isValidHalfExtent(width) && isValidHalfExtent(height)
            ? [width, height]
            : DEFAULT_SHAPE_SIZE;
    }

    if (typeof size === 'number') {
        return isValidHalfExtent(size) ? [size, size] : DEFAULT_SHAPE_SIZE;
    }

    if (typeof size !== 'string') {
        return DEFAULT_SHAPE_SIZE;
    }

    const parts = size.split(',');
    if (parts.length === 1) {
        const uniform = Number(parts[0]);
        return parts[0].trim() !== '' && isValidHalfExtent(uniform)
            ? [uniform, uniform]
            : DEFAULT_SHAPE_SIZE;
    }

    if (parts.length === 2) {
        const width = Number(parts[0]);
        const height = Number(parts[1]);
        if (parts[0].trim() !== '' && parts[1].trim() !== ''
            && isValidHalfExtent(width) && isValidHalfExtent(height)) {
            return [width, height];
        }
    }

    return DEFAULT_SHAPE_SIZE;
}

/**
 * The polygon vertices of a shape marker, centred on `center`.
 *
 * RECTANGLE: the four corners of the half-extents `size`, rotated by `dir`.
 * ELLIPSE (and any other shape): the ellipse of radii `size` approximated by
 * 96 segments. `dir = 90` turns a `2w × 2h` (w > h) rectangle's long axis
 * from east-west to north-south (Arma `setMarkerDir` semantics, clockwise
 * from north, y-north coordinates).
 */
export function shapeGeometry(
    shape: string,
    center: [number, number, number?],
    size: [number, number],
    dir: number,
): [number, number][] {
    const [width, height] = parseShapeSize(size);
    const [x, y] = center;

    // Clockwise rotation by dir in y-north coordinates (Arma convention).
    const theta = (Number.isFinite(dir) ? dir : 0) * (Math.PI / 180);
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);

    const place = (localX: number, localY: number): [number, number] => [
        x + localX * cos + localY * sin,
        y - localX * sin + localY * cos,
    ];

    if (shape === 'RECTANGLE') {
        return [
            place(-width, -height),
            place(width, -height),
            place(width, height),
            place(-width, height),
        ];
    }

    const points: [number, number][] = [];
    for (let i = 0; i < ELLIPSE_SEGMENTS; i += 1) {
        const angle = (i / ELLIPSE_SEGMENTS) * 2 * Math.PI;
        points.push(place(width * Math.cos(angle), height * Math.sin(angle)));
    }

    return points;
}
