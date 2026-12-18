// The single non-React owner of the Vehicle app's runtime state.
//
// One page-wide singleton (`vehicleModule`) holds:
//
// - the data interests (`ACE_TacPhone_Vehicle.anim` at 5 Hz,
//   `ACE_TacPhone_Vehicle.state` at 20 Hz in full mode, the 5 Hz
//   `ACE_TacPhone_Vehicle.sling` while the panel's sling scope is shown, and
//   the event-driven `ACE_TacPhone_Vehicle.cargo` while the panel's Cargo
//   section is expanded), reference-counted so each panel mount effect can
//   hold/release safely under StrictMode;
// - the current `VehicleSnapshot` (identity, capabilities, crew, latest anim,
//   state, cargo, airdrop and sling-scope state);
// - the 20 Hz `StreamBuffer` the HUD interpolates from;
// - anim staleness (last `Vehicle.Anim` arrival, `Date.now()` at runtime);
// - pending control state (a `Do` that went out but the next 5 Hz sample has
//   not confirmed yet);
// - the `ControlGate` that pre-filters control commands.
//
// No `window`/`document` access at import time, only inside functions. The
// game-to-page wiring (`OnMessageFromGame` -> {@link VehicleModule.applyPush})
// lives in `main.tsx`; everything else is driven through the methods here.

import { createExternalStore, type PanelInstance } from '@ace-tacphone/api';

import { VEHICLE_SERVICE, VEHICLE_SERVICE_VERSION, type VehicleApi } from './api';
import {
    AIRDROP_BACKUP_GRACE_MS,
    cancelAirdrop,
    finishAirdrop,
    forceUnconfirmed,
    isActive,
    selfHeal,
    startAirdrop,
} from './airdropState';
import { ControlGate } from './controlGating';
import { StateDerivatives } from './derivatives';
import { NO_DATA_MS, STALE_MS, StreamBuffer } from './streamBuffer';
import type {
    AirdropPhase,
    AirdropResult,
    AirdropState,
    AnimPayload,
    CargoItem,
    CargoPayload,
    ControlResult,
    CrewMember,
    SlingPayload,
    SlingTarget,
    StatePayload,
    VehicleCapabilities,
    VehicleControlAction,
    VehicleSnapshot,
} from './types';

/** App name used in every request and the options store. */
export const VEHICLE_APP = 'ACE_TacPhone_Vehicle';
/** Control panel id (also the app's own panel). */
export const VEHICLE_PANEL_ID = 'ACE_TacPhone_Vehicle';
/** Air HUD panel id. */
export const VEHICLE_HUD_PANEL_ID = 'ACE_TacPhone_Vehicle_Hud';
/** 5 Hz animation interest. */
export const ANIM_INTEREST = 'ACE_TacPhone_Vehicle.anim';
/** 20 Hz state interest (full mode only). */
export const STATE_INTEREST = 'ACE_TacPhone_Vehicle.state';
/** Event-driven cargo inventory interest (pushed on change, never polled). */
export const CARGO_INTEREST = 'ACE_TacPhone_Vehicle.cargo';
/** 5 Hz sling-scope interest (pushed while the hook window is open). */
export const SLING_INTEREST = 'ACE_TacPhone_Vehicle.sling';
/** Coalesced notify delay for snapshot changes (ms, ~one frame at 60 fps). */
const NOTIFY_DELAY_MS = 16;
/** A sling sample older than this (or never arrived) reads stale (ms). */
const SLING_STALE_MS = 1000;
/** Delay before the single GetVehicle retry after a failed request (ms). */
const SNAPSHOT_RETRY_MS = 1000;
/** A pending control is dropped when no sample confirms it within this. */
const PENDING_TIMEOUT_MS = 2000;

// ---------------------------------------------------------------------------
// Payload sanitization (the game is trusted, but a malformed push must not
// crash the module).
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function readFiniteNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function readVec3(value: unknown): [number, number, number] | undefined {
    if (!Array.isArray(value) || value.length < 3) {
        return undefined;
    }
    const [x, y, z] = value;
    return x !== undefined && y !== undefined && z !== undefined &&
        [x, y, z].every((n) => typeof n === 'number' && Number.isFinite(n))
        ? [x as number, y as number, z as number]
        : undefined;
}

const ANIM_NUMBER_KEYS = [
    'rpm',
    'speed',
    'altBaro',
    'altRadar',
    'vertSpeed',
    'dir',
    'gear',
    'engineTemp',
    'fuel',
] as const;

const ANIM_BOOL_KEYS = [
    'rotorDamage',
    'tailRotorDamage',
    'activeSensors',
    'autoHover',
    'engineOn',
    'lightOn',
    'collisionLight',
    'wheelsBrake',
    'canAirdrop',
] as const;

const ANIM_VEC3_KEYS = ['velocityMS', 'velocity', 'vectorDir', 'vectorUp'] as const;

function sanitizeAnim(payload: unknown): AnimPayload | null {
    if (!isRecord(payload)) {
        return null;
    }
    const anim: AnimPayload = {};
    for (const key of ANIM_NUMBER_KEYS) {
        const value = readFiniteNumber(payload[key]);
        if (value !== undefined) {
            anim[key] = value;
        }
    }
    for (const key of ANIM_BOOL_KEYS) {
        if (typeof payload[key] === 'boolean') {
            anim[key] = payload[key] as boolean;
        }
    }
    for (const key of ANIM_VEC3_KEYS) {
        const value = readVec3(payload[key]);
        if (value !== undefined) {
            anim[key] = value;
        }
    }
    if (typeof payload.onGround === 'boolean') {
        anim.onGround = payload.onGround;
    }
    if (typeof payload.slingLoaded === 'string') {
        anim.slingLoaded = payload.slingLoaded;
    }
    // Validate against the current union: an older game can still send a
    // removed reason, and the label map must never see an unknown key.
    if (payload.airdropReason === 'unlevel' || payload.airdropReason === 'low') {
        anim.airdropReason = payload.airdropReason;
    }
    const crew = sanitizeCrew(payload.crew);
    if (crew) {
        anim.crew = crew;
    }
    return anim;
}

const STATE_NUMBER_KEYS = [
    'rpm',
    'altBaro',
    'altRadar',
    'aoa',
    'speed',
    'vertSpeed',
    'dir',
    't',
] as const;

