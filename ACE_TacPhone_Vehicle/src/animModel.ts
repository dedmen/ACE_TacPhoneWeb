// Pure mapping of the 5 Hz `Vehicle.Anim` payload (the rate mirrors
// ANIM_UPDATE_INTERVAL in apps/vehicle/script_component.hpp; the anchor note
// is in streamBuffer.ts) to control panel display values. The panel shows an
// instrument only when its key is present (and finite) in the payload;
// missing animation sources hide the instrument instead of showing a fake
// zero.

import type {
    AnimPayload,
    VehicleControlAction,
} from './types';

/** One instrument row of the control panel. */
export interface PanelInstrument {
    /** Payload key the instrument displays. */
    key: string;
    /** False when the key is absent from the payload; the row is not rendered. */
    visible: boolean;
    /** The 0..1 animation value, or null when not visible. */
    value: number | null;
}

/** Everything the control panel needs, derived from one anim payload. */
export interface PanelModel {
    instruments: PanelInstrument[];
    chips: { rotorDamage: boolean; tailRotorDamage: boolean };
    /** Confirmed switch states from the payload; absent keys are not set. */
    controlStates: Partial<Record<VehicleControlAction, boolean>>;
}

const INSTRUMENT_KEYS = [
    'fuel',
    'rpm',
    'gear',
    'engineTemp',
    'altBaro',
    'altRadar',
    'vertSpeed',
    'speed',
] as const;

type InstrumentKey = (typeof INSTRUMENT_KEYS)[number];

/** Builds the control panel model from the latest anim payload. */
export function buildPanelModel(anim: AnimPayload | undefined): PanelModel {
    const instruments: PanelInstrument[] = INSTRUMENT_KEYS.map((key) => {
        const value = anim?.[key as InstrumentKey];
        const visible = typeof value === 'number' && Number.isFinite(value);
        return { key, visible, value: visible ? value : null };
    });

    const controlStates: Partial<Record<VehicleControlAction, boolean>> = {};
    if (anim) {
        if (typeof anim.engineOn === 'boolean') controlStates.Engine = anim.engineOn;
        if (typeof anim.lightOn === 'boolean') controlStates.Light = anim.lightOn;
        if (typeof anim.collisionLight === 'boolean') controlStates.CollisionLight = anim.collisionLight;
        if (typeof anim.autoHover === 'boolean') controlStates.AutoHover = anim.autoHover;
        if (typeof anim.activeSensors === 'boolean') controlStates.ActiveSensors = anim.activeSensors;
        if (typeof anim.wheelsBrake === 'boolean') controlStates.WheelsBrake = anim.wheelsBrake;
        if (typeof anim.gear === 'number' && Number.isFinite(anim.gear)) {
            controlStates.Gear = anim.gear >= 0.5;
        }
        if (typeof anim.slingLoaded === 'string' && anim.slingLoaded.length > 0) {
            controlStates.Hook = true;
        }
    }

    return {
        instruments,
        chips: {
            rotorDamage: anim?.rotorDamage === true,
            tailRotorDamage: anim?.tailRotorDamage === true,
        },
        controlStates,
    };
}
