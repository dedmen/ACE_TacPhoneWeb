/**
 * Road-junction lookahead and "junction taken" tracking.
 *
 * The GPS publishes a `junctionTaken` event when the player passes a real road
 * junction. Identity is the stable road-graph node position, so sampling drift
 * and repeated fixes cannot count the same junction twice. Pure so the live
 * navigation loop and the unit tier share one implementation.
 */

import type { RouteGeometry } from '../MapGps/RouteSplice';
import {
    legIndexAtDistance,
    nextManeuver,
    pointAtDistance,
} from './TurnInstructions';

/** A real road junction ahead on the route. */
export interface RoadJunctionAhead {
    /** Turn required at the junction. */
    turn: 'left' | 'right';
    /** Stable road-graph node position. */
    position: [number, number];
    /** Along-route distance of the junction, metres. */
    along: number;
    /** Distance from the queried position to the junction, metres. */
    distance: number;
    /** Leg that ends at the junction (the leg just left after passing). */
    legIndex: number;
}

/** How far the junction tracker looks ahead, metres. */
export const JUNCTION_TRACK_M = 3000;
/** Distance before the junction that counts as "taken", metres. */
const JUNCTION_TAKEN_TOLERANCE_M = 5;

/**
 * Whole-metre key: stable against the floating-point drift of repeated
 * projections of the same graph node. Two genuinely distinct nodes less than
 * one metre apart do share a key, so passing both in quick succession would
 * count as one junction — accepted, since no spoken cue is worth a
 * coordinate-exact identity.
 */
function junctionKey(junction: RoadJunctionAhead): string {
    return `${Math.round(junction.position[0])},${Math.round(junction.position[1])}`;
}

/**
 * First real road junction within `maxDistance` of `along`.
 *
 * Ordinary bends are skipped: every bearing change is tested against the road
 * graph, and only a node with three or more branch directions counts.
 * `findJunction` is normally `RoutePlanner.roadJunction()`.
 */
export function nextRoadJunction(
    geometry: RouteGeometry,
    along: number,
    findJunction: (point: [number, number]) => [number, number] | null,
    maxDistance = JUNCTION_TRACK_M,
): RoadJunctionAhead | null {
    if (geometry.points.length < 6) {
        return null;
    }

    const total = geometry.total;
    let cursor = Math.max(0, along);
    const limit = Math.min(total, cursor + Math.max(0, maxDistance));
    // A route can bend many times without a junction; stop after a bounded
    // number of bearing changes instead of scanning the whole route.
    for (let attempt = 0; attempt < 32 && cursor < limit - 10; attempt += 1) {
        const maneuver = nextManeuver(geometry.points, cursor, limit - cursor);
        if (maneuver.distance === null
            || (maneuver.turn !== 'left' && maneuver.turn !== 'right')) {
            return null;
        }

        const at = Math.min(total, cursor + maneuver.distance);
        const point = pointAtDistance(geometry.points, at);
        const junction = point ? findJunction(point) : null;
        if (junction) {
            return {
                turn: maneuver.turn,
                position: junction,
                along: at,
                distance: at - along,
                // `nextManeuver` samples in 10 m steps and can report the
                // turn a few metres late; look slightly behind it so the leg
                // reported is the one the player actually leaves.
                legIndex: legIndexAtDistance(geometry, Math.max(0, at - 15)),
            };
        }

        // This bearing change is a bend, not a junction; continue past it.
        cursor = at + 1;
    }

    return null;
}

/**
 * Tracks the next road junction and reports it once when the player passes it.
 *
 * Call {@link update} on every position fix with the current along-route
 * distance and the freshly computed {@link nextRoadJunction}. Reset it when the
 * route changes or navigation stops.
 */
export class JunctionTracker {
    private pending: RoadJunctionAhead | null = null;
    private readonly taken = new Set<string>();

    public reset(): void {
        this.pending = null;
        this.taken.clear();
    }

    /**
     * Returns the junction that was just passed, or null. The same junction is
     * never returned twice for one route.
     */
    public update(along: number, next: RoadJunctionAhead | null): RoadJunctionAhead | null {
        if (this.pending && along >= this.pending.along - JUNCTION_TAKEN_TOLERANCE_M) {
            const taken = this.pending;
            this.taken.add(junctionKey(taken));

            // The lookahead may still report the junction that was just
            // passed; only a genuinely later node becomes the next pending one.
            this.pending = next
                && next.along > taken.along + JUNCTION_TAKEN_TOLERANCE_M
                && !this.taken.has(junctionKey(next))
                ? next
                : null;

            return taken;
        }

        if (!next) {
            return null;
        }

        if (!this.pending) {
            // The lookahead can still report the junction that was just
            // passed; never queue it again.
            if (!this.taken.has(junctionKey(next))) {
                this.pending = next;
            }
            return null;
        }

        // A closer, different junction replaces the pending one (the route
        // geometry or the junction lookup changed under us).
        if (next.along < this.pending.along - JUNCTION_TAKEN_TOLERANCE_M
            && junctionKey(next) !== junctionKey(this.pending)) {
            this.pending = next;
        }

        return null;
    }
}