const STATE_VEC3_KEYS = ['velocityMS', 'velocity', 'vectorDir', 'vectorUp', 'posATL'] as const;

function sanitizeState(payload: unknown): StatePayload | null {
    if (!isRecord(payload)) {
        return null;
    }
    const state: StatePayload = {};
    for (const key of STATE_NUMBER_KEYS) {
        const value = readFiniteNumber(payload[key]);
        if (value !== undefined) {
            state[key] = value;
        }
    }
    for (const key of STATE_VEC3_KEYS) {
        const value = readVec3(payload[key]);
        if (value !== undefined) {
            state[key] = value;
        }
    }
    if (typeof payload.onGround === 'boolean') {
        state.onGround = payload.onGround;
    }
    return state;
}

const CAPABILITY_HAS_KEYS = [
    'hasRpm',
    'hasSpeed',
    'hasVertSpeed',
    'hasGear',
    'hasEngineTemp',
    'hasRotorDamage',
    'hasTailRotorDamage',
    'hasActiveSensors',
    'hasCargo',
    'hasAoa',
] as const;

function sanitizeCapabilities(payload: unknown): VehicleCapabilities | null {
    if (!isRecord(payload)) {
        return null;
    }
    const capabilities: VehicleCapabilities = {
        class: readString(payload.class),
        displayName: readString(payload.displayName),
        picture: readString(payload.picture),
        isAir: payload.isAir === true,
        isHelicopter: payload.isHelicopter === true,
        canGear: payload.canGear === true,
        canLight: payload.canLight === true,
        canCollisionLight: payload.canCollisionLight === true,
        canAutoHover: payload.canAutoHover === true,
        canSlingLoad: payload.canSlingLoad === true,
        canActiveSensors: payload.canActiveSensors === true,
        canWheelsBrake: payload.canWheelsBrake === true,
    };
    const seats = readFiniteNumber(payload.seats);
    if (seats !== undefined) {
        capabilities.seats = seats;
    }
    for (const key of CAPABILITY_HAS_KEYS) {
        if (payload[key] === true) {
            capabilities[key] = true;
        }
    }
    return capabilities;
}

function sanitizeCrew(payload: unknown): CrewMember[] | null {
    if (!Array.isArray(payload)) {
        return null;
    }
    const crew: CrewMember[] = [];
    for (const entry of payload) {
        if (!isRecord(entry)) {
            return null;
        }
        const name = readString(entry.name);
        const role = readString(entry.role);
        if (name === '' && role === '') {
            continue;
        }
        crew.push({
            name,
            role,
            cargoIndex: readFiniteNumber(entry.cargoIndex) ?? -1,
            isPlayer: entry.isPlayer === true,
        });
    }
    return crew;
}

/** The game-confirmed current state of one action, from the latest anim. */
function confirmedState(
    snapshot: VehicleSnapshot,
    action: VehicleControlAction,
): boolean {
    const anim = snapshot.anim;
    switch (action) {
        case 'Engine':
            return anim?.engineOn === true;
        case 'Gear':
            return anim ? typeof anim.gear === 'number' && anim.gear >= 0.5 : false;
        case 'Light':
            return anim?.lightOn === true;
        case 'CollisionLight':
            return anim?.collisionLight === true;
        case 'AutoHover':
            return anim?.autoHover === true;
        case 'Hook':
            return (anim?.slingLoaded ?? '').length > 0;
        case 'ActiveSensors':
            return anim?.activeSensors === true;
        case 'WheelsBrake':
            // The engine has no brake-state getter, so the game tracks the
            // commanded state and reports it in the anim payload.
            return anim?.wheelsBrake === true;
    }
}

/** Normalizes a `Do` reply into a ControlResult; the anim sample is the truth. */
function normalizeReply(
    reply: object,
    action: VehicleControlAction,
    state: boolean,
): ControlResult {
    const record = isRecord(reply) ? reply : {};
    const result: ControlResult = { ok: record.ok === true, action, state };
    if (typeof record.error === 'string' && record.error.length > 0) {
        result.error = record.error;
    }
    if (typeof record.cargo === 'string' && record.cargo.length > 0) {
        result.cargo = record.cargo;
    }
    return result;
}

// -- cargo / airdrop sanitizers ----------------------------------------------

/** A `Vehicle.Cargo` item; malformed entries drop the whole payload. */
function sanitizeCargoItem(entry: unknown): CargoItem | null {
    if (!isRecord(entry)) {
        return null;
    }
    const id = readString(entry.id);
    const size = readFiniteNumber(entry.size);
    if (id === '' || size === undefined) {
        return null;
    }
    const name = readString(entry.name);
    const item: CargoItem = { id, name: name === '' ? id : name, size };
    // Optional: older payloads predate the field.
    const duration = readFiniteNumber(entry.duration);
    if (duration !== undefined && duration >= 0) {
        item.duration = duration;
    }
    return item;
}

/** A `Vehicle.Cargo` payload; any malformed field drops the whole payload. */
function sanitizeCargo(payload: unknown): CargoPayload | null {
    if (!isRecord(payload) || !Array.isArray(payload.items)) {
        return null;
    }
    const items: CargoItem[] = [];
    for (const entry of payload.items) {
        const item = sanitizeCargoItem(entry);
        if (!item) {
            return null;
        }
        items.push(item);
    }
    const spaceFree = readFiniteNumber(payload.spaceFree);
    const capacity = readFiniteNumber(payload.capacity);
    if (spaceFree === undefined || capacity === undefined) {
        return null;
    }
    return { items, spaceFree, capacity };
}

/** A `Vehicle.Sling` target; malformed entries are dropped, not fatal. */
function sanitizeSlingTarget(entry: unknown): SlingTarget | null {
    if (!isRecord(entry)) {
        return null;
    }
    const netId = readString(entry.netId);
    if (netId === '') {
        return null;
    }
    const target: SlingTarget = { netId, name: netId };
    const name = readString(entry.name);
    if (name !== '') {
        target.name = name;
    }
    for (const key of ['relX', 'relY', 'width', 'length', 'clearance'] as const) {
        const value = readFiniteNumber(entry[key]);
        if (value !== undefined) {
            target[key] = value;
        }
    }
    // The footprint rotation input (the model degrades to unrotated when it
    // is absent, as on old payloads).
    const heading = readFiniteNumber(entry.heading);
    if (heading !== undefined) {
        target.heading = heading;
    }
    if (typeof entry.attached === 'boolean') {
        target.attached = entry.attached;
    }
    if (typeof entry.canLoad === 'boolean') {
        target.canLoad = entry.canLoad;
    }
    return target;
}

