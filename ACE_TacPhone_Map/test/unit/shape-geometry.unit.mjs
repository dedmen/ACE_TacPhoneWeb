/**
 * Unit tests for the shape marker geometry module
 * (`src/MapMarkers/ShapeGeometry.ts`).
 *
 * The module is browser-free on purpose so this tier can bundle it without a
 * page. The rotation convention is pinned here: Arma's `setMarkerDir` is
 * degrees clockwise from north in y-north coordinates, so `dir = 90` turns a
 * `2w x 2h` (w > h) rectangle's long axis from east-west to north-south.
 */

import { assert, deepEqual, equal, isNumber } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    isShapeMarker,
    parseShapeSize,
    shapeGeometry,
} from '../../src/MapMarkers/ShapeGeometry.ts';

export const name = 'shape-geometry';
export const description = 'Shape marker size parsing and rectangle/ellipse geometry with the Arma dir convention';

const CENTER = [1000, 2000];
const SIZE = [250, 150]; // a 500 m x 300 m area, w > h
const TOLERANCE = 1e-6;

/** Bounding box of a vertex ring. */
function extent(points) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const [x, y] of points) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
    }

    return [minX, minY, maxX, maxY];
}

function nearPoint(actual, expected, message) {
    isNumber(actual[0], `${message}: x coordinate`);
    isNumber(actual[1], `${message}: y coordinate`);
    assert(
        Math.abs(actual[0] - expected[0]) <= TOLERANCE && Math.abs(actual[1] - expected[1]) <= TOLERANCE,
        `${message}\n  expected: [${expected[0]}, ${expected[1]}]\n  actual:   [${actual[0]}, ${actual[1]}]`,
    );
}

function nearPoints(actual, expected, message) {
    equal(actual.length, expected.length, `${message}: vertex count`);
    for (let i = 0; i < expected.length; i += 1) {
        nearPoint(actual[i], expected[i], `${message}[${i}]`);
    }
}

function nearExtent(actual, expected, message) {
    for (let i = 0; i < 4; i += 1) {
        assert(
            Math.abs(actual[i] - expected[i]) <= TOLERANCE,
            `${message}: edge ${i}\n  expected: ${expected[i]}\n  actual:   ${actual[i]}`,
        );
    }
}

