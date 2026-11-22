// Debug/test probe for the live UI suite (the `window.__TACPHONE_VEHICLE_TEST__`
// surface, same convention as the Map app's `window.__TACPHONE_MAP_TEST__`).
//
// The Air HUD draws its attitude into a canvas that exposes no DOM, so the
// `HudCanvas` draw loop records every frame it builds here. Scenarios read
// `hud.lastFrame` to assert derived values (pitch, roll, altitudes, AOA) and
// `hud.lastState` for the interpolated sample the frame was built from.

import type { HudFrame, StatePayload } from './types';

/** The recorded HUD probe surface. */
export interface VehicleTestHud {
    /** The newest frame built by the draw loop, null before the first frame. */
    lastFrame: HudFrame | null;
    /** The interpolated state sample the frame was built from. */
    lastState: StatePayload | null;
}

/** The full probe installed on `window`. */
export interface VehicleTestHooks {
    hud: VehicleTestHud;
}

interface WindowWithVehicleHooks extends Window {
    __TACPHONE_VEHICLE_TEST__?: VehicleTestHooks;
}

export const vehicleTestHooks: VehicleTestHooks = {
    hud: { lastFrame: null, lastState: null },
};

/** Installs the probe on `window`; idempotent, StrictMode-safe. */
export function installVehicleTestHooks(): void {
    (window as WindowWithVehicleHooks).__TACPHONE_VEHICLE_TEST__ = vehicleTestHooks;
}
