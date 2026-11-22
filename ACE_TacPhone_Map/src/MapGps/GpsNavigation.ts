/**
 * Navigation metrics, junction/turn handling, speech guidance and arrival for
 * the GPS module.
 *
 * Split out of `GpsModule` (the orchestrator). The class holds a back-reference
 * to the module (`m`) and reads/writes the shared GPS state through it. It is
 * driven by the module on every position fix and reads the deviation decision
 * from the shared `DeviationTracker`.
 */

import type { RouteLeg } from './GpsTypes';
import type { GpsManeuverKind, GpsNextManeuver } from '../api';
import { computeRouteMetrics, remainingEta, type RouteMetrics } from '../routing/RouteMetrics';
import {
    nextManeuver,
    nextSurfaceTransition,
    isRoadLeg,
    pointAtDistance,
    spokenDistance,
    guidanceCue,
    legIndexAtDistance,
    GUIDANCE_FAR_CUE_M,
    type Maneuver,
} from '../routing/TurnInstructions';
import { JUNCTION_TRACK_M, nextRoadJunction } from '../routing/JunctionTracker';
import { ADVISOR_MIN_SPEED } from './GpsAdvisor';
import type { GpsModule } from './GpsModule';

/** How long the Arrived badge stays before the finished route is cleared. */
const ARRIVAL_CLEAR_MS = 10_000;

/** Navigation metrics, junction handling, speech guidance and arrival. */
export class GpsNavigation {
    private readonly m: GpsModule;

    constructor(m: GpsModule) {
        this.m = m;
    }

    updateNavigation(): void {
        const metrics = this.currentMetrics();
        if (!metrics || !this.m.routeGeometry) {
            return;
        }

        const legs = this.m.activeRoute?.legs ?? [];
        const currentLeg = legs[metrics.legIndex];
        const nextLeg = legs[metrics.legIndex + 1];
        const transition = nextSurfaceTransition(
            legs,
            this.m.routeGeometry,
            metrics.along,
            metrics.legIndex,
            550,
        );
        const maneuver = nextManeuver(this.m.routeGeometry.points, metrics.along);
        const roadTurn = isRoadLeg(currentLeg)
            && (nextLeg === undefined || isRoadLeg(nextLeg))
            && this.isJunctionManeuver(maneuver, metrics.along);
        this.m.turn = roadTurn ? maneuver.turn : null;
        this.m.turnDistance = roadTurn ? maneuver.distance : null;

        this.trackJunction(metrics);

        if (this.m.navigating) {
            this.speakGuidance(metrics, currentLeg, transition);
        }

        // The redraw slices and re-styles every leg, so it is O(route): only
        // run it when the player has moved far enough for the change to be
        // visible (at 20 m/s a 5 m threshold rebuilt the route 4-5 times/s).
        if (Math.abs(metrics.along - this.m.lastRouteDrawAlong) > 20) {
            this.m.routes.drawRoute();
        }

        const decision = this.m.deviation.update({
            now: Date.now(),
            metrics,
            mode: this.m.mode,
            navigating: this.m.navigating,
            autoRepath: this.m.settings.autoRepath,
            waypointAlong: this.m.waypointAlong,
        });

        this.m.offRoute = decision.offRoute;

        if (decision.reachedWaypoint) {
            window.TacPhone.audio.play('message');
            this.emitWaypointReached(metrics);
        }

        if (decision.repath && this.m.position && !this.m.calculating) {
            void this.m.routes.recalculateRemaining(this.m.position, 'offRoute');
        }

        if (decision.arrived) {
            this.completeArrival();
        }

        if (
            this.m.navigating
            && this.m.activeRoute?.source === 'shared'
            && !decision.offRoute
            && this.m.speed > ADVISOR_MIN_SPEED
        ) {
            this.m.advisorFlow.evaluateAdvisor(metrics);
        } else if (this.m.advisor.prompt) {
            this.m.advisorFlow.clearAdvisorPrompt();
        }
    }

    /**
     * Tracks real road junctions along the active route and publishes
     * `junctionTaken` once per junction. The next maneuver in the event is
     * measured from just past the junction, so it is never the junction that
     * was just passed.
     */
    private trackJunction(metrics: RouteMetrics): void {
        const geometry = this.m.routeGeometry;
        if (!geometry || !this.m.navigating) {
            return;
        }

        // Junctions only exist on a road leg; air, water and grid offroad
        // routes never publish a junction event.
        const currentLeg = this.m.activeRoute?.legs[metrics.legIndex];
        if (!isRoadLeg(currentLeg)) {
            return;
        }

        const next = nextRoadJunction(
            geometry,
            metrics.along,
            (point) => this.m.planner.roadJunction(point, 20),
            JUNCTION_TRACK_M,
        );
        const taken = this.m.junctionTracker.update(metrics.along, next);
        if (!taken) {
            return;
        }

        this.m.emitRouteEvent({
            kind: 'junctionTaken',
            revision: this.m.routeRevision,
            at: Date.now(),
            junction: taken.position,
            legIndex: taken.legIndex,
            turn: taken.turn,
            next: this.nextGuidanceAhead(
                Math.max(metrics.along, taken.along + 1),
                metrics.along,
            ),
        });
    }

    /** Nearest junction or surface transition ahead, plus its distance/ETA. */
    private nextGuidanceAhead(afterAlong: number, currentAlong: number): GpsNextManeuver | null {
        const route = this.m.activeRoute;
        const geometry = this.m.routeGeometry;
        if (!route || !geometry) {
            return null;
        }

        const candidates: Array<{
            kind: GpsManeuverKind;
            along: number;
            position?: [number, number];
        }> = [];

        const junction = nextRoadJunction(
            geometry,
            afterAlong,
            (point) => this.m.planner.roadJunction(point, 20),
            JUNCTION_TRACK_M,
        );
        if (junction) {
            candidates.push({
                kind: junction.turn,
                along: junction.along,
                position: junction.position,
            });
        }

        const transition = nextSurfaceTransition(
            route.legs,
            geometry,
            afterAlong,
            legIndexAtDistance(geometry, afterAlong),
            JUNCTION_TRACK_M,
        );
        if (transition) {
            const point = pointAtDistance(geometry.points, transition.boundaryAlong);
            candidates.push({
                kind: transition.enteringRoad ? 'enter-road' : 'leave-road',
                along: transition.boundaryAlong,
                ...(point ? { position: point } : {}),
            });
        }

        candidates.sort((left, right) => left.along - right.along);
        const nearest = candidates[0];
        if (nearest) {
            const distance = Math.max(0, nearest.along - currentAlong);
            const next: GpsNextManeuver = {
                kind: nearest.kind,
                distance,
                eta: remainingEta(route.eta, route.distance, distance),
            };
            if (nearest.position) {
                next.position = nearest.position;
            }
            return next;
        }

        const remaining = Math.max(0, geometry.total - currentAlong);
        if (remaining <= 10) {
            return null;
        }

        return {
            kind: 'straight',
            distance: remaining,
            eta: remainingEta(route.eta, route.distance, remaining),
        };
    }

    /** Publishes the `waypointReached` routing event. */
    private emitWaypointReached(metrics: RouteMetrics): void {
        const route = this.m.activeRoute;
        if (!route) {
            return;
        }

        const reached = this.m.deviation.reachedCount;
        this.m.emitRouteEvent({
            kind: 'waypointReached',
            revision: this.m.routeRevision,
            at: Date.now(),
            waypointIndex: Math.max(0, reached - 1),
            remainingWaypoints: Math.max(0, route.waypoints.length - reached),
            distance: route.distance,
            eta: route.eta,
            remainingDistance: metrics.remaining,
            remainingEta: remainingEta(route.eta, route.distance, metrics.remaining),
        });
    }

    /**
     * Nearest real junction for a left/right maneuver, or null. The node
     * position is stable, so it also identifies the junction for speech
     * deduplication.
     */
    private maneuverJunction(maneuver: Maneuver, along: number): [number, number] | null {
        if (
            (maneuver.turn !== 'left' && maneuver.turn !== 'right')
            || maneuver.distance === null
            || !this.m.routeGeometry
        ) {
            return null;
        }

        const point = pointAtDistance(this.m.routeGeometry.points, along + maneuver.distance);
        return point ? this.m.planner.roadJunction(point, 20) : null;
    }

    /**
     * True when a maneuver happens at a real road junction. A bend in one
     * road, or two road ends meeting head-to-head, has only two branches and
     * must not produce a turn cue.
     */
    private isJunctionManeuver(maneuver: Maneuver, along: number): boolean {
        if (maneuver.turn === null) {
            return false;
        }
        if (maneuver.turn === 'straight') {
            return true;
        }
        return this.maneuverJunction(maneuver, along) !== null;
    }

