/**
 * Unit tests for the TacControl marker file schema
 * (`src/MapMarkers/MarkerTacControlSchema.ts`).
 *
 * The module is the import/export bridge: it must parse TacControl's exact
 * file format (one JSON object keyed by marker id), map it onto the
 * `MarkerCreationData` the existing CreateMarker protocol path takes, and
 * serialize the web's markers back into the same format. The size field is a
 * `"width,height"` *string* in the file format, and import drops the file's
 * z coordinate, maps the `-1` channel to 0, drops TacControl's `Empty` type
 * placeholder, and passes `RECTANGLE`/`ELLIPSE` through as the non-icon
 * shapes — all of that is pinned here.
 */

import { deepEqual, equal, ok } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    parseTacControlMarkers,
    parseTacControlSize,
    serializeTacControlMarkers,
    toMarkerCreationData,
} from '../../src/MapMarkers/MarkerTacControlSchema.ts';

export const name = 'marker-import-export';
export const description = 'TacControl marker file schema: parse, field mapping, serialize, round trip';

const FILE_JSON = JSON.stringify({
    AircraftMaintenance: {
        id: 'AircraftMaintenance',
        type: 'b_maint',
        color: 'ColorWEST',
        dir: 0,
        pos: [8194.95, 2005.22, 0],
        text: 'Fixed Wing Repair',
        shape: 'ICON',
        alpha: 1,
        brush: 'Solid',
        size: '1,1',
        channel: -1,
        polyline: [],
    },
    Line: {
        id: 'Line',
        type: '',
        color: 'Red',
        dir: 0,
        pos: [10, 20, 0],
        text: '',
        shape: 'POLYLINE',
        alpha: 0.5,
        brush: 'Solid',
        size: '1,1',
        channel: 3,
        polyline: [[10, 20], [30, 40], [50, 60]],
    },
    Big: {
        id: 'Big',
        type: 'mil_hq',
        color: 'Default',
        dir: 90,
        pos: [100, 200, 300],
        text: 'HQ',
        shape: 'ELLIPSE',
        alpha: 2,
        brush: 'Solid',
        size: '50,50',
        channel: 6,
        polyline: [],
    },
    BadPos: {
        id: 'BadPos',
        type: 'mil_dot',
        color: 'Default',
        dir: 0,
        pos: ['x', 1],
        text: '',
        shape: 'ICON',
        alpha: 1,
        brush: 'Solid',
        size: '1,1',
        channel: 0,
        polyline: [],
    },
    NotAnObject: 42,
    EmptyType: {
        id: 'EmptyType',
        type: 'Empty',
        color: 'Default',
        dir: 0,
        pos: [5, 6, 0],
        text: '',
        shape: 'ICON',
        alpha: 1,
        brush: 'Solid',
        size: '1,1',
        channel: -1,
        polyline: [],
    },
});