/**
 * A `Vehicle.Sling` payload: finite heading, bounded targets array (the game
 * sends at most 10; 32 keeps the reader forgiving). Malformed targets are
 * dropped individually so one bad entry never empties the scope.
 */
const SLING_MAX_TARGETS = 32;

function sanitizeSling(payload: unknown): SlingPayload | null {
    if (!isRecord(payload) || !Array.isArray(payload.targets)) {
        return null;
    }
    const sling: SlingPayload = { targets: [] };
    const heading = readFiniteNumber(payload.heading);
    if (heading !== undefined) {
        sling.heading = heading;
    }
    for (const entry of payload.targets.slice(0, SLING_MAX_TARGETS)) {
        const target = sanitizeSlingTarget(entry);
        if (target) {
            sling.targets.push(target);
        }
    }
    const t = readFiniteNumber(payload.t);
    if (t !== undefined) {
        sling.t = t;
    }
    return sling;
}

const AIRDROP_PHASES = ['inProgress', 'dropped', 'cancelled'] as const;

/** The game-side fields of a `Vehicle.Airdrop` push (no `startedAtMs`). */
type AirdropPushFields = {
    state: AirdropPhase;
    item: string;
    duration?: number;
    error?: string;
};

function sanitizeAirdropPush(payload: unknown): AirdropPushFields | null {
    if (!isRecord(payload)) {
        return null;
    }
    if (typeof payload.state !== 'string'
        || !(AIRDROP_PHASES as readonly string[]).includes(payload.state)) {
        return null;
    }
    const item = readString(payload.item);
    if (item === '') {
        return null;
    }
    const fields: AirdropPushFields = { state: payload.state as AirdropPhase, item };
    if (payload.state === 'inProgress') {
        const duration = readFiniteNumber(payload.duration);
        if (duration !== undefined && duration >= 0) {
            fields.duration = duration;
        }
    }
    if (payload.state === 'cancelled'
        && typeof payload.error === 'string' && payload.error.length > 0) {
        fields.error = payload.error;
    }
    return fields;
}

// ---------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------

/**
 * Single owner of interests, snapshot, pushes, staleness and control
 * requests. Create once per page (`vehicleModule`); StrictMode-safe: every
 * hold/release/subscribe pair is balanced by its cleanup.
 */
export class VehicleModule {
    private snapshot: VehicleSnapshot = {
        inVehicle: false,
        isDriver: false,
        vehicle: '',
        crew: [],
    };
    // Bumped by `Vehicle.Changed` pushes and by every `GetVehicle` request;
    // an in-flight `GetVehicle` reply is dropped only when the identity moved
    // on (or a newer request superseded it). Telemetry pushes (Anim/State/Crew)
    // must NOT bump it, or a reply that races a stream push is lost forever.
    private identityRevision = 0;
    // True once identity was filled by a GetVehicle reply or a Vehicle.Changed
    // push; bounds the O4 retry so a positively on-foot player never retries.
    private identityEstablished = false;
    private stream = new StreamBuffer();
    private derivatives = new StateDerivatives();
    private gate = new ControlGate();
    private lastAnimAtMs: number | null = null;
    private pendingControls: Partial<Record<VehicleControlAction, boolean>> = {};
    /** Date.now() stamp per pending control; the confirmation loop needs it. */
    private pendingSince: Partial<Record<VehicleControlAction, number>> = {};
    /**
     * The two notification channels as external stores: the full store
     * (`subscribe`, the inter-app channel) is woken by every change,
     * including the 20 Hz `Vehicle.State` stream; the panel store
     * (`subscribePanel`) never is. Both commit the module snapshot as their
     * value, so the identity stays stable between commits.
     */
    private readonly store = createExternalStore<VehicleSnapshot>(() => this.snapshot);
    private readonly panelStore = createExternalStore<VehicleSnapshot>(() => this.snapshot);

    private animHolds = 0;
    private stateHolds = 0;
    private animRelease: (() => void) | null = null;
    private stateRelease: (() => void) | null = null;
    private cargoHolds = 0;
    private cargoRelease: (() => void) | null = null;
    private slingHolds = 0;
    private slingRelease: (() => void) | null = null;
    /** Date.now() of the last `Vehicle.Sling` push; null until the first one. */
    private lastSlingAtMs: number | null = null;
    /** Backup timer of the in-progress airdrop (duration + grace, ms). */
    private airdropBackup: number | null = null;

    private stalenessTimer: number | null = null;
    private prevStale: boolean | null = null;
    private prevNoData: boolean | null = null;
    private prevSlingStale: boolean | null = null;
    private optionsUnsub: (() => void) | null = null;

    private notifyScheduled = false;
    /** Whether the pending flush also wakes the panel listeners. */
    private notifyPanelPending = true;
    private notifyTimer: number | null = null;
    private snapshotRetry: number | null = null;

    private destroyed = false;

    /**
     * Idempotent one-time setup (options sync); safe from `init()` and from
     * every panel effect.
     */
    init(): void {
        this.ensureOptionsSync();
    }

    // -- interests ----------------------------------------------------------

    /** Acquires the 5 Hz anim interest for one panel (reference counted). */
    holdAnim(): void {
        if (this.destroyed) {
            return;
        }
        this.ensureOptionsSync();
        this.animHolds += 1;
        if (this.animHolds === 1 && !this.animRelease) {
            this.animRelease = window.TacPhone.interests.acquire(ANIM_INTEREST);
        }
        // Request on every hold, not only the first: a panel that mounts while
        // another panel already holds anim still needs identity/capabilities.
        // GetVehicle is cheap and the identity-revision guard makes concurrent
        // requests safe.
        this.requestSnapshot();
        this.ensureTimers();
    }

    /** Releases one hold of the anim interest; the last release withdraws it. */
    releaseAnim(): void {
        this.animHolds = Math.max(0, this.animHolds - 1);
        if (this.animHolds === 0 && this.animRelease) {
            this.animRelease();
            this.animRelease = null;
        }
        this.ensureTimers();
    }

