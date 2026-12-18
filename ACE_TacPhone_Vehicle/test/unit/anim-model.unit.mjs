/**
 * Unit tests for the anim payload mapping (`animModel.ts`).
 *
 * `buildPanelModel` is the pure hop between one `Vehicle.Anim` payload and
 * the control panel: an instrument shows only when its key arrived as a
 * finite number, and a switch state is set only when the payload carries a
 * correctly typed value for it - an absent key leaves the tile hidden rather
 * than faking a state. The WheelsBrake mapping is the regression: the tile
 * existed and the gate allowed it, but the payload key was never mapped, so
 * the tile could not follow the game's brake flag.
 */

import { assert, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { buildPanelModel } from '../../src/animModel.ts';

export const name = 'anim-model';
export const description = 'buildPanelModel: instrument visibility, switch-state mapping (WheelsBrake regression), damage chips';

export async function run() {
    // 1. WheelsBrake regression: the boolean payload key maps to the
    //    WheelsBrake switch state in both directions; an absent or wrongly
    //    typed key sets no state (the tile stays hidden, never faked).
    equal(
        buildPanelModel({ wheelsBrake: true }).controlStates.WheelsBrake,
        true,
        'wheelsBrake true maps to the WheelsBrake switch state',
    );
    equal(
        buildPanelModel({ wheelsBrake: false }).controlStates.WheelsBrake,
        false,
        'wheelsBrake false maps to the WheelsBrake switch state',
    );
    assert(
        !('WheelsBrake' in buildPanelModel({}).controlStates),
        'an absent wheelsBrake key sets no state',
    );
    assert(
        !('WheelsBrake' in buildPanelModel({ wheelsBrake: 'true' }).controlStates),
        'a non-boolean wheelsBrake sets no state',
    );

    // 2. The other switch mappings keep their shapes: booleans pass through,
    //    the gear phase is thresholded, the Hook follows the sling payload.
    {
        const model = buildPanelModel({
            engineOn: true,
            lightOn: false,
            collisionLight: true,
            autoHover: false,
            activeSensors: true,
            gear: 0.7,
            slingLoaded: '123',
        });
        equal(model.controlStates.Engine, true, 'engineOn maps through');
        equal(model.controlStates.Light, false, 'lightOn maps through');
        equal(model.controlStates.CollisionLight, true, 'collisionLight maps through');
        equal(model.controlStates.AutoHover, false, 'autoHover maps through');
        equal(model.controlStates.ActiveSensors, true, 'activeSensors maps through');
        equal(model.controlStates.Gear, true, 'a gear phase >= 0.5 is down');
        equal(model.controlStates.Hook, true, 'a non-empty slingLoaded sets the Hook');
        equal(buildPanelModel({ gear: 0.2 }).controlStates.Gear, false, 'a gear phase < 0.5 is not down');
        assert(
            !('Hook' in buildPanelModel({ slingLoaded: '' }).controlStates),
            'an empty slingLoaded sets no Hook',
        );
    }

    // 3. Instruments: a finite number shows with its value; anything else is
    //    hidden with a null value (never a fake zero).
    {
        const model = buildPanelModel({ fuel: 0.5, rpm: Number.NaN });
        const fuel = model.instruments.find((instrument) => instrument.key === 'fuel');
        const rpm = model.instruments.find((instrument) => instrument.key === 'rpm');
        equal(fuel.visible, true, 'a finite instrument is visible');
        equal(fuel.value, 0.5, 'the visible instrument carries its payload value');
        equal(rpm.visible, false, 'a NaN instrument is hidden');
        equal(rpm.value, null, 'a hidden instrument carries no value');
    }

    // 4. No payload at all: nothing is set, everything is hidden, no chips.
    {
        const model = buildPanelModel(undefined);
        equal(Object.keys(model.controlStates).length, 0, 'an absent payload sets no switch states');
        assert(
            model.instruments.every((instrument) => !instrument.visible && instrument.value === null),
            'an absent payload hides every instrument',
        );
        equal(model.chips.rotorDamage, false, 'an absent payload reports no rotor damage');
        equal(model.chips.tailRotorDamage, false, 'an absent payload reports no tail rotor damage');
        equal(
            buildPanelModel({ rotorDamage: true, tailRotorDamage: true }).chips.rotorDamage,
            true,
            'a true rotorDamage key lights the chip',
        );
    }
}