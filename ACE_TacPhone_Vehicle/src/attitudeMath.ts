// Browser-free attitude maths for the Air HUD.
//
// Every value the HUD shows is derived here from the raw 20 Hz state payload:
// pitch, roll, heading, flight-path angles (alpha/beta), Mach and the FPM
// screen offset. Nothing in this file touches the DOM, timers or globals.
// (The load factor the HUD shows comes from `StateDerivatives.g()` in
// derivatives.ts, not from here.)

/** Sea-level speed of sound in m/s; the Mach readout is a constant, not an air-data computer. */
export const SPEED_OF_SOUND_MS = 340.3;
/** Horizontal degrees of pitch visible top to bottom in the HUD. */
export const PITCH_FOV_DEG = 36;
/** Horizontal degrees of side-slip (beta) the FPM can travel edge to edge. */
export const BETA_FOV_DEG = 45;
/** Below this speed the flight-path marker is hidden (it jitters when parked). */
export const FPM_MIN_SPEED_MS = 2;

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

/** Wraps any angle to (-180, 180]. */
export function wrapDeg180(deg: number): number {
    const wrapped = (((deg + 180) % 360) + 360) % 360 - 180;
    return wrapped <= -180 ? wrapped + 360 : wrapped;
}

/** Wraps any heading to [0, 360). */
export function wrapHeading(deg: number): number {
    return ((deg % 360) + 360) % 360;
}

// -- world-space attitude from the visual vectors ----------------------------
//
// Both payloads (Vehicle.State and Vehicle.Anim) carry vectorDir/vectorUp
// (world space, Z up) for every vehicle; they are the sole attitude source
// in both update-rate modes.

function dot3(a: [number, number, number], b: [number, number, number]): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: [number, number, number], b: [number, number, number]): [number, number, number] {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
}

function normalize3(v: [number, number, number]): [number, number, number] | null {
    const length = Math.hypot(v[0], v[1], v[2]);
    if (length < 1e-6) {
        return null;
    }
    return [v[0] / length, v[1] / length, v[2] / length];
}

/** Aircraft pitch in degrees from the visual forward vector (world space, Z up), clamped to [-90, 90]. */
export function pitchFromVector(dir: [number, number, number]): number {
    const length = Math.hypot(dir[0], dir[1], dir[2]);
    if (length < 1e-6) {
        return 0;
    }
    return clamp((Math.asin(clamp(dir[2] / length, -1, 1)) * 180) / Math.PI, -90, 90);
}

/**
 * Aircraft roll in degrees from the visual forward/up vectors (world space,
 * Z up); positive = right bank. Undefined (0) when the nose points straight
 * up or down.
 */
export function rollFromVectors(
    dir: [number, number, number],
    up: [number, number, number],
): number {
    const forward = normalize3(dir);
    if (!forward) {
        return 0;
    }
    // Reference direction: world up projected onto the plane perpendicular to
    // the nose; the aircraft's up axis projected into the same plane; the
    // signed angle between them around the nose is the bank.
    const uDot = dot3([0, 0, 1], forward);
    const ref = normalize3([-forward[0] * uDot, -forward[1] * uDot, 1 - forward[2] * uDot]);
    if (!ref) {
        return 0;
    }
    const vDot = dot3(up, forward);
    const aircraftUp = normalize3([
        up[0] - forward[0] * vDot,
        up[1] - forward[1] * vDot,
        up[2] - forward[2] * vDot,
    ]);
    if (!aircraftUp) {
        return 0;
    }
    // Signed angle from ref to aircraftUp around the nose axis: a right bank
    // tilts aircraftUp toward the right, i.e. the positive direction of the
    // right-handed rotation around forward. Positive result = right bank.
    const angle = Math.atan2(dot3(cross3(ref, aircraftUp), forward), dot3(ref, aircraftUp));
    return wrapDeg180((angle * 180) / Math.PI);
}

/** Below this speed the derived angle of attack jitters and is hidden. */
export const AOA_MIN_SPEED_MS = 3;

/**
 * Angle of attack in degrees from the world-space forward vector and velocity:
 * the velocity's elevation over the horizon minus the nose's elevation. Null
 * below AOA_MIN_SPEED_MS or for a degenerate forward vector.
 */
export function aoaFromVectors(
    dir: [number, number, number],
    velocity: [number, number, number],
): number | null {
    const speed = speedMagnitude(velocity);
    if (speed < AOA_MIN_SPEED_MS) {
        return null;
    }
    const forward = normalize3(dir);
    if (!forward) {
        return null;
    }
    const noseElevation = Math.asin(clamp(forward[2], -1, 1));
    const velocityElevation = Math.asin(clamp(velocity[2] / speed, -1, 1));
    return ((velocityElevation - noseElevation) * 180) / Math.PI;
}

/**
 * Flight-path angle in degrees from the model-space velocity, positive when
 * the path points up (a climb), negative when it points down (a dive) - the
 * sign `fpmOffsetPixels` expects, so the FPM points where the aircraft is
 * actually going. Model space: X right, Y forward, Z up.
 */
export function computeAlpha(velocity: [number, number, number]): number {
    if (Math.abs(velocity[1]) < 0.1) {
        return 0;
    }
    return (Math.atan2(velocity[2], velocity[1]) * 180) / Math.PI;
}

/** Side-slip angle in degrees from the model-space velocity. */
export function computeBeta(velocity: [number, number, number]): number {
    const magnitude = speedMagnitude(velocity);
    const sine = clamp(velocity[0] / Math.max(0.1, magnitude), -1, 1);
    return (Math.asin(sine) * 180) / Math.PI;
}

/** Euclidean length of a 3D vector. */
export function speedMagnitude(velocity: [number, number, number]): number {
    return Math.sqrt(velocity[0] ** 2 + velocity[1] ** 2 + velocity[2] ** 2);
}

/** Mach number from ground speed, clamped to [0, 3] (constant speed of sound). */
export function computeMach(speedMs: number): number {
    return clamp(speedMs / SPEED_OF_SOUND_MS, 0, 3);
}

/**
 * Flight-path marker offset in unscaled pixels from the HUD centre for a
 * given alpha/beta, using the PITCH_FOV_DEG x BETA_FOV_DEG field of view.
 * The renderer multiplies the offset by the size scale before drawing.
 */
export function fpmOffsetPixels(
    alphaDeg: number,
    betaDeg: number,
    widthPx: number,
    heightPx: number,
): { x: number; y: number } {
    return {
        x: (betaDeg / BETA_FOV_DEG) * widthPx,
        y: -(alphaDeg / PITCH_FOV_DEG) * heightPx,
    };
}

/** True when the flight-path marker should be shown at this speed. */
export function fpmVisible(speedMs: number): boolean {
    return speedMs >= FPM_MIN_SPEED_MS;
}

/** Shortest-path interpolation between two angles in degrees; the result stays in (-180, 180]. */
export function lerpAngle(a: number, b: number, t: number): number {
    return wrapDeg180(a + wrapDeg180(b - a) * t);
}