export async function run() {
    // ---- parseShapeSize --------------------------------------------------
    deepEqual(parseShapeSize([250, 150]), [250, 150], '[w, h] passes through');
    deepEqual(parseShapeSize(42), [42, 42], 'a number is a uniform size');
    deepEqual(parseShapeSize('250,150'), [250, 150], '"w,h" strings parse');
    deepEqual(parseShapeSize(' 250 , 150 '), [250, 150], 'whitespace around "w,h" is allowed');
    deepEqual(parseShapeSize('75'), [75, 75], '"w" strings are uniform');

    // Invalid input falls back to [100, 100], not the icon scale default
    // [1, 1] (a 2 x 2 m invisible marker).
    deepEqual(parseShapeSize(undefined), [100, 100], 'missing size falls back to [100, 100]');
    deepEqual(parseShapeSize(null), [100, 100], 'null size falls back');
    deepEqual(parseShapeSize(''), [100, 100], 'empty string falls back');
    deepEqual(parseShapeSize('abc'), [100, 100], 'non-numeric string falls back');
    deepEqual(parseShapeSize('250,'), [100, 100], 'trailing comma falls back');
    deepEqual(parseShapeSize('250,150,250'), [100, 100], 'wrong-arity string falls back');
    deepEqual(parseShapeSize(0), [100, 100], 'zero is invalid');
    deepEqual(parseShapeSize(-5), [100, 100], 'negative is invalid');
    deepEqual(parseShapeSize(NaN), [100, 100], 'NaN is invalid');
    deepEqual(parseShapeSize(Infinity), [100, 100], 'Infinity is invalid');
    deepEqual(parseShapeSize([250]), [100, 100], 'wrong-arity array falls back');
    deepEqual(parseShapeSize([250, 150, 300]), [100, 100], 'three-element array falls back');
    deepEqual(parseShapeSize([0, 150]), [100, 100], 'a zero component is invalid');
    deepEqual(parseShapeSize([Infinity, 150]), [100, 100], 'a non-finite component is invalid');
    deepEqual(parseShapeSize(['a', 'b']), [100, 100], 'non-numeric components fall back');

    // ---- isShapeMarker -----------------------------------------------------
    assert(isShapeMarker('RECTANGLE'), 'RECTANGLE is a shape marker');
    assert(isShapeMarker('ELLIPSE'), 'ELLIPSE is a shape marker');
    assert(!isShapeMarker('ICON'), 'ICON is not a shape marker');
    assert(!isShapeMarker(''), 'an empty shape is not a shape marker');
    assert(!isShapeMarker(undefined), 'a missing shape is not a shape marker');
    assert(!isShapeMarker('rectangle'), 'the game value is uppercase');

    // ---- rectangle corners pin the rotation convention ---------------------
    const rect0 = shapeGeometry('RECTANGLE', CENTER, SIZE, 0);
    equal(rect0.length, 4, 'a rectangle has four corners');
    nearPoints(
        rect0,
        [[750, 1850], [1250, 1850], [1250, 2150], [750, 2150]],
        'dir 0 corners',
    );
    nearExtent(extent(rect0), [750, 1850, 1250, 2150], 'dir 0 extent is 2w x 2h centred on the input');

    const rect90 = shapeGeometry('RECTANGLE', CENTER, SIZE, 90);
    nearExtent(extent(rect90), [850, 1750, 1150, 2250], 'dir 90 swaps the extents');
    assert(
        rect90.length === 4 && extent(rect90)[3] - extent(rect90)[1] > extent(rect90)[2] - extent(rect90)[0],
        'dir 90: the w > h rectangle\'s long axis is north-south',
    );

    nearExtent(extent(shapeGeometry('RECTANGLE', CENTER, SIZE, 180)), [750, 1850, 1250, 2150], 'dir 180 keeps the dir 0 extent');
    nearExtent(extent(shapeGeometry('RECTANGLE', CENTER, SIZE, 270)), [850, 1750, 1150, 2250], 'dir 270 keeps the dir 90 extent');

    // A non-cardinal angle exercises the rotation math, not just the swap.
    // At 45 degrees both extents are 2 * (w + h) * cos(45 degrees).
    const half = (SIZE[0] + SIZE[1]) * Math.SQRT1_2;
    nearExtent(
        extent(shapeGeometry('RECTANGLE', CENTER, SIZE, 45)),
        [CENTER[0] - half, CENTER[1] - half, CENTER[0] + half, CENTER[1] + half],
        'dir 45 extent',
    );

    // The ring stays closed: the polygon builder repeats the first vertex,
    // so the generator must not.
    assert(
        rect0[0][0] !== rect0[3][0] || rect0[0][1] !== rect0[3][1],
        'the ring is not closed (the geometry repeats the first vertex)',
    );

    // ---- ellipse -----------------------------------------------------------
    const ellipse = shapeGeometry('ELLIPSE', [0, 0], [300, 120], 0);
    equal(ellipse.length, 96, 'an ellipse is approximated by 96 segments');
    for (const [x, y] of ellipse) {
        // Each vertex lies on x^2/300^2 + y^2/120^2 = 1 up to the chord
        // sagitta of the 96-segment approximation.
        const value = (x / 300) ** 2 + (y / 120) ** 2;
        assert(
            Math.abs(value - 1) < 0.01,
            `(${x}, ${y}) is not on the ellipse: ${value}`,
        );
    }
    nearExtent(extent(ellipse), [-300, -120, 300, 120], 'the ellipse extent matches the half-extents');

    nearExtent(
        extent(shapeGeometry('ELLIPSE', [0, 0], [300, 120], 90)),
        [-120, -300, 120, 300],
        'dir 90 swaps the ellipse extents',
    );

    const circle = shapeGeometry('ELLIPSE', [0, 0], [100, 100], 0);
    for (const [x, y] of circle) {
        const radius = Math.hypot(x, y);
        assert(
            Math.abs(radius - 100) < 0.1,
            `the w == h ellipse is not a circle: radius ${radius}`,
        );
    }

    // An unknown shape falls back to the ellipse, never throws.
    equal(shapeGeometry('ICON', [0, 0], [100, 100], 0).length, 96, 'an unknown shape falls back to the ellipse');
}