    /**
     * Acquires the 20 Hz state interest for one panel (reference counted).
     * In eco mode (`updateRate` option) the interest is never held; the HUD
     * then runs from the 5 Hz anim stream.
     */
    holdState(): void {
        if (this.destroyed) {
            return;
        }
        this.ensureOptionsSync();
        this.stateHolds += 1;
        this.syncStateInterest();
        this.ensureTimers();
    }

    /** Releases one hold of the state interest. */
    releaseState(): void {
        this.stateHolds = Math.max(0, this.stateHolds - 1);
        this.syncStateInterest();
        this.ensureTimers();
    }

    /**
     * Acquires the event-driven cargo interest for one holder (reference
     * counted, like the anim/state interests). No `requestSnapshot` inside:
     * the inventory arrives by `Vehicle.Cargo` push when the game activates
     * the interest, so a hold alone costs nothing.
     */
    holdCargo(): void {
        if (this.destroyed) {
            return;
        }
        this.ensureOptionsSync();
        this.cargoHolds += 1;
        if (this.cargoHolds === 1 && !this.cargoRelease) {
            this.cargoRelease = window.TacPhone.interests.acquire(CARGO_INTEREST);
        }
    }

    /** Releases one hold of the cargo interest; the last release withdraws it. */
    releaseCargo(): void {
        this.cargoHolds = Math.max(0, this.cargoHolds - 1);
        if (this.cargoHolds === 0 && this.cargoRelease) {
            this.cargoRelease();
            this.cargoRelease = null;
        }
    }

    /**
     * Acquires the 5 Hz sling interest for one holder (reference counted,
     * like the other interests). No `requestSnapshot` inside: the game never
     * carries sling data in a GetVehicle reply, and the first push arrives
     * within one scan (200 ms) of the activation. No eco gating either: the
     * section only exists while the hook window is open, so 5 Hz is the only
     * rate.
     */
    holdSling(): void {
        if (this.destroyed) {
            return;
        }
        this.ensureOptionsSync();
        this.slingHolds += 1;
        if (this.slingHolds === 1 && !this.slingRelease) {
            this.slingRelease = window.TacPhone.interests.acquire(SLING_INTEREST);
        }
        this.ensureTimers();
    }

    /** Releases one hold of the sling interest; the last release withdraws it. */
    releaseSling(): void {
        this.slingHolds = Math.max(0, this.slingHolds - 1);
        if (this.slingHolds === 0 && this.slingRelease) {
            this.slingRelease();
            this.slingRelease = null;
        }
        this.ensureTimers();
    }

    private currentUpdateRateIsEco(): boolean {
        try {
            return window.TacPhone.options.get<unknown>(VEHICLE_APP, 'updateRate') === 'eco';
        } catch {
            return false;
        }
    }

    private syncStateInterest(): void {
        const want = this.stateHolds > 0 && !this.currentUpdateRateIsEco();
        if (want && !this.stateRelease) {
            this.stateRelease = window.TacPhone.interests.acquire(STATE_INTEREST);
        } else if (!want && this.stateRelease) {
            this.stateRelease();
            this.stateRelease = null;
        }
    }

    private ensureOptionsSync(): void {
        if (this.optionsUnsub || this.destroyed) {
            return;
        }
        this.optionsUnsub = window.TacPhone.options.onDidChange((change) => {
            if (change.app === VEHICLE_APP) {
                this.syncStateInterest();
            }
        });
    }

    private requestSnapshot(): void {
        const requestId = ++this.identityRevision;
        window.TacPhone.networking
            .Request({ a: VEHICLE_APP, c: 'GetVehicle' })
            .then((reply: object) => {
                // A newer Vehicle.Changed or a newer GetVehicle request wins.
                // Telemetry pushes alone must not drop this reply: they do not
                // change the identity this reply was read against.
                if (this.destroyed || this.identityRevision !== requestId) {
                    return;
                }
                this.applyGetVehicle(reply);
            })
            .catch((error) => {
                console.warn('Vehicle: GetVehicle failed', error);
                this.scheduleSnapshotRetry();
            });
    }

    /** One delayed retry after a failed GetVehicle; stops once identity arrives. */
    private scheduleSnapshotRetry(): void {
        if (this.destroyed || this.snapshotRetry !== null) {
            return;
        }
        this.snapshotRetry = setTimeout(() => {
            this.snapshotRetry = null;
            // Retry while in a vehicle whose identity has not arrived, or when
            // no identity was ever established (the first request failed in a
            // vehicle). A positively on-foot player is never retried.
            if (!this.destroyed && this.snapshot.capabilities === undefined
                && (this.snapshot.inVehicle || !this.identityEstablished)) {
                this.requestSnapshot();
            }
        }, SNAPSHOT_RETRY_MS);
    }

    // -- game pushes ---------------------------------------------------------

