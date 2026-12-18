// Shared data model of the Vehicle app.
//
// Everything the game sends (GetVehicle reply, Vehicle.Anim / Vehicle.State /
// Vehicle.Changed / Vehicle.Crew pushes) and everything the web shows derives
// from these types. All fields the game may omit are optional; the UI hides an
// instrument instead of showing a fake zero.

/** One vehicle control the driver can operate from the phone. */
export type VehicleControlAction =
    | 'Engine'
    | 'Gear'
    | 'Light'
    | 'CollisionLight'
    | 'AutoHover'
    | 'Hook'
    | 'ActiveSensors'
    | 'WheelsBrake';

/** Every control action, in switch-grid display order. */
export const VEHICLE_CONTROL_ACTIONS: readonly VehicleControlAction[] = [
    'Engine',
    'Gear',
    'Light',
    'CollisionLight',
    'AutoHover',
    'Hook',
    'ActiveSensors',
    'WheelsBrake',
];

/** What the current vehicle can do, detected game-side per class. */
export interface VehicleCapabilities {
    class: string;
    displayName: string;
    picture: string;
    /** Total seats: every position of the vehicle (turrets and cargo seats), occupied or empty. */
    seats?: number;
    isAir: boolean;
    isHelicopter: boolean;
    /** True when the vehicle carries an ACE cargo inventory (panel shows the Cargo section). */
    hasCargo?: boolean;
    canGear: boolean;
    canLight: boolean;
    canCollisionLight: boolean;
    canAutoHover: boolean;
    canSlingLoad: boolean;
    canActiveSensors: boolean;
    canWheelsBrake: boolean;
    /** True when the vehicle has an animation source / display for the field. */
    hasRpm?: boolean;
    hasSpeed?: boolean;
    hasVertSpeed?: boolean;
    hasGear?: boolean;
    hasEngineTemp?: boolean;
    hasRotorDamage?: boolean;
    hasTailRotorDamage?: boolean;
    hasActiveSensors?: boolean;
    hasAoa?: boolean;
}

/** One member of the vehicle crew (fullCrew, mapped). */
export interface CrewMember {
    name: string;
    role: string;
    cargoIndex: number;
    isPlayer: boolean;
}

/** 5 Hz animation payload (`Vehicle.Anim`). Animation phases are 0..1. */
export interface AnimPayload {
    rpm?: number;
    speed?: number;
    altBaro?: number;
    altRadar?: number;
    vertSpeed?: number;
    /** Degrees 0..360, visual. */
    dir?: number;
    /** m/s, model space (same frame as StatePayload.velocityMS). */
    velocityMS?: [number, number, number];
    onGround?: boolean;
    /** Unit vector, visual direction (world space, Z up); the eco-mode attitude source. */
    vectorDir?: [number, number, number];
    /** Unit vector, visual up axis (world space, Z up). */
    vectorUp?: [number, number, number];
    /** m/s, world space; feeds the derived AOA in eco mode. */
    velocity?: [number, number, number];
    /** 0..1; 1 = retracted. */
    gear?: number;
    engineTemp?: number;
    /** Last commanded wheel-brake state (the engine exposes no getter). */
    wheelsBrake?: boolean;
    rotorDamage?: boolean;
    tailRotorDamage?: boolean;
    activeSensors?: boolean;
    autoHover?: boolean;
    fuel?: number;
    engineOn?: boolean;
    lightOn?: boolean;
    collisionLight?: boolean;
    /** NetId of the slingloaded cargo, '' when none. */
    slingLoaded?: string;
    /** Airdrop readiness (cargo aircraft only; ground cargo gets false). */
    canAirdrop?: boolean;
    /** Why airdrop is blocked; absent (or canAirdrop true) when it is ready. */
    airdropReason?: 'unlevel' | 'low';
    crew?: CrewMember[];
}

/** One ACE cargo item on the current vehicle. */
export interface CargoItem {
    /** netId for object entries, the classname string for string entries. */
    id: string;
    name: string;
    /** ACE cargo size in slot units. */
    size: number;
    /** Paradrop delay in seconds (ace_cargo_fnc_getDelayItem); absent from older payloads. */
    duration?: number;
}

/** The `Vehicle.Cargo` push payload (event-driven, interest-gated). */
export interface CargoPayload {
    items: CargoItem[];
    /** Free cargo space (slot units). */
    spaceFree: number;
    /** Total cargo capacity (slot units). */
    capacity: number;
}

/**
 * One slingloadable target from the `Vehicle.Sling` push, in the world frame.
 *
 * World-frame convention (pinned by the sling-model unit test): X is east,
 * Y is north, Z is up, all in metres. The heli's `heading` (degrees,
 * `getDir`) orients the canvas so its forward points up; the target's
 * `relX`/`relY` are the target centre minus the heli centre, unrotated.
 * `width`/`length` are the target's body-frame footprint extents (lateral /
 * along `heading`); the canvas rotates the footprint to `heading` so the
 * drawn box matches the object's real orientation; `clearance` is the heli
 * bottom Z minus the target top Z (positive = metres of air below the hook).
 */
export interface SlingTarget {
    /** NetId of the target (the hook picks by this). */
    netId: string;
    /** Display name of the target (game-supplied, never translated). */
    name: string;
    /** Metres, world frame: target centre X minus heli centre X. */
    relX?: number;
    /** Metres, world frame: target centre Y minus heli centre Y. */
    relY?: number;
    /** Metres: the target's body-frame lateral extent (local Y, across `heading`). */
    width?: number;
    /** Metres: the target's body-frame extent along `heading` (local X, nose to tail). */
    length?: number;
    /** Degrees 0..360, the target's `getDir` (0 = north); omitted on old payloads (drawn unrotated). */
    heading?: number;
    /** Metres: heli bottom Z minus target top Z; positive = below the hook. */
    clearance?: number;
    /** True when this target is the cargo the heli currently carries. */
    attached?: boolean;
    /** True when the Hook action could pick it up (in range, alive, slingloadable). */
    canLoad?: boolean;
}

