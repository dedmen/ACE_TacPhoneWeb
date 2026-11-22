/**
 * Unit tests for the road graph itself: the A* level-speed heuristic
 * (MAP-008), the DDA crossing split (MAP-011) and node/junction queries.
 *
 * All modules here are browser-free and timer-free. The network is built from
 * pre-built polylines, so no SVG/DOMParser is involved.
 */

import { equal, ok, fail } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { RoadNetwork } from '../../src/roads/RoadNetwork.ts';

export const name = 'road-network';
export const description = 'road graph: A* level-speed heuristic, DDA crossing splits, node queries';

function polyline(points, kind = 'main', width = 10) {
    return { points, strokeWidth: 12, width, kind, paint: kind };
}

/** Node id of the vertex exactly at `point`, or fails. */
function nodeAt(network, point) {
    const points = network.nodePoints();
    const index = points.findIndex(([x, y]) => x === point[0] && y === point[1]);
    if (index < 0) {
        fail(`no graph node at [${point[0]}, ${point[1]}] in ${JSON.stringify(points)}`);
    }
    return index;
}

function pathVisits(path, point) {
    return path.points.some(([x, y]) => x === point[0] && y === point[1]);
}

export async function run() {
    // ---- MAP-008: A* heuristic must use the level speed -------------------
    // Straight run along y=0 through the "steep" corridor (slow); a flat
    // detour via (200, 200) is longer but genuinely faster.
    const steepNetwork = new RoadNetwork([
        polyline([[0, 0], [200, 0], [400, 0]]),
        polyline([[0, 0], [200, 200], [400, 0]]),
    ]);
    const start = nodeAt(steepNetwork, [0, 0]);
    const goal = nodeAt(steepNetwork, [400, 0]);
    const flat = 20; // m/s
    const steep = 5; // m/s

    // Simulates the speed model the heuristic used to sample at the map
    // origin: the origin sits on a climb, so the sampled speed (1 m/s) is far
    // below the real level maximum (20 m/s).
    const speed = (kind, a, b) => {
        if (a[0] === 0 && a[1] === 0 && b[0] === 0 && b[1] === 0) {
            return 1;
        }
        const midY = (a[1] + b[1]) / 2;
        return midY < 100 ? steep : flat;
    };

    // Legacy default: heuristic max speed sampled at the origin (1 m/s) is an
    // overestimate of the remaining cost, so the greedy search takes the
    // short steep run. Documents why the explicit input exists.
    const legacy = steepNetwork.findPathNodes(start, goal, speed);
    ok(legacy !== null, 'the legacy heuristic still finds a path');
    ok(
        pathVisits(legacy, [200, 0]),
        'overestimated heuristic takes the steep straight line (the old bug)',
    );

    // With the true level speed the heuristic is admissible and the flat
    // detour wins: 566 m at 20 m/s (~28 s) beats 400 m at 5 m/s (80 s).
    const optimal = steepNetwork.findPathNodes(start, goal, speed, undefined, flat);
    ok(optimal !== null, 'the level-speed search finds a path');
    ok(
        pathVisits(optimal, [200, 200]),
        'admissible level-speed heuristic takes the flat detour',
    );
    equal(
        optimal.points.length,
        3,
        'the detour is a straight S-B-G span',
    );
    ok(
        Math.abs(optimal.length - 2 * Math.hypot(200, 200)) < 1e-6,
        'the detour length is the two flat spans (~566 m)',
    );

    // findPath forwards the same input while owning the snap.
    const viaFindPath = steepNetwork.findPath([0, 0], [400, 0], speed, undefined, 500, flat);
    ok(viaFindPath !== null, 'findPath accepts the level speed');
    ok(
        pathVisits(viaFindPath, [200, 200]),
        'findPath returns the optimal detour with the level speed',
    );

    // ---- MAP-011: DDA supercover splits every real crossing ---------------
    const cross = new RoadNetwork([
        polyline([[0, 0], [400, 0]]),
        polyline([[200, -100], [200, 100]]),
    ]);
    ok(
        cross.nodePoints().some(([x, y]) => x === 200 && y === 0),
        'a crossing node is created at the intersection',
    );
    equal(cross.isJunction([200, 0], 5), true, 'the crossing node is a junction');
    equal(cross.segmentCount, 4, 'both roads are split at the crossing');

    // Long diagonal: its bounding box spans ~50x50 cells, but the crossing
    // 25 km out is still found through the traversed cells only.
    const longDiagonal = new RoadNetwork([
        polyline([[0, 0], [5000, 5000]]),
        polyline([[2500, 0], [2500, 5000]]),
    ]);
    ok(
        longDiagonal.nodePoints().some(([x, y]) => x === 2500 && y === 2500),
        'a long diagonal is split where a vertical road crosses it',
    );
    equal(
        longDiagonal.isJunction([2500, 2500], 5),
        true,
        'the far crossing is a junction',
    );

    // Neighbouring roads that do not cross stay unsplit.
    const parallel = new RoadNetwork([
        polyline([[0, 0], [400, 0]]),
        polyline([[0, 200], [400, 200]]),
    ]);
    equal(parallel.segmentCount, 2, 'parallel roads without a crossing stay whole');
}