    /**
     * Voice guidance for the next road turn or road/off-road transition.
     *
     * Each junction and each surface transition is announced once, when it
     * first comes within 500 m; the spoken distance is the real distance, not
     * a fixed bucket. Off-road turns are deliberately silent.
     *
     * The `gpsSpeech` option gates every utterance (junction and transition
     * cues alike): while it is off this returns before the cooldown check, so
     * no cue is spoken and the cue bookkeeping (`spokenGuidance`,
     * `lastSpeechAt`) stays untouched. The visual turn indicator, metrics and
     * route guidance are unaffected.
     *
     * The cues ship as hardcoded English for now and are intentionally not
     * stringtable keys; adding localization and tuned thresholds is tracked
     * in TODO.md.
     */
    private speakGuidance(
        metrics: { along: number },
        currentLeg: RouteLeg | undefined,
        transition: ReturnType<typeof nextSurfaceTransition>,
    ): void {
        if (!this.m.settings.speech) {
            return;
        }

        const audio = window.TacPhone.audio;
        if (typeof audio?.speak !== 'function') {
            return;
        }

        const now = Date.now();
        if (now - this.m.lastSpeechAt < 3000) {
            return;
        }

        const speak = (key: string, text: string): void => {
            this.m.spokenGuidance.add(key);
            this.m.lastSpeechAt = now;
            try {
                audio.speak(text);
            } catch {
                // Voice guidance must never break navigation.
            }
        };

        if (transition && transition.distance <= GUIDANCE_FAR_CUE_M) {
            // The leg boundary is a route distance, so it stays stable while
            // the player moves; it is a good identity for the transition.
            const key = `transition:${Math.round(transition.boundaryAlong)}`;
            if (!this.m.spokenGuidance.has(key)) {
                const direction = transition.direction;
                const meters = spokenDistance(transition.distance);
                speak(
                    key,
                    transition.enteringRoad
                        ? `in ${meters} meters, enter the road and continue ${direction === 'straight' ? 'straight' : `to the ${direction}`}`
                        : `in ${meters} meters, leave the road${direction === 'straight' ? '' : ` to the ${direction}`} and continue offroad`,
                );
                return;
            }
        }

        if (!isRoadLeg(currentLeg) || !this.m.routeGeometry) {
            return;
        }

        const maneuver = nextManeuver(this.m.routeGeometry.points, metrics.along, 550);
        if (maneuver.turn !== 'left' && maneuver.turn !== 'right') {
            return;
        }
        const cue = maneuver.distance === null ? null : guidanceCue(maneuver.distance);
        if (cue === null || maneuver.distance === null) {
            return;
        }

        const junction = this.maneuverJunction(maneuver, metrics.along);
        if (!junction) {
            return;
        }

        // A surface transition at this junction already includes the
        // direction; announcing the turn again would double the message.
        if (
            transition
            && Math.abs(transition.boundaryAlong - (metrics.along + maneuver.distance)) < 80
        ) {
            return;
        }

        // The graph node identifies the junction even when the sampled turn
        // distance drifts by a few metres between fixes. The far and near
        // cues are separate, so approaching a junction gets exactly two
        // announcements.
        const key = `turn:${Math.round(junction[0])},${Math.round(junction[1])}:${cue}`;
        if (this.m.spokenGuidance.has(key)) {
            return;
        }
        speak(key, `turn ${maneuver.turn} in ${spokenDistance(maneuver.distance)} meters`);
    }

    completeArrival(): void {
        if (this.m.arrived) {
            return;
        }

        this.m.arrived = true;
        this.m.navigating = false;
        this.m.advisorFlow.clearAdvisorPrompt();
        if (!this.m.arrivalSoundPlayed) {
            this.m.arrivalSoundPlayed = true;
            window.TacPhone.audio.play('success');
        }

        const route = this.m.activeRoute;
        if (route) {
            this.m.emitRouteEvent({
                kind: 'routeCompleted',
                revision: this.m.routeRevision,
                at: Date.now(),
                distance: route.distance,
                eta: route.eta,
            });
        }

        // Keep the Arrived badge visible, then drop the finished route and
        // leave waypoint-planning mode.
        this.cancelArrivalClear();
        this.m.arrivalTimer = window.setTimeout(() => {
            this.m.arrivalTimer = null;
            if (this.m.destroyed) {
                return;
            }
            this.m.planning = false;
            this.m.clearWaypoints();
        }, ARRIVAL_CLEAR_MS);
    }

    /** Cancels a pending post-arrival route clear. */
    cancelArrivalClear(): void {
        if (this.m.arrivalTimer !== null) {
            window.clearTimeout(this.m.arrivalTimer);
            this.m.arrivalTimer = null;
        }
    }

    currentMetrics() {
        if (!this.m.position || !this.m.routeGeometry) {
            return null;
        }
        return computeRouteMetrics(this.m.position, this.m.routeGeometry);
    }
}
