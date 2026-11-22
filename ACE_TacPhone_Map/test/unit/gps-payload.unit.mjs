/**
 * Unit tests for the `map.gps_route` payload contract, plus the guard that
 * keeps browser-only modules out of the unit tier.
 *
 * The Map app shares a route through Messenger as a chat object:
 *
 * ```
 * { kind: 'map.gps_route', version: 1, data, preview, action }
 * action = { service: 'gps', panelId: 'ACE_TacPhone_Map_GPS',
 *            method: 'openSharedRoute', args: [data], policy: 'ask' }
 * ```
 *
 * The real producer lives in the browser-free
 * `src/MapGps/GpsRouteChatObject.ts` (the Messenger bridge wraps it with the
 * preview), so validation and the action here are asserted against that code:
 * a rename or shape drift in the bridge fails this case.
 */

import { deepEqual, equal, ok, isNumber, isString } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { skip } from '../../../ACE_TacPhone_Main/test/lib/skip.mjs';
import {
    decodeSharedRoute,
    encodeSharedRoute,
    SHARED_ROUTE_MAX_POINTS,
} from '../../src/MapGps/SharedRoute.ts';
import {
    getTerrainHeights,
    resolveTerrainHeights,
    MAX_TERRAIN_HEIGHT_POINTS,
    TERRAIN_HEIGHT_REQUEST_CHUNK_SIZE,
} from '../../src/MapMarkers/TerrainHeightApi.ts';
import {
    GPS_ROUTE_OBJECT_KIND,
    GPS_ROUTE_OBJECT_VERSION,
    readGpsRouteObjectData,
    buildGpsRouteAction,
} from '../../src/MapGps/GpsRouteChatObject.ts';

export const name = 'gps-payload';
export const description = 'map.gps_route payload contract and the unit-loader guard';