/** 5 Hz sling-scope payload (`Vehicle.Sling`), pushed while the sling interest is held. */
export interface SlingPayload {
    /** Degrees 0..360, the heli's `getDir`; the canvas rotates so forward is up. */
    heading?: number;
    /**
     * Metres: the pilot hook's horizontal reach around the heli (the
     * game-side `SLING_ATTACH_2D`); the scope draws its grab circle from it.
     */
    hookReachM?: number;
    /** Slingloadable targets, nearest first (max 10 from the game). */
    targets: SlingTarget[];
    /** CBA_missionTime sample timestamp in seconds. */
    t?: number;
}

/** 20 Hz state payload (`Vehicle.State`), the HUD's attitude source. */
export interface StatePayload {
    rpm?: number;
    altBaro?: number;
    altRadar?: number;
    /** Radians. */
    aoa?: number;
    speed?: number;
    vertSpeed?: number;
    /** m/s, model space. */
    velocityMS?: [number, number, number];
    /** m/s, world space. */
    velocity?: [number, number, number];
    /** Unit vector, visual direction (world space, Z up). */
    vectorDir?: [number, number, number];
    /** Unit vector, visual up axis (world space, Z up). */
    vectorUp?: [number, number, number];
    /** Degrees 0..360, visual. */
    dir?: number;
    /** Metres, ground relative. */
    posATL?: [number, number, number];
    onGround?: boolean;
    /** CBA_missionTime sample timestamp in seconds; the interpolation axis. */
    t?: number;
}

/** Airdrop state and machine (kept in `airdropState.ts`, pure, browser-free). */
export type { AirdropPhase, AirdropState } from './airdropState';
import type { AirdropState } from './airdropState';

/** The module's current view of the player's vehicle. */
export interface VehicleSnapshot {
    inVehicle: boolean;
    isDriver: boolean;
    /** NetId of the current vehicle; '' on foot. */
    vehicle: string;
    capabilities?: VehicleCapabilities;
    crew: CrewMember[];
    anim?: AnimPayload;
    state?: StatePayload;
    /** Latest `Vehicle.Cargo` push; undefined until the interest held one. */
    cargo?: CargoPayload;
    /** Latest `Vehicle.Airdrop` push (with the module-attached `startedAtMs`). */
    airdrop?: AirdropState;
    /** Latest `Vehicle.Sling` push; undefined until the sling interest held one. */
    sling?: SlingPayload;
}

/** Result of one `Do` request. */
export interface ControlResult {
    ok: boolean;
    action: VehicleControlAction;
    state: boolean;
    error?: string;
    /** NetId of the hooked cargo (Hook only). */
    cargo?: string;
}

/** Result of one airdrop request (the `Do` action `Airdrop`). */
export interface AirdropResult {
    ok: boolean;
    error?: string;
    /** Item id the drop concerns (the requested one, confirmed by the game). */
    cargo?: string;
}

export type HudThemeName = 'night' | 'day' | 'highContrast';
export type HudSizeMode = 'compact' | 'normal' | 'large';
export type UpdateRate = 'full' | 'eco';

/**
 * Attitude language of the HUD (maintainer design survey, 2026-12-18):
 * `classic` is the shipped roll-scale design, `rotorcraft` the AH-64-style
 * horizon line with a 5 deg ladder, `digitblock` the F-35-lineage layout with
 * big speed/altitude digits and no roll scale.
 */
export type HudAttitudeStyle = 'classic' | 'rotorcraft' | 'digitblock';

/** The HUD's registered options (`window.TacPhone.options`). */
export interface HudOptions {
    hudTheme: HudThemeName;
    hudSize: HudSizeMode;
    updateRate: UpdateRate;
    showPitchLadder: boolean;
    reducedMotion: boolean;
    showRawValues: boolean;
    attitudeStyle: HudAttitudeStyle;
    /** Roll vector cue from the boresight; default off. */
    rollVector: boolean;
    /** Whole-screen sky/ground gradient fade towards the horizon; on by default. */
    skyFade: boolean;
}

/** One rendered HUD frame; the output of `buildHudFrame`. */
export interface HudFrame {
    pitch: number;
    roll: number;
    heading: number;
    alpha: number;
    beta: number;
    slip: number;
    altBaro: number | null;
    altRadar: number | null;
    /** m/s, positive up; null when no history yet. */
    vs: number | null;
    speedMs: number | null;
    /** Load factor; null when no history yet (the renderer draws '--'). */
    g: number | null;
    /** null when there is no speed sample; the renderer draws '--'. */
    mach: number | null;
    aoa: number | null;
    fpmVisible: boolean;
    /** Unscaled pixel offset from the canvas centre; the renderer applies the size scale. */
    fpmX: number;
    fpmY: number;
    flags: {
        onGround: boolean;
        hover: boolean;
        stale: boolean;
        noData: boolean;
        rotorDamage: boolean;
        tailRotorDamage: boolean;
    };
}

/** Localized badge texts drawn by the HUD renderer (never hardcoded in it). */
export interface HudBadges {
    hover: string;
    ground: string;
    stale: string;
    noData: string;
    rotorDamage: string;
    tailRotorDamage: string;
}