    /**
     * Handles one routed game push: `Vehicle.Anim`, `Vehicle.State`,
     * `Vehicle.Changed`, `Vehicle.Crew`, `Vehicle.Cargo`, `Vehicle.Sling`
     * or `Vehicle.Airdrop`. Unknown commands are ignored.
     */
    applyPush(command: string, payload: unknown): void {
        if (this.destroyed) {
            return;
        }
        switch (command) {
            case 'Vehicle.Anim': {
                const anim = sanitizeAnim(payload);
                if (!anim) {
                    return;
                }
                // A push that was already in flight when the player dismounted
                // (or switched seat out of the driver's) must not repopulate
                // the cleared snapshot with stale telemetry.
                if (!this.snapshot.inVehicle || !this.snapshot.isDriver) {
                    return;
                }
                // New snapshot object: the React Compiler memoizes renders on
                // object identity, and the panels cache reads on the snapshot
                // reference - in-place mutation would never invalidate them.
                const next = { ...this.snapshot, anim };
                if (anim.crew) {
                    next.crew = anim.crew;
                }
                this.snapshot = next;
                this.lastAnimAtMs = Date.now();
                // Clear a pending control only when this sample confirms the
                // requested state; a pre-command sample must not snap the
                // tile back. After PENDING_TIMEOUT_MS a silently ignored
                // command stops looking pending as well.
                for (const action of Object.keys(this.pendingControls) as VehicleControlAction[]) {
                    const pending = this.pendingControls[action];
                    const since = this.pendingSince[action] ?? 0;
                    if (pending === confirmedState(next, action)) {
                        delete this.pendingControls[action];
                        delete this.pendingSince[action];
                    } else if (Date.now() - since > PENDING_TIMEOUT_MS) {
                        // The game accepted the request but the state never
                        // changed (unsupported action / silent no-op). Stop
                        // showing "pending"; the tile falls back to the
                        // confirmed state.
                        delete this.pendingControls[action];
                        delete this.pendingSince[action];
                    }
                }
                this.scheduleNotify();
                break;
            }
            case 'Vehicle.State': {
                const state = sanitizeState(payload);
                if (!state) {
                    return;
                }
                // Same guard as Vehicle.Anim: no stream data on foot or for a
                // passenger, whose streams are driver-gated in the game.
                if (!this.snapshot.inVehicle || !this.snapshot.isDriver) {
                    return;
                }
                this.snapshot = { ...this.snapshot, state };
                this.stream.push(state);
                this.derivatives.push(state);
                // State-only wake: the HUD draws from its own rAF loop and
                // external subscribers get it, but the control panel does
                // not display any 20 Hz field (O2).
                this.scheduleNotify(false);
                break;
            }
            case 'Vehicle.Changed': {
                if (!isRecord(payload)) {
                    return;
                }
                this.identityEstablished = true;
                const inVehicle = payload.inVehicle === true;
                const capabilities = inVehicle ? sanitizeCapabilities(payload.capabilities) : null;
                // Identity moved: any in-flight GetVehicle reply is now stale.
                this.identityRevision += 1;
                // A seat switch inside the same vehicle keeps the live
                // telemetry; only a real vehicle change resets it (a full
                // reset here would flash NO DATA for a moment).
                const nextVehicle = readString(payload.vehicle);
                const sameVehicle = inVehicle
                    && this.snapshot.inVehicle
                    && nextVehicle !== ''
                    && nextVehicle === this.snapshot.vehicle;
                // A real vehicle change (or dismount) resets cargo, the
                // airdrop state and the sling sample; a seat switch inside
                // the same vehicle keeps all of them, like the live
                // telemetry above.
                this.snapshot = {
                    inVehicle,
                    isDriver: payload.isDriver === true,
                    vehicle: nextVehicle,
                    capabilities: capabilities ?? undefined,
                    crew: sanitizeCrew(payload.crew) ?? [],
                    anim: sameVehicle ? this.snapshot.anim : undefined,
                    state: sameVehicle ? this.snapshot.state : undefined,
                    cargo: sameVehicle ? this.snapshot.cargo : undefined,
                    airdrop: sameVehicle ? this.snapshot.airdrop : undefined,
                    sling: sameVehicle ? this.snapshot.sling : undefined,
                };
                if (!sameVehicle) {
                    this.stream.reset();
                    this.derivatives.reset();
                    this.lastAnimAtMs = null;
                    this.lastSlingAtMs = null;
                    this.clearAirdropBackup();
                }
                this.gate.reset();
                this.pendingControls = {};
                this.pendingSince = {};
                this.scheduleNotify();
                break;
            }
            case 'Vehicle.Crew': {
                if (!isRecord(payload)) {
                    return;
                }
                // A push in flight at dismount must not repopulate the
                // cleared on-foot snapshot. No driver gate here, unlike the
                // other telemetry: the game pushes the crew to every
                // occupant (the 0.5 Hz poll in fnc_pushAnim), so a
                // passenger's list must still update.
                if (!this.snapshot.inVehicle) {
                    return;
                }
                const crew = sanitizeCrew(payload.crew);
                if (!crew) {
                    return;
                }
                this.snapshot = { ...this.snapshot, crew };
                this.scheduleNotify();
                break;
            }
            case 'Vehicle.Cargo': {
                const cargo = sanitizeCargo(payload);
                if (!cargo) {
                    return;
                }
                // Same driver gate as the other telemetry: a push in flight
                // at dismount (or when the interest is released) must not
                // repopulate the cleared snapshot. The game pushes cargo to
                // the driver only (fnc_pushCargo), like the anim payload.
                if (!this.snapshot.inVehicle || !this.snapshot.isDriver) {
                    return;
                }
                // Self-heal: an in-progress drop whose item is no longer in
                // the inventory means the drop happened and its
                // confirmation push was lost - clear the state (and the
                // backup timer) instead of leaving the buttons locked.
                const healed = selfHeal(this.snapshot.airdrop,
                    cargo.items.map((entry) => entry.id), Date.now());
                if (healed === null && this.snapshot.airdrop !== undefined) {
                    this.clearAirdropBackup();
                }
                this.snapshot = {
                    ...this.snapshot,
                    cargo,
                    airdrop: healed === null ? undefined : healed,
                };
                this.scheduleNotify();
                break;
            }
            case 'Vehicle.Airdrop': {
                const fields = sanitizeAirdropPush(payload);
                if (!fields) {
                    return;
                }
                const current = this.snapshot.airdrop;
                const sameItem = current !== undefined && current.item === fields.item;
                let airdrop: AirdropState;
                if (fields.state === 'inProgress') {
                    // Keep the start stamp of an in-progress drop for the
                    // same item, so repeat pushes (and reply-then-push
                    // orderings) keep the web countdown/fill continuous.
                    const startedAtMs = current !== undefined && isActive(current) && sameItem
                        ? current.startedAtMs
                        : Date.now();
                    airdrop = { ...fields, startedAtMs };
                } else if (current !== undefined && isActive(current) && sameItem) {
                    // Route the terminal push through the state machine, so
                    // the terminal state carries the active drop's duration
                    // and start stamp (and the frozen fill percentage).
                    airdrop = fields.state === 'dropped'
                        ? finishAirdrop(current, Date.now())
                        : cancelAirdrop(current, fields.error, Date.now());
                } else {
                    // A terminal push without a matching in-progress state
                    // (the inProgress push was lost): apply it as-is with a
                    // fresh stamp and no duration.
                    airdrop = { ...fields, startedAtMs: Date.now() };
                }
                this.snapshot = { ...this.snapshot, airdrop };
                if (fields.state === 'inProgress') {
                    this.scheduleAirdropBackup(airdrop);
                } else {
                    this.clearAirdropBackup();
                }
                this.scheduleNotify();
                break;
            }
            case 'Vehicle.Sling': {
                const sling = sanitizeSling(payload);
                if (!sling) {
                    return;
                }
                // Same driver gate as the other telemetry: a push that was in
                // flight when the player dismounted (or left the driver's
                // seat) must not repopulate the cleared snapshot.
                if (!this.snapshot.inVehicle || !this.snapshot.isDriver) {
                    return;
                }
                this.snapshot = { ...this.snapshot, sling };
                this.lastSlingAtMs = Date.now();
                this.scheduleNotify();
                break;
            }
            default:
                break;
        }
    }