export async function run() {
    // 1. A TacControl-shaped file parses: valid entries keep their fields,
    //    the z coordinate is dropped, alpha is clamped to 0..1.
    {
        const result = parseTacControlMarkers(FILE_JSON);
        ok(result.ok, 'the file parses');
        equal(result.error, null, 'no file-level error');
        deepEqual(
            result.markers.map((marker) => marker.id),
            ['AircraftMaintenance', 'Line', 'Big', 'EmptyType'],
            'valid entries in file order',
        );

        const first = result.markers[0];
        deepEqual(first.pos, [8194.95, 2005.22], 'z is dropped from the position');
        equal(first.channel, -1, 'the raw -1 channel is kept for the mapper');
        equal(first.text, 'Fixed Wing Repair', 'the text is the icon label');

        const big = result.markers[2];
        equal(big.alpha, 1, 'alpha above 1 is clamped');
        deepEqual(big.pos, [100, 200], 'a real z coordinate is dropped too');
    }

    // 2. Broken entries are reported per marker, not as a file failure.
    {
        const result = parseTacControlMarkers(FILE_JSON);
        deepEqual(result.skipped, [
            { id: 'BadPos', reason: 'invalid-position' },
            { id: 'NotAnObject', reason: 'invalid-entry' },
        ], 'invalid entries are skipped with their reason');
    }

    // 3. File-level failures: not JSON, or JSON that is not an object.
    {
        const notJson = parseTacControlMarkers('definitely not json');
        equal(notJson.ok, false, 'invalid JSON fails');
        equal(notJson.error, 'invalid-json', 'with the invalid-json reason');
        equal(notJson.markers.length, 0, 'and yields no markers');

        const notObject = parseTacControlMarkers('[1, 2, 3]');
        equal(notObject.ok, false, 'a JSON array is not a marker object');
        equal(notObject.error, 'not-an-object', 'with the not-an-object reason');

        const empty = parseTacControlMarkers('{}');
        ok(empty.ok, 'an empty object is a valid (marker-less) file');
        equal(empty.markers.length, 0, 'with no markers');
    }

    // 4. Icon marker mapping: text becomes the label, -1 maps to channel 0,
    //    the size string is parsed and no shape/polyline keys are added.
    {
        const [first] = parseTacControlMarkers(FILE_JSON).markers;
        deepEqual(toMarkerCreationData(first), {
            name: 'AircraftMaintenance',
            label: 'Fixed Wing Repair',
            color: 'ColorWEST',
            position: [8194.95, 2005.22],
            dir: 0,
            alpha: 1,
            size: [1, 1],
            channel: 0,
            type: 'b_maint',
            brush: 'Solid',
        }, 'the icon marker maps onto MarkerCreationData');
    }

    // 5. Polyline mapping: flat point list, first vertex as position, the
    //    empty type is omitted so the game applies its own default.
    {
        const [, line] = parseTacControlMarkers(FILE_JSON).markers;
        deepEqual(toMarkerCreationData(line), {
            name: 'Line',
            label: '',
            color: 'Red',
            position: [10, 20],
            dir: 0,
            alpha: 0.5,
            size: [1, 1],
            channel: 3,
            brush: 'Solid',
            shape: 'POLYLINE',
            polyline: [10, 20, 30, 40, 50, 60],
        }, 'the polyline marker maps with a flat point list');
    }

    // 6. ELLIPSE is a valid setMarkerShape: it passes through as shape.
    {
        const [, , big] = parseTacControlMarkers(FILE_JSON).markers;
        const data = toMarkerCreationData(big);
        equal(data.shape, 'ELLIPSE', 'the ellipse shape is sent to the game');
        equal(data.channel, 6, 'a real channel passes through');
        deepEqual(data.size, [50, 50], 'the 50,50 size string parses');
    }

    // 7. Serialization: key order, z padding, the size string, empty polylines.
    {
        const json = serializeTacControlMarkers([
            {
                id: 'Alpha',
                type: 'mil_dot',
                color: 'Default',
                dir: 45,
                position: [12, 34],
                text: 'A',
                shape: 'ICON',
                alpha: 1,
                brush: 'Solid',
                size: [2, 3],
                channel: 0,
                polyline: [],
            },
            {
                id: 'Beta',
                type: '',
                color: 'Red',
                dir: 0,
                position: [1, 2],
                text: '',
                shape: 'POLYLINE',
                alpha: 0.5,
                brush: 'Solid',
                size: 1,
                channel: 3,
                polyline: [[1, 2], [3, 4]],
            },
        ]);

        const doc = JSON.parse(json);
        deepEqual(Object.keys(doc), ['Alpha', 'Beta'], 'keyed by marker id in input order');
        deepEqual(doc.Alpha.pos, [12, 34, 0], 'the position is padded with z = 0');
        equal(doc.Alpha.size, '2,3', 'the size is a "width,height" string');
        deepEqual(doc.Alpha.polyline, [], 'point markers carry an empty polyline');
        equal(doc.Beta.size, '1', 'a uniform size serializes as a single number');
        deepEqual(doc.Beta.polyline, [[1, 2], [3, 4]], 'polyline vertices stay pairs');
    }

    // 8. Round trip: serialize -> parse -> map keeps the importable fields.
    {
        const input = [
            {
                id: 'Alpha',
                type: 'mil_dot',
                color: 'ColorWEST',
                dir: 45,
                position: [12, 34],
                text: 'A',
                shape: 'ICON',
                alpha: 0.75,
                brush: 'Solid',
                size: [2, 3],
                channel: 5,
                polyline: [],
            },
        ];

        const { markers } = parseTacControlMarkers(serializeTacControlMarkers(input));
        deepEqual(markers, [{
            id: 'Alpha',
            type: 'mil_dot',
            color: 'ColorWEST',
            dir: 45,
            pos: [12, 34],
            text: 'A',
            shape: 'ICON',
            alpha: 0.75,
            brush: 'Solid',
            size: '2,3',
            channel: 5,
            polyline: [],
        }], 'the file shape survives a round trip');

        deepEqual(toMarkerCreationData(markers[0]), {
            name: 'Alpha',
            label: 'A',
            color: 'ColorWEST',
            position: [12, 34],
            dir: 45,
            alpha: 0.75,
            size: [2, 3],
            channel: 5,
            type: 'mil_dot',
            brush: 'Solid',
        }, 'the mapped data survives a round trip');
    }

    // 9. The size parser: pairs, uniform numbers, and invalid input.
    {
        deepEqual(parseTacControlSize('1,1'), [1, 1], 'a pair parses');
        deepEqual(parseTacControlSize('2'), [2, 2], 'a lone number is uniform');
        deepEqual(parseTacControlSize('50,50'), [50, 50], 'large pairs parse');
        deepEqual(parseTacControlSize(3), [3, 3], 'a number input is uniform');
        deepEqual(parseTacControlSize('0,5'), [1, 1], 'non-positive parts fall back');
        deepEqual(parseTacControlSize('abc'), [1, 1], 'garbage falls back');
        deepEqual(parseTacControlSize(undefined), [1, 1], 'missing falls back');
    }

    // 10. TacControl's "Empty" type (its placeholder for custom/shape
    //     markers) is not a CfgMarkers class: the mapping omits it so the
    //     game applies its default icon instead of attempting a type that
    //     would not apply.
    {
        const empty = parseTacControlMarkers(FILE_JSON).markers
            .find((marker) => marker.id === 'EmptyType');
        const data = toMarkerCreationData(empty);
        equal('type' in data, false, '"Empty" is omitted from the creation data');
        equal(data.name, 'EmptyType', 'the marker itself still imports');
        equal(data.color, 'Default', 'the other fields are unaffected');
    }
}