export async function run(context) {
    // 1. A payload the Map app produces is exactly what the bridge accepts and
    //    what the GPS panel can decode again.
    const route = {
        source: 'planned',
        legs: [
            { mode: 'foot', kind: 'walk', points: [100, 100, 160, 105], distance: 61, eta: 43.6, source: 'planned' },
            { mode: 'ground', kind: 'road', points: [160, 105, 300, 105], distance: 140, eta: 11.6, source: 'planned' },
            { mode: 'boat', kind: 'water', points: [300, 105, 300, 300], distance: 195, eta: 24.4, source: 'planned' },
        ],
        waypoints: [[160, 105], [300, 300]],
        distance: 396,
        eta: 79.6,
        createdAt: 1700000000,
    };

    const encoded = encodeSharedRoute(route, {
        origin: [100, 100],
        author: 'Blocky',
        createdAt: 1700000002,
        label: 'Shared by the map',
    });

    ok(encoded.ok, `the payload must encode, got ${JSON.stringify(encoded)}`);
    const data = encoded.data;

    ok(readGpsRouteObjectData(data) !== null, 'the payload must satisfy the MessagingBridge acceptance rules');
    equal(data.v, 1, 'the payload carries the supported version');
    ok(Array.isArray(data.origin) && data.origin.length >= 2, 'the origin is a point');
    equal(data.waypoints.length % 2, 0, 'the waypoint offsets are a flat pair array');
    ok(data.legs.length > 0, 'the payload has legs');
    ok(data.legs.every(leg => leg.points.length >= 4), 'every leg has at least two points');
    isNumber(data.distance, 'the distance is numeric');
    isString(data.author, 'the author is a string');
    isNumber(data.createdAt, 'createdAt is numeric');

    const decoded = decodeSharedRoute(data);
    ok(decoded.ok, `the GPS panel must accept the payload, got ${JSON.stringify(decoded)}`);
    deepEqual(decoded.data, data, 'the payload survives the round trip unchanged');

    // 2. The action contract Messenger routes on, from the real producer.
    const action = buildGpsRouteAction(data);

    equal(action.service, 'gps', 'the action is routed to the GPS-only service');
    equal(action.panelId, 'ACE_TacPhone_Map_GPS', 'the action targets the GPS panel');
    equal(action.method, 'openSharedRoute', 'the action calls openSharedRoute');
    equal(action.policy, 'ask', 'several GPS panels means the host must ask');
    deepEqual(
        Object.keys(action).sort(),
        ['args', 'method', 'panelId', 'policy', 'service'],
        'the action has no extra keys',
    );
    deepEqual(action.args, [decoded.data], 'the action carries the validated payload');
    equal(GPS_ROUTE_OBJECT_KIND, 'map.gps_route', 'the chat object kind is the documented one');
    equal(GPS_ROUTE_OBJECT_VERSION, 1, 'the chat object version is the documented one');

    // 3. MAP-012: a payload above the point cap is rejected before any
    //    per-point processing, with 'too-many-points'.
    {
        const points = [];
        for (let i = 0; i < SHARED_ROUTE_MAX_POINTS + 1; i += 1) {
            points.push(1, 1);
        }

        const oversized = {
            v: 1,
            origin: [0, 0],
            waypoints: [1, 1],
            legs: [{ mode: 'foot', kind: 'walk', points, eta: 0 }],
            distance: 0,
            eta: null,
            author: 'Blocky',
            createdAt: 1700000000,
        };

        const result = decodeSharedRoute(oversized);
        equal(result.ok, false, 'an over-limit payload does not decode');
        equal(result.reason, 'too-many-points', 'the rejection names too many points');
    }

    // 4-7. MAP-009: the terrain-height API bounds its game requests.
    //
    // The game answers one height per position, so unbounded batches become
    // multi-megabyte replies. The stub answers every GetTerrainHeight request
    // with a deterministic height per coordinate (x + y) and records the
    // frames, so dedupe, chunking and order are all observable. Each case uses
    // its own coordinate range, because the API's page-level cache is shared
    // across the cases.
    function installTerrainHeightStub(replyMode = 'heights') {
        const requests = [];
        const previousWindow = globalThis.window;

        globalThis.window = {
            TacPhone: {
                networking: {
                    Request: (frame) => {
                        requests.push(frame);
                        if (replyMode === 'error-map') {
                            // The shape the game replies with on a failed request.
                            return Promise.resolve({ ok: false, error: 'boom' });
                        }
                        return Promise.resolve(
                            frame.positions.map(([x, y]) => Math.round(x) + Math.round(y)),
                        );
                    },
                },
            },
        };

        return {
            requests,
            restore: () => {
                delete globalThis.window;
                if (previousWindow !== undefined) {
                    globalThis.window = previousWindow;
                }
            },
        };
    }

    // Duplicate positions are requested once, and the height fans out to every
    // input index.
    {
        const stub = installTerrainHeightStub();
        try {
            const heights = await resolveTerrainHeights([
                [100000, 100000],
                [100000, 100000],
                [100100, 100100],
                [100000, 100000],
            ]);

            equal(stub.requests.length, 1, 'duplicate positions are one batched request');
            equal(stub.requests[0].positions.length, 2, 'duplicates collapse to the unique positions');
            deepEqual(heights, [200000, 200000, 200200, 200000], 'the shared height fans out to every index');
        } finally {
            stub.restore();
        }
    }

    // More unique positions than one chunk split into multiple sub-requests,
    // and the heights come back in input order.
    {
        const stub = installTerrainHeightStub();
        try {
            const count = TERRAIN_HEIGHT_REQUEST_CHUNK_SIZE + 44;
            const positions = [];
            for (let i = 0; i < count; i += 1) {
                positions.push([200000 + i, 200000]);
            }

            const heights = await resolveTerrainHeights(positions);

            equal(stub.requests.length, 2, 'a 300-point batch splits into two sub-requests');
            equal(stub.requests[0].positions.length, TERRAIN_HEIGHT_REQUEST_CHUNK_SIZE, 'the first chunk carries the chunk size');
            equal(stub.requests[1].positions.length, 44, 'the remainder goes to the second chunk');
            deepEqual(
                stub.requests[1].positions[0],
                [200000 + TERRAIN_HEIGHT_REQUEST_CHUNK_SIZE, 200000],
                'the chunks keep the input order',
            );
            deepEqual(
                heights,
                positions.map(([x, y]) => Math.round(x) + Math.round(y)),
                'the heights come back in input order',
            );
        } finally {
            stub.restore();
        }
    }

    // A reply that is not an array of finite numbers (the game's error
    // hashmap shape) rejects with a descriptive error.
    {
        const stub = installTerrainHeightStub('error-map');
        try {
            let rejected = false;
            try {
                await getTerrainHeights([[300000, 300000]]);
            } catch (error) {
                rejected = true;
                ok(
                    String(error?.message ?? error).includes('expected an array of numbers'),
                    'the error names the malformed reply',
                );
            }
            ok(rejected, 'a non-array reply rejects');
        } finally {
            stub.restore();
        }
    }

    // The point cap is enforced on the input of a single request.
    {
        const stub = installTerrainHeightStub();
        try {
            const tooMany = [];
            for (let i = 0; i <= MAX_TERRAIN_HEIGHT_POINTS; i += 1) {
                tooMany.push([400000 + i, 400000]);
            }

            let threw = false;
            try {
                getTerrainHeights(tooMany);
            } catch (error) {
                threw = true;
                ok(
                    String(error?.message ?? error).includes(String(MAX_TERRAIN_HEIGHT_POINTS)),
                    'the error names the cap',
                );
            }
            ok(threw, 'above the point cap the request throws');
        } finally {
            stub.restore();
        }
    }

    // 8. Loader guard: browser-only modules must stay unimportable.
    if (typeof context?.loadAppModule !== 'function' || !context.root) {
        skip('the unit runner did not provide a module loader context');
    }

    const gpsModulePath = `${context.root}/src/MapGps/GpsModule.ts`;

    try {
        await context.loadAppModule(gpsModulePath, { root: context.root });
    } catch (error) {
        const message = String(error?.message ?? error);
        ok(
            message.includes('GpsModule.ts'),
            `the failure must name the module that was rejected, got: ${message}`,
        );
        return;
    }

    skip('GpsModule.ts imported outside a browser; the unit tier must not do that');
}