    private applyGetVehicle(reply: object): void {
        if (this.destroyed || !isRecord(reply)) {
            return;
        }
        this.identityEstablished = true;
        const inVehicle = reply.inVehicle === true;
        const capabilities = inVehicle ? sanitizeCapabilities(reply.capabilities) : null;
        // Telemetry that arrived while the request was in flight is newer than
        // the reply's copy: keep it, only fill in what the reply carries.
        const replyVehicle = readString(reply.vehicle);
        const sameVehicle = inVehicle
            && this.snapshot.inVehicle
            && replyVehicle !== ''
            && replyVehicle === this.snapshot.vehicle;
        const snapshot: VehicleSnapshot = {
            inVehicle,
            isDriver: reply.isDriver === true,
            vehicle: replyVehicle,
            capabilities: capabilities ?? undefined,
            crew: sanitizeCrew(reply.crew) ?? [],
            // Same rule as cargo/airdrop: the live sample survives only a
            // reply for the same vehicle. A cross-vehicle reply read after
            // the player changed vehicles must not fill the new snapshot
            // with the previous vehicle's telemetry (stale instruments, and
            // an open HUD interpolating the previous attitude, until the
            // new vehicle's first pushes land).
            anim: sameVehicle ? this.snapshot.anim : undefined,
            state: sameVehicle ? this.snapshot.state : undefined,
            // Same rule as anim/state: a reply for the same vehicle must not
            // wipe the live cargo push (the interest is still held and the
            // game will not re-push it) or a running airdrop.
            cargo: sameVehicle ? this.snapshot.cargo : undefined,
            airdrop: sameVehicle ? this.snapshot.airdrop : undefined,
        };
        if (!sameVehicle) {
            this.clearAirdropBackup();
            // A new identity (vehicle change or dismount): drop the previous
            // vehicle's anim stamp, like the Vehicle.Changed handler; a
            // reply that carries an anim re-stamps it below.
            this.lastAnimAtMs = null;
        }
        if (inVehicle) {
            if (!snapshot.anim) {
                const anim = sanitizeAnim(reply.anim);
                if (anim) {
                    snapshot.anim = anim;
                    this.lastAnimAtMs = Date.now();
                }
            }
            if (!snapshot.state) {
                const state = sanitizeState(reply.state);
                if (state) {
                    snapshot.state = state;
                }
            }
        }
        // The reply never carries sling data (unlike anim/state above): a
        // reply for the same vehicle must not keep a sample the wiped
        // snapshot no longer holds. The next push (200 ms) re-stamps it.
        this.lastSlingAtMs = null;
        const hadLiveState = sameVehicle && this.snapshot.state !== undefined;
        this.snapshot = snapshot;
        if (!hadLiveState) {
            // A same-vehicle reply over a live stream keeps the history (the
            // preserved sample is already in the buffer); every other reply
            // resets it and seeds from the reply's own state sample, so a
            // cross-vehicle reply never leaves the previous vehicle's 20 Hz
            // history in the buffer.
            this.stream.reset();
            this.derivatives.reset();
            if (inVehicle && snapshot.state) {
                this.stream.push(snapshot.state);
                this.derivatives.push(snapshot.state);
            }
        }
        this.gate.reset();
        this.pendingControls = {};
        this.pendingSince = {};
        this.scheduleNotify();
    }

    // -- reads ---------------------------------------------------------------

    /** The current vehicle snapshot (a new object on every change). */
    getSnapshot(notifyTick?: number): VehicleSnapshot {
        // `notifyTick` is intentionally unused by the module: the panels pass
        // their notify tick so the React Compiler's memo cache re-reads the
        // module on every notification. Without a tracked argument the call
        // result is cached forever and the panel freezes on its first render.
        void notifyTick;
        return this.snapshot;
    }

    /** Interpolated state sample at a mission-time playhead (seconds). */
    sampleState(playheadSec: number): StatePayload | null {
        return this.stream.sampleAt(playheadSec);
    }

    /** True while the last anim push is older than STALE_MS (or never arrived). */
    isStale(notifyTick?: number): boolean {
        void notifyTick;
        return this.lastAnimAtMs === null || Date.now() - this.lastAnimAtMs > STALE_MS;
    }

    /** True while the last anim push is older than NO_DATA_MS (or never arrived). */
    isNoData(notifyTick?: number): boolean {
        void notifyTick;
        return this.lastAnimAtMs === null || Date.now() - this.lastAnimAtMs > NO_DATA_MS;
    }

    /**
     * True while the last `Vehicle.Sling` push is older than 1 s (or never
     * arrived). Deliberately independent of the anim stream: the sling scope
     * dims on its own clock so a healthy anim sample cannot hide a dead scan.
     */
    isSlingStale(notifyTick?: number): boolean {
        void notifyTick;
        return this.lastSlingAtMs === null || Date.now() - this.lastSlingAtMs > SLING_STALE_MS;
    }

    /** Age of the newest state sample in ms, Infinity when the buffer is empty. */
    stateAgeMs(): number {
        return this.stream.ageMs();
    }

    /** True while the 20 Hz state stream is older than STALE_MS. */
    isStateStale(notifyTick?: number): boolean {
        // Tracked argument only: see isStale.
        void notifyTick;
        return this.stream.isStale();
    }

    /** True while the 20 Hz state stream is older than NO_DATA_MS. */
    isStateNoData(notifyTick?: number): boolean {
        // Tracked argument only: see isNoData.
        void notifyTick;
        return this.stream.isNoData();
    }

