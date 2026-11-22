/**
 * Unit coverage for the seams the other suites do not exercise:
 *
 * - `VehicleChangeDebouncer` with an injected fake clock (the class is
 *   built to take a stub instead of real timers)
 * - `GpsFormat.formatSpeed` / `formatDuration`, including the stringtable
 *   fallback branch
 * - `TerrainHeights` async sampling: chunking, `cache: false` fine samples,
 *   LRU eviction, `sampleGrid` (bounds, min/max, full failure) and
 *   `samplePath` (spacing, mandatory final point)
 * - `RoadNetwork.snapToSegment`: mid-segment split, `maxDistance`, the kind
 *   filter and the endpoint-snapping thresholds
 * - the bounded limit paths: `nextRoadJunction`'s 32-maneuver cap and
 *   `nextSurfaceTransition`'s out-of-range nulls
 *
 * The `window` stub (fake clock, stringtable, terrain-height game request)
 * lives inside `run()` and is removed in `finally`, per the unit-tier rules.
 */

import { equal, ok, deepEqual } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { VehicleChangeDebouncer } from '../../src/routing/VehicleChange.ts';
import { formatSpeed, formatDuration } from '../../src/MapGps/GpsFormat.ts';
import { TerrainHeights } from '../../src/routing/TerrainHeights.ts';
import { RoadNetwork } from '../../src/roads/RoadNetwork.ts';
import { nextRoadJunction } from '../../src/routing/JunctionTracker.ts';
import { nextSurfaceTransition } from '../../src/routing/TurnInstructions.ts';
import { buildRouteGeometry } from '../../src/MapGps/RouteSplice.ts';

export const name = 'gps-coverage';
export const description = 'debouncer clock, formatters, height sampling, segment snap, limit paths';

function approx(actual, expected, message) {
    if (typeof actual !== 'number' || !Number.isFinite(actual) || Math.abs(actual - expected) > 1e-6) {
        throw new Error(`${message} (expected ${expected}, got ${actual})`);
    }
}

