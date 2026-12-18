/**
 * Vehicle service API for inter-app communication.
 *
 * This is the app's public type surface and the entry point of
 * `tacphone-build bundle-api-types`, which emits a self-contained
 * `dist/ace_tacphone_vehicle.d.ts` from it. Keep it free of host imports.
 *
 * Other apps can read the current vehicle state and drive the same controls
 * the driver sees; the SQF handler re-validates driver, capability and vehicle
 * netId for every command, so a stale or external caller is rejected there.
 *
 * The 5 Hz anim mentions in the method docs mirror ANIM_UPDATE_INTERVAL in
 * apps/vehicle/script_component.hpp; the anchor note is in streamBuffer.ts.
 */

import type {
    AirdropResult,
    CargoPayload,
    ControlResult,
    VehicleCapabilities,
    VehicleControlAction,
    VehicleSnapshot,
} from './types';

/** Stable, lowercase inter-app service name. */
export const VEHICLE_SERVICE = 'vehicle';

/**
 * Major version of the service. v2 adds `getCargo()` and `airdropCargo()`;
 * no in-repo consumer pins v1 and an unversioned `resolveAsync` takes the
 * highest registered version, so the bump is a safe extension.
 */
export const VEHICLE_SERVICE_VERSION = 2;

export interface VehicleApi {
    /**
     * The current vehicle snapshot. Always defined: before any reply (and
     * on foot) it is `{ inVehicle: false, isDriver: false, vehicle: '',
     * capabilities: undefined, crew: [], anim: undefined, state: undefined }`.
     * Use `getCapabilities()` (still `undefined` on foot) to detect a real
     * vehicle.
     */
    getSnapshot(): VehicleSnapshot;
    /** Capabilities of the current vehicle, or undefined on foot / before first reply. */
    getCapabilities(): VehicleCapabilities | undefined;
    /**
     * The current ACE cargo inventory from the latest `Vehicle.Cargo` push
     * (event-driven, not the 5 Hz stream); undefined until a push arrived.
     */
    getCargo(): CargoPayload | undefined;
    /**
     * Runs one control command (gated like the panel's own buttons) and
     * resolves with the game's reply. State is not flipped optimistically;
     * the next 5 Hz anim sample confirms it.
     */
    setControl(action: VehicleControlAction, state: boolean): Promise<ControlResult>;
    /**
     * Requests one cargo airdrop (aircraft with cargo only; the driver gate,
     * single-drop guard and the ACE gate expressions re-run game-side).
     * Resolves with the game's reply; on success the drop is already
     * in progress in game.
     */
    airdropCargo(itemId: string): Promise<AirdropResult>;
    /** Opens the Air HUD panel as a floating popup. */
    openHud(): void;
    /** Subscribes to snapshot/staleness changes. Returns the unsubscribe function. */
    onDidChange(listener: () => void): () => void;
}