    /**
     * Vertical speed in m/s (positive up) derived from the state altitude
     * history; null while the history is too short.
     */
    vsValue(): number | null {
        return this.derivatives.vs();
    }

    /**
     * Load factor in g derived from the state velocity history; null while the
     * history is too short or the velocity/up data is missing.
     */
    gValue(): number | null {
        return this.derivatives.g();
    }

    /**
     * Controls that went out but the next 5 Hz anim sample has not confirmed
     * yet; the UI shows these as pending, never flipped.
     */
    getPendingControls(notifyTick?: number): Readonly<Partial<Record<VehicleControlAction, boolean>>> {
        void notifyTick;
        return this.pendingControls;
    }

    // -- controls ------------------------------------------------------------

    /**
     * Sends one `Do` command. The gate runs against the last snapshot first
     * (capability, vehicle netId, repeat, rate); the request is only sent
     * when every check passes. Resolves with the normalized reply - the
     * switch stays "pending" in the UI until the next 5 Hz sample confirms.
     */
    async requestControl(
        action: VehicleControlAction,
        state: boolean,
    ): Promise<ControlResult> {
        const snapshot = this.snapshot;
        const base: ControlResult = { ok: false, action, state };

        if (!snapshot.inVehicle || !snapshot.isDriver) {
            return { ...base, error: 'not driver' };
        }
        if (!snapshot.capabilities || snapshot.vehicle === '') {
            return { ...base, error: 'no vehicle' };
        }

        const now = Date.now();
        const decision = this.gate.check(
            action,
            state,
            snapshot.capabilities,
            confirmedState(snapshot, action),
            now,
        );
        if (!decision.allowed) {
            return { ...base, error: decision.reason ?? 'blocked' };
        }

        this.gate.recordRequest(action, now);
        this.pendingControls = { ...this.pendingControls, [action]: state };
        this.pendingSince = { ...this.pendingSince, [action]: now };
        this.scheduleNotify();

        let reply: object;
        try {
            reply = await window.TacPhone.networking.Request({
                a: VEHICLE_APP,
                c: 'Do',
                action,
                state,
                vehicle: snapshot.vehicle,
            });
        } catch (error) {
            console.warn('Vehicle: Do request failed', error);
            delete this.pendingControls[action];
            delete this.pendingSince[action];
            this.scheduleNotify();
            return { ...base, error: 'request failed' };
        }

        const result = normalizeReply(reply, action, state);
        if (result.ok) {
            this.gate.record(action, Date.now());
        } else {
            delete this.pendingControls[action];
            delete this.pendingSince[action];
        }
        this.scheduleNotify();
        return result;
    }

    /**
     * Requests one cargo airdrop (`Do` action `Airdrop`). The local gates run
     * against the last snapshot first (driver, vehicle, item present, no drop
     * in flight, `canAirdrop` from the latest anim sample); the game
     * re-validates the ACE gate expressions and the single-drop guard. On a
     * successful reply the local state is marked inProgress idempotently -
     * the inProgress push is normally first and authoritative, so a
     * push-then-reply or reply-then-push ordering both work. A failed reply
     * leaves the airdrop state untouched and resolves with the game error.
     */
    async requestAirdrop(itemId: string): Promise<AirdropResult> {
        const snapshot = this.snapshot;
        const base: AirdropResult = { ok: false, cargo: itemId };

        if (!snapshot.inVehicle || !snapshot.isDriver) {
            return { ...base, error: 'not driver' };
        }
        if (!snapshot.capabilities || snapshot.vehicle === '') {
            return { ...base, error: 'no vehicle' };
        }
        const cargo = snapshot.cargo;
        if (!cargo || !cargo.items.some((entry) => entry.id === itemId)) {
            return { ...base, error: 'unknown item' };
        }
        if (isActive(snapshot.airdrop)) {
            return { ...base, error: 'airdrop in progress' };
        }
        const anim = snapshot.anim;
        if (anim?.canAirdrop !== true || anim.airdropReason !== undefined) {
            return { ...base, error: 'airdrop unavailable' };
        }

        let reply: object;
        try {
            reply = await window.TacPhone.networking.Request({
                a: VEHICLE_APP,
                c: 'Do',
                action: 'Airdrop',
                state: true,
                vehicle: snapshot.vehicle,
                cargo: itemId,
            });
        } catch (error) {
            console.warn('Vehicle: Airdrop request failed', error);
            return { ...base, error: 'request failed' };
        }

        const record = isRecord(reply) ? reply : {};
        if (record.ok !== true) {
            const error = typeof record.error === 'string' && record.error.length > 0
                ? record.error
                : 'unknown';
            return { ...base, error };
        }

        // Idempotent start: a push that already moved the state to
        // inProgress for this item is authoritative (kept, with its start
        // stamp and duration); only otherwise does the reply start it.
        const current = this.snapshot.airdrop;
        if (current === undefined || current.state !== 'inProgress' || current.item !== itemId) {
            const replyDuration = readFiniteNumber(record.duration);
            const started = startAirdrop(itemId, replyDuration, Date.now());
            this.snapshot = { ...this.snapshot, airdrop: started };
            this.scheduleAirdropBackup(started);
        }
        this.scheduleNotify();
        return { ok: true, cargo: itemId };
    }

    // -- subscriptions and services -------------------------------------------

    /**
     * Subscribes to every snapshot/staleness change, including the 20 Hz
     * `Vehicle.State` stream. This is the inter-app channel: external
     * `onDidChange` consumers expect the complete picture. Notifications
     * are coalesced to at most one per 16 ms.
     */
    subscribe(listener: () => void): () => void {
        return this.store.subscribeToSnapshot(listener);
    }

    /**
     * Subscribes the in-app control panel: everything `subscribe` receives
     * except `Vehicle.State` pushes. The panel displays no 20 Hz field, so
     * the state stream would only cost it 20 re-renders per second while
     * the HUD is mounted; the 5 Hz anim stream it does display still wakes
     * it.
     */
    subscribePanel(listener: () => void): () => void {
        return this.panelStore.subscribeToSnapshot(listener);
    }