export async function run() {
    // ------------------------------------------------------------------
    // One window stub for the whole run: fake clock, stringtable and a
    // deterministic terrain-height request (h(x, y) = x - y).
    // ------------------------------------------------------------------
    let now = 0;
    const timers = new Map();
    let nextTimerId = 1;
    const requests = [];
    let requestMode = 'field';

    globalThis.window = {
        setTimeout: (fn, ms = 0) => {
            const id = nextTimerId;
            nextTimerId += 1;
            timers.set(id, { at: now + ms, fn });
            return id;
        },
        clearTimeout: (id) => {
            timers.delete(id);
        },
        TacPhone: {
            localization: {
                t: (key) => `__t:${key}__`,
            },
            networking: {
                Request: async (request) => {
                    requests.push(request);
                    if (requestMode === 'fail') {
                        throw new Error('terrain request failed');
                    }
                    return request.positions.map(([x, y]) => x - y);
                },
            },
        },
    };

    function advance(ms) {
        const target = now + ms;
        for (;;) {
            let next = null;
            for (const [id, entry] of timers) {
                if (entry.at <= target && (next === null || entry.at < next.entry.at)) {
                    next = { id, entry };
                }
            }
            if (!next) {
                break;
            }
            now = next.entry.at;
            timers.delete(next.id);
            next.entry.fn();
        }
        now = target;
    }

    try {
        // ----------------------------------------------------------------
        // VehicleChangeDebouncer: latest wins, flush, cancel.
        // ----------------------------------------------------------------
        const applied = [];
        const debouncer = new VehicleChangeDebouncer((payload) => applied.push(payload), 350);

        debouncer.push({ vehicleClass: 'A' });
        advance(349);
        equal(applied.length, 0, 'nothing applies before the debounce elapses');

        debouncer.push({ vehicleClass: 'B' });
        advance(350);
        equal(applied.length, 1, 'a back-to-back burst coalesces into one apply');
        equal(applied[0].vehicleClass, 'B', 'the latest payload wins');
        advance(1000);
        equal(applied.length, 1, 'an applied burst does not apply again');

        debouncer.push({ vehicleClass: 'C' });
        debouncer.flush();
        equal(applied.length, 2, 'flush applies the pending payload now');
        equal(applied[1].vehicleClass, 'C', 'flush applies the pending payload');
        advance(1000);
        equal(applied.length, 2, 'flush cancels the timer');

        debouncer.flush();
        equal(applied.length, 2, 'an idle flush does not apply');

        debouncer.push({ vehicleClass: 'D' });
        debouncer.cancel();
        advance(1000);
        equal(applied.length, 2, 'cancel drops the pending payload');

        // ----------------------------------------------------------------
        // GpsFormat: speeds and durations.
        // ----------------------------------------------------------------
        equal(formatSpeed(null), '--', 'an unknown speed renders the dash');
        equal(formatSpeed(0), '--', 'zero speed renders the dash');
        equal(formatSpeed(-2), '--', 'a negative speed renders the dash');
        equal(formatSpeed(1.39), '5.0 km/h', 'm/s converts to km/h');

        equal(formatDuration(90), '1:30', 'under an hour is M:SS');
        equal(formatDuration(59), '0:59', 'under a minute keeps the zero minute');
        equal(formatDuration(3599), '59:59', 'just under an hour stays M:SS');
        equal(formatDuration(3600), '1h 00m', 'an hour flips to h/m');
        equal(formatDuration(6840), '1h 54m', 'hours plus zero-padded minutes');
        equal(
            formatDuration(null),
            '__t:STR_WI_ARTI_TIME_NA__',
            'no estimate falls back to the stringtable key',
        );
        equal(formatDuration(0), '__t:STR_WI_ARTI_TIME_NA__', 'zero falls back to the stringtable key');

        // ----------------------------------------------------------------
        // TerrainHeights: chunked sampling with the stubbed game request.
        // ----------------------------------------------------------------
        const heights = new TerrainHeights({
            lruMax: 8,
            peakMax: 2,
            chunkSize: 2,
            normalGridM: 10,
        });

        // Chunking: 5 positions at chunk size 2 -> 3 requests of [2, 2, 1].
        requests.length = 0;
        const sampled = await heights.sample(
            [[0, 0], [10, 0], [20, 0], [30, 0], [40, 0]],
            10,
            () => false,
        );
        equal(requests.length, 3, 'positions are requested in bounded chunks');
        equal(requests[0].positions.length, 2, 'the first chunk fills the chunk size');
        equal(requests[2].positions.length, 1, 'the last chunk carries the remainder');
        deepEqual(sampled, [0, 10, 20, 30, 40], 'results keep the input order');
        equal(heights.stats.coarseRequests, 3, 'coarse chunks count as coarse requests');
        equal(heights.stats.lru, 5, 'coarse samples land in the LRU');

        // Cached coarse samples are served without another request.
        requests.length = 0;
        const again = await heights.sample([[20, 0], [40, 0]], 10, () => false);
        equal(requests.length, 0, 'cached coarse samples are served from the LRU');
        deepEqual(again, [20, 40], 'the cached values match the field');

        // cache:false fine samples never touch the LRU.
        requests.length = 0;
        const fine = await heights.sample([[5, 5]], 1, () => false, false);
        equal(requests.length, 1, 'fine samples still request heights');
        deepEqual(fine, [0], 'the fine sample result is correct');
        equal(heights.stats.lru, 5, 'fine samples do not enter the LRU');
        equal(heights.stats.fineRequests, 1, 'fine chunks count as fine requests');

        // Cancellation stops before the first chunk is issued.
        requests.length = 0;
        const cancelled = await heights.sample([[100, 100], [110, 100]], 10, () => true);
        equal(requests.length, 0, 'a cancelled sample issues no requests');
        deepEqual(cancelled, [null, null], 'a cancelled sample returns nulls');

        // A failed chunk leaves nulls for its positions.
        requests.length = 0;
        requestMode = 'fail';
        const failed = await heights.sample([[200, 0], [210, 0]], 10, () => false);
        requestMode = 'field';
        deepEqual(failed, [null, null], 'a failed chunk leaves nulls');

        // LRU eviction keeps the cache bounded.
        await heights.sample([[300, 0], [310, 0], [320, 0], [330, 0]], 10, () => false);
        equal(heights.stats.lru, 8, 'the LRU stays at its bound');
        equal(heights.get(0, 0, 10), undefined, 'the oldest entry was evicted');

        // sampleGrid: bounded cells, min/max, peaks, and full failure.
        requests.length = 0;
        const grid = await heights.sampleGrid([0, 0, 100, 100], 10, () => false);
        ok(grid, 'a valid bbox returns a grid');
        ok(grid.cell >= 10, 'the cell respects the normal grid spacing');
        equal(grid.width, 8, 'the width follows the bounded cell');
        equal(grid.height, 8, 'the height follows the bounded cell');
        equal(grid.values.length, 64, 'one value per cell');
        ok(grid.max > 90 && grid.max < 100, 'the max tracks the rising corner of the field');
        ok(grid.min > -100 && grid.min < -90, 'the min tracks the falling corner of the field');
        equal(heights.stats.peaks, 0, 'a monotone field has no peaks');

        equal(await heights.sampleGrid([0, 0, 0, 0], 10, () => false), null, 'a degenerate bbox returns no grid');

        requestMode = 'fail';
        equal(
            await heights.sampleGrid([0, 0, 20, 20], 2, () => false),
            null,
            'a fully failed sample returns no grid',
        );
        requestMode = 'field';

        // samplePath: spacing, the mandatory final point, no duplicate end.
        const lruBeforePath = heights.stats.lru;
        const pathSamples = await heights.samplePath([0, 0, 100, 0], 30, () => false);
        equal(pathSamples.length, 5, 'spacing samples plus the mandatory final point');
        equal(pathSamples[0].along, 0, 'the path starts at zero');
        equal(pathSamples[4].along, 100, 'the final point sits at the end of the path');
        equal(pathSamples[4].height, 100, 'the heights come from the field (x - y)');
        equal(heights.stats.lru, lruBeforePath, 'path samples default to uncached sampling');

        const tight = await heights.samplePath([0, 0, 90, 0], 30, () => false);
        equal(tight.length, 4, 'the final point is not duplicated when a sample already sits on it');

        equal((await heights.samplePath([0, 0], 10, () => false)).length, 0, 'a single point has no path');

        // ----------------------------------------------------------------
        // RoadNetwork.snapToSegment.
        // ----------------------------------------------------------------
        const network = new RoadNetwork([
            { points: [[0, 0], [100, 0]], strokeWidth: 10, width: 8, kind: 'road', paint: '#f00' },
            { points: [[200, 0], [300, 0]], strokeWidth: 4, width: 2, kind: 'track', paint: '#00f' },
        ]);
        const nodesBefore = network.nodeCount;

        const split = network.snapToSegment([50, 4], 20);
        ok(split !== null, 'a nearby point snaps to the segment');
        equal(network.nodeCount, nodesBefore + 1, 'the snap splits the segment into two');
        const splitPoint = network.nodePoint(split);
        approx(splitPoint[0], 50, 'the new node sits at the projection');
        approx(splitPoint[1], 0, 'the new node sits on the segment');

        equal(network.snapToSegment([50, 50], 10), null, 'a distant point is not snapped');
        equal(network.nodeCount, nodesBefore + 1, 'a rejected snap adds no node');

        equal(network.snapToSegment([250, 0], 10, ['road']), null, 'a kind filter rejects other road classes');
        ok(network.snapToSegment([250, 0], 10) !== null, 'an unfiltered snap finds the track');

        equal(network.snapToSegment([0, 3], 10), 0, 'a point at the segment start snaps to the start node');
        equal(network.snapToSegment([100, 3], 10), 1, 'a point at the segment end snaps to the end node');

        // ----------------------------------------------------------------
        // Limit paths: the 32-maneuver bound and out-of-range transitions.
        // ----------------------------------------------------------------
        // A 40-bend zigzag within tracking distance: the scan must stop at
        // 32 maneuvers instead of running to the end of the route.
        const zigLegs = [];
        let zx = 0;
        let zy = 0;
        for (let index = 0; index < 40; index += 1) {
            const nx = index % 2 === 0 ? zx + 60 : zx;
            const ny = index % 2 === 0 ? zy : zy + 60;
            zigLegs.push({ mode: 'ground', kind: 'road', points: [zx, zy, nx, ny], distance: 60, eta: 5 });
            zx = nx;
            zy = ny;
        }
        const zig = buildRouteGeometry(zigLegs);
        let junctionQueries = 0;
        const neverJunction = (point) => {
            junctionQueries += 1;
            return null;
        };
        equal(nextRoadJunction(zig, 0, neverJunction), null, 'a long bend run ends without a junction');
        equal(junctionQueries, 32, 'the bend scan is bounded at thirty-two maneuvers');

        const transitionLegs = [
            { mode: 'ground', kind: 'offroad', points: [0, 0, 100, 0], distance: 100, eta: 10 },
            { mode: 'ground', kind: 'road', roadKind: 'road', points: [100, 0, 100, 100], distance: 100, eta: 5 },
        ];
        const transitionGeometry = buildRouteGeometry(transitionLegs);
        equal(
            nextSurfaceTransition(transitionLegs, transitionGeometry, 50, 0, 30),
            null,
            'a transition beyond maxDistance is suppressed',
        );
        equal(
            nextSurfaceTransition(transitionLegs, transitionGeometry, 110, 0, 100),
            null,
            'an already passed transition is suppressed',
        );
        equal(
            nextSurfaceTransition(transitionLegs, transitionGeometry, 0, 1),
            null,
            'the last leg has no transition',
        );

        const roadRoadLegs = [
            { mode: 'ground', kind: 'road', roadKind: 'road', points: [0, 0, 100, 0], distance: 100, eta: 5 },
            { mode: 'ground', kind: 'road', roadKind: 'road', points: [100, 0, 200, 0], distance: 100, eta: 5 },
        ];
        equal(
            nextSurfaceTransition(roadRoadLegs, buildRouteGeometry(roadRoadLegs), 0, 0),
            null,
            'road-to-road is not a surface transition',
        );
    } finally {
        delete globalThis.window;
    }
}