    /**
     * Registers the `vehicle` inter-app service on the given panel instance.
     * Returns the unregister function; call it on unmount.
     */
    registerService(panel: PanelInstance): () => void {
        const api: VehicleApi = {
            getSnapshot: () => this.getSnapshot(),
            getCapabilities: () => this.snapshot.capabilities,
            getCargo: () => this.snapshot.cargo,
            setControl: (action, state) => this.requestControl(action, state),
            airdropCargo: (itemId) => this.requestAirdrop(itemId),
            openHud: () => this.openHud(),
            onDidChange: (listener) => this.subscribe(listener),
        };
        return window.TacPhone.interApp.register(panel, {
            service: VEHICLE_SERVICE,
            version: VEHICLE_SERVICE_VERSION,
            api,
        });
    }

    /** Opens the Air HUD panel as a floating popup. */
    openHud(): void {
        window.TacPhone.panels.open(VEHICLE_HUD_PANEL_ID, { placement: 'float' });
    }

    // -- airdrop backup timer ---------------------------------------------------

    /**
     * Arms the backup timer for an in-progress drop: after
     * `duration + grace` without a terminal push the web force-cancels the
     * drop with error 'not confirmed' (the in-game bar is the authority, but
     * a lost push must never leave the buttons locked). Re-arming replaces
     * the previous timer.
     */
    private scheduleAirdropBackup(state: AirdropState): void {
        this.clearAirdropBackup();
        const delayMs = (state.duration ?? 0) * 1000 + AIRDROP_BACKUP_GRACE_MS;
        this.airdropBackup = setTimeout(() => {
            this.airdropBackup = null;
            if (this.destroyed) {
                return;
            }
            // Only a drop that is still in progress for the same item
            // times out; a newer push already resolved it.
            const current = this.snapshot.airdrop;
            if (current === undefined || current.state !== 'inProgress' || current.item !== state.item) {
                return;
            }
            const forced = forceUnconfirmed(current, Date.now());
            if (!forced) {
                return;
            }
            this.snapshot = { ...this.snapshot, airdrop: forced };
            this.scheduleNotify();
        }, delayMs);
    }

    /** Disarms the airdrop backup timer (terminal push, vehicle change, destroy). */
    private clearAirdropBackup(): void {
        if (this.airdropBackup !== null) {
            clearTimeout(this.airdropBackup);
            this.airdropBackup = null;
        }
    }

    // -- teardown --------------------------------------------------------------

    /** Stops interests, timers and subscriptions; the module is unusable after. */
    destroy(): void {
        if (this.destroyed) {
            return;
        }
        this.destroyed = true;
        if (this.animRelease) {
            this.animRelease();
            this.animRelease = null;
        }
        if (this.stateRelease) {
            this.stateRelease();
            this.stateRelease = null;
        }
        this.cargoHolds = 0;
        if (this.cargoRelease) {
            this.cargoRelease();
            this.cargoRelease = null;
        }
        this.slingHolds = 0;
        if (this.slingRelease) {
            this.slingRelease();
            this.slingRelease = null;
        }
        this.lastSlingAtMs = null;
        this.prevSlingStale = null;
        this.clearAirdropBackup();
        if (this.stalenessTimer !== null) {
            clearInterval(this.stalenessTimer);
            this.stalenessTimer = null;
        }
        if (this.optionsUnsub) {
            this.optionsUnsub();
            this.optionsUnsub = null;
        }
        if (this.notifyTimer !== null) {
            clearTimeout(this.notifyTimer);
            this.notifyTimer = null;
        }
        if (this.snapshotRetry !== null) {
            clearTimeout(this.snapshotRetry);
            this.snapshotRetry = null;
        }
        this.notifyScheduled = false;
        this.notifyPanelPending = true;
        // The external stores own their listener sets; with `destroyed` set
        // above no further commit ever reaches them.
        this.stream.reset();
        this.derivatives.reset();
        this.gate.reset();
        this.pendingControls = {};
        this.pendingSince = {};
    }

    // -- internals --------------------------------------------------------------

    private scheduleNotify(wakePanel = true): void {
        if (this.destroyed) {
            return;
        }
        if (this.notifyScheduled) {
            // A flush is already pending; a full wake subsumes a
            // state-only one scheduled earlier in the same window.
            if (wakePanel) {
                this.notifyPanelPending = true;
            }
            return;
        }
        this.notifyScheduled = true;
        this.notifyPanelPending = wakePanel;
        const flush = (): void => {
            this.notifyScheduled = false;
            this.notifyTimer = null;
            const wakePanel = this.notifyPanelPending;
            this.notifyPanelPending = true;
            if (this.destroyed) {
                return;
            }
            // Committing the current snapshot wakes every subscriber of the
            // channel; the coalescing above bounds the cadence.
            this.store.commit(() => this.snapshot);
            if (wakePanel) {
                this.panelStore.commit(() => this.snapshot);
            }
        };
        // Deliberately a timeout, never requestAnimationFrame: rAF is not
        // guaranteed to run in every host (backgrounded browser tabs pause
        // it), which would strand a pushed Vehicle.Changed on the old seat
        // state. 16 ms coalesces pushes within one frame, as rAF did.
        this.notifyTimer = setTimeout(flush, NOTIFY_DELAY_MS);
    }

    /**
     * Watches the anim and sling staleness thresholds and notifies on a flip.
     * The sling interest keeps the watcher alive even without an anim/state
     * hold: the sling scope is the only consumer in that configuration.
     */
    private ensureTimers(): void {
        const active = !this.destroyed
            && (this.animHolds > 0 || this.stateHolds > 0 || this.slingHolds > 0);
        if (active && this.stalenessTimer === null) {
            this.prevStale = this.isStale();
            this.prevNoData = this.isNoData();
            this.prevSlingStale = this.isSlingStale();
            this.stalenessTimer = setInterval(() => {
                const stale = this.isStale();
                const noData = this.isNoData();
                const slingStale = this.isSlingStale();
                if (stale !== this.prevStale || noData !== this.prevNoData
                    || slingStale !== this.prevSlingStale) {
                    this.prevStale = stale;
                    this.prevNoData = noData;
                    this.prevSlingStale = slingStale;
                    this.scheduleNotify();
                }
            }, 250);
        } else if (!active && this.stalenessTimer !== null) {
            clearInterval(this.stalenessTimer);
            this.stalenessTimer = null;
        }
    }
}

/** The page-wide singleton shared by the app's panels and inter-app service. */
export const vehicleModule = new VehicleModule();
