/**
 * Unit tests for the sling scope model (`slingModel.ts`).
 *
 * `buildSlingScopeModel` is the pure step between one `Vehicle.Sling` sample
 * and the canvas, so its contracts are testable in isolation. The critical
 * one is the rotation convention: the canvas is rotated so the heli's
 * forward points up (screen -Y), the world frame is X = east, Y = north.
 * These tests pin that with the worked example from the payload contract:
 * heli heading 90 deg (facing east), a target due north (relX 0, relY +50)
 * renders LEFT of screen centre, a target due east (relX +50, relY 0, in
 * front of the heli) renders ABOVE centre. Also covered: the footprint
 * rotation (rotDeg = target heading minus view heading, normalized to
 * (-180, 180]; an omitted target heading degrades to unrotated), the
 * clearance tier boundaries (> 10 ok, 3..10 warn with 3 inclusive,
 * < 3 danger, canLoad false -> 'no'), the hook-pick selection (nearest
 * canLoad, non-attached; attached excluded; all unloadable -> none), the
 * view scaling (40 m vs 50 m view), the hook-reach circle, the ring sets,
 * and the empty flag.
 */

import { assert, deepEqual, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { closeTo } from '../lib/test-utils.mjs';
import {
    HOOK_REACH_M,
    MIN_FOOTPRINT_PX,
    buildSlingScopeModel,
    primaryTarget,
    slingTier,
    worldToScreen,
} from '../../src/slingModel.ts';

export const name = 'sling-model';
export const description = 'rotation convention, clearance tiers, hook-pick selection, view scaling, rings';

/** A 400x400 canvas is the default test view. */
function view(overrides = {}) {
    return { widthPx: 400, heightPx: 400, rangeM: 40, ...overrides };
}

function target(overrides = {}) {
    return {
        netId: 'netId-1',
        name: 'Crate',
        relX: 0,
        relY: 0,
        width: 2,
        length: 2,
        heading: 0,
        clearance: 16.4,
        attached: false,
        canLoad: true,
        ...overrides,
    };
}

function payload(targets, heading = 0) {
    return { heading, targets };
}

export async function run() {
    // 1. The worked example from the contract: heading 90 deg (heli facing
    //    east). Due north renders LEFT, due east (in front) renders ABOVE.
    {
        // At 40 m view on a 400 px canvas the scale is 5 px/m.
        const north = worldToScreen(0, 50, 90, 5);
        closeTo(north.x, -250, 1e-9, 'heading 90: a due-north target renders LEFT of centre');
        closeTo(north.y, 0, 1e-9, 'heading 90: a due-north target sits on the side axis (no vertical offset)');

        const east = worldToScreen(50, 0, 90, 5);
        closeTo(east.x, 0, 1e-9, 'heading 90: a due-east target sits on the forward axis');
        closeTo(east.y, -250, 1e-9, 'heading 90: a due-east (forward) target renders ABOVE centre');
    }

    // 2. Heading 0 (facing north): forward is up, east is right.
    {
        const north = worldToScreen(0, 50, 0, 5);
        closeTo(north.x, 0, 1e-9, 'heading 0: north stays on the forward axis');
        closeTo(north.y, -250, 1e-9, 'heading 0: north (forward) renders above centre');

        const east = worldToScreen(50, 0, 0, 5);
        closeTo(east.x, 250, 1e-9, 'heading 0: east renders to the RIGHT');
        closeTo(east.y, 0, 1e-9, 'heading 0: east sits on the side axis');
    }

    // 3. Heading 180 (facing south): the south is now forward (up).
    {
        const south = worldToScreen(0, -50, 180, 5);
        closeTo(south.y, -250, 1e-9, 'heading 180: a due-south target is forward and renders ABOVE centre');
        closeTo(south.x, 0, 1e-9, 'heading 180: a due-south target stays on the forward axis');
    }

    // 4. Clearance tier boundaries.
    {
        equal(slingTier(target({ clearance: 10.1 })), 'ok', '> 10 m is ok');
        equal(slingTier(target({ clearance: 10 })), 'warn', 'exactly 10 m is warn (ok is strictly above)');
        equal(slingTier(target({ clearance: 7.5 })), 'warn', '3..10 m is warn');
        equal(slingTier(target({ clearance: 3 })), 'warn', 'exactly 3 m is warn (the edge is inclusive)');
        equal(slingTier(target({ clearance: 2.9 })), 'danger', '< 3 m is danger');
        equal(slingTier(target({ clearance: 0 })), 'danger', 'ground level is danger');
        equal(slingTier(target({ canLoad: false })), 'no', 'canLoad false is always no (even with good clearance)');
        equal(slingTier(target({ clearance: undefined })), 'no', 'an omitted clearance cannot be tiered');
    }

    // 5. Hook-pick selection: nearest canLoad, non-attached wins.
    {
        const near = target({ netId: 'near', relX: 0, relY: 10 });
        const far = target({ netId: 'far', relX: 40, relY: 0 });
        const attachedNear = target({ netId: 'attached', relX: 0, relY: 5, attached: true });
        const pick = primaryTarget(payload([far, near, attachedNear]));
        assert(pick !== null, 'a pickable target yields a pick');
        equal(pick.netId, 'near', 'the nearest canLoad non-attached target wins (order in the array does not matter)');

        const attachedOnly = primaryTarget(payload([attachedNear]));
        equal(attachedOnly, null, 'an already-attached target is never the hook pick');

        const none = primaryTarget(payload([
            target({ netId: 'a', canLoad: false }),
            target({ netId: 'b', canLoad: false, relX: 1, relY: 1 }),
            attachedNear,
        ]));
        equal(none, null, 'all-unloadable (plus attached) yields no pick');

        equal(primaryTarget(null), null, 'a null payload yields no pick');
        equal(primaryTarget(undefined), null, 'an absent payload yields no pick');
        equal(primaryTarget(payload([])), null, 'an empty target list yields no pick');
    }

    // 6. The model marks the hook pick and reports its netId.
    {
        const model = buildSlingScopeModel(
            payload([
                target({ netId: 'far', relX: 0, relY: 30 }),
                target({ netId: 'near', relX: 0, relY: 10 }),
            ], 0),
            view(),
        );
        equal(model.primaryNetId, 'near', 'primaryNetId is the nearest canLoad non-attached target');
        deepEqual(
            model.targets.map((entry) => entry.isHookPick),
            [false, true],
            'exactly the primary target carries isHookPick',
        );

        const noneModel = buildSlingScopeModel(payload([target({ canLoad: false })]), view());
        equal(noneModel.primaryNetId, null, 'no pickable target reads a null primaryNetId');
        deepEqual(noneModel.targets.map((entry) => entry.isHookPick), [false], 'no target is a hook pick without a primary');
    }

    // 7. View scaling: the same target at 40 m vs 50 m view sits exactly
    //    50/40 = 1.25x farther from centre in the wider view.
    {
        const at40 = buildSlingScopeModel(payload([target({ relX: 0, relY: 20 })], 0), view({ rangeM: 40 }));
        const at50 = buildSlingScopeModel(payload([target({ relX: 0, relY: 20 })], 0), view({ rangeM: 50 }));
        closeTo(at40.targets[0].y, -100, 1e-9, '40 m view: 20 m ahead sits 100 px above centre (5 px/m)');
        closeTo(at50.targets[0].y, -80, 1e-9, '50 m view: 20 m ahead sits 80 px above centre (4 px/m)');
        closeTo(at40.targets[0].y / at50.targets[0].y, 1.25, 1e-12, 'the 40 m view is 50/40 = 1.25x the 50 m view');
        equal(at40.pxPerM, 5, '40 m view on a 400 px canvas is 5 px/m');
        equal(at50.pxPerM, 4, '50 m view on a 400 px canvas is 4 px/m');
    }

    // 7b. The 20 m close-up view: twice the scale of the 40 m view, so
    //     crowded targets spread out (labels no longer collide).
    {
        const at20 = buildSlingScopeModel(payload([target({ relX: 0, relY: 10 })], 0), view({ rangeM: 20 }));
        const at40 = buildSlingScopeModel(payload([target({ relX: 0, relY: 10 })], 0), view({ rangeM: 40 }));
        closeTo(at20.targets[0].y, -100, 1e-9, '20 m view: 10 m ahead sits 100 px above centre (10 px/m)');
        closeTo(at20.targets[0].y / at40.targets[0].y, 2, 1e-12, 'the 20 m view is 40/20 = 2x the 40 m view');
        equal(at20.pxPerM, 10, '20 m view on a 400 px canvas is 10 px/m');
        equal(at20.rangeM, 20, 'the model reports the 20 m view radius');
    }

    // 7c. The hook-reach circle takes the sample's hookReachM (the game
    //     sends it, mirroring SLING_ATTACH_2D), falls back to HOOK_REACH_M
    //     (5 m) when the sample omits it, and scales with the view like
    //     every other circle on the scope.
    {
        equal(HOOK_REACH_M, 5, 'the hook reach default is 5 m (the game-side SLING_ATTACH_2D)');
        const at20 = buildSlingScopeModel(null, view({ rangeM: 20 }));
        const at40 = buildSlingScopeModel(null, view({ rangeM: 40 }));
        const at50 = buildSlingScopeModel(null, view({ rangeM: 50 }));
        closeTo(at20.hookReachPx, 50, 1e-9, '20 m view: the 5 m reach circle is 50 px (10 px/m)');
        closeTo(at40.hookReachPx, 25, 1e-9, '40 m view: the 5 m reach circle is 25 px (5 px/m)');
        closeTo(at50.hookReachPx, 20, 1e-9, '50 m view: the 5 m reach circle is 20 px (4 px/m)');
        const fromSample = buildSlingScopeModel({ heading: 0, targets: [], hookReachM: 8 }, view({ rangeM: 40 }));
        closeTo(fromSample.hookReachPx, 40, 1e-9, 'a sample hookReachM of 8 m draws the 8 m circle (5 px/m)');
    }

    // 8. Ring sets: every 5 m at 20 m view, every 10 m at 40 m view, every
    //    10 m at 50 m view.
    {
        const at20 = buildSlingScopeModel(null, view({ rangeM: 20 }));
        deepEqual(
            at20.rings.map((ring) => ring.metres),
            [5, 10, 15, 20],
            '20 m view rings every 5 m',
        );
        const at40 = buildSlingScopeModel(null, view({ rangeM: 40 }));
        deepEqual(
            at40.rings.map((ring) => ring.metres),
            [10, 20, 30, 40],
            '40 m view rings every 10 m',
        );
        const at50 = buildSlingScopeModel(null, view({ rangeM: 50 }));
        deepEqual(
            at50.rings.map((ring) => ring.metres),
            [10, 20, 30, 40, 50],
            '50 m view rings every 10 m',
        );
    }

    // 9. Footprint rectangles at true scale, clamped to the minimum.
    {
        const model = buildSlingScopeModel(
            payload([target({ relX: 10, relY: 0, width: 2, length: 1.2 })], 0),
            view(),
        );
        const rect = model.targets[0];
        closeTo(rect.wPx, 10, 1e-9, '2 m wide at 5 px/m is 10 px');
        closeTo(rect.hPx, 6, 1e-9, '1.2 m long at 5 px/m is 6 px');
        closeTo(rect.x, 50, 1e-9, 'the footprint centre sits at 10 m x 5 px/m');

        const tiny = buildSlingScopeModel(payload([target({ relX: 10, relY: 0, width: 0.2, length: 0.2 })], 0), view());
        equal(tiny.targets[0].wPx, MIN_FOOTPRINT_PX, 'a sub-pixel footprint clamps to the minimum width');
        equal(tiny.targets[0].hPx, MIN_FOOTPRINT_PX, 'a sub-pixel footprint clamps to the minimum length');
    }

    // 9b. Footprint rotation: rotDeg is the target's heading minus the view
    //     (heli) heading, normalized to (-180, 180], so the canvas takes the
    //     short way around and the box length axis points where the nose does.
    {
        const cases = [
            [0, 0, 0, 'a target flying with the heli needs no rotation'],
            [0, 90, 90, 'a target pointing to the heli\'s right rotates 90 deg clockwise'],
            [90, 0, -90, 'heli east / target north: the worked example rotates -90 deg'],
            [10, 350, -20, '340 deg of delta wraps to -20 (short way around)'],
            [0, 190, -170, '190 deg of delta wraps to -170'],
        ];
        for (const [viewHeading, targetHeading, expected, message] of cases) {
            const model = buildSlingScopeModel(
                payload([target({ heading: targetHeading })], viewHeading),
                view(),
            );
            closeTo(model.targets[0].rotDeg, expected, 1e-9, message);
        }

        const noHeading = buildSlingScopeModel(
            payload([target({ heading: undefined })], 90),
            view(),
        );
        closeTo(noHeading.targets[0].rotDeg, 0, 1e-9, 'an omitted target heading degrades to unrotated');
    }

    // 10. Label side follows the screen position (farther from centre).
    {
        const model = buildSlingScopeModel(
            payload([
                target({ netId: 'left', relX: -10, relY: 0 }),
                target({ netId: 'right', relX: 10, relY: 0 }),
            ], 0),
            view(),
        );
        equal(model.targets[0].labelSide, 'left', 'a left-of-centre target labels on its left side');
        equal(model.targets[1].labelSide, 'right', 'a right-of-centre target labels on its right side');
    }

    // 11. Empty payload: the empty flag is set and no targets are placed.
    {
        for (const input of [null, payload([])]) {
            const model = buildSlingScopeModel(input, view());
            equal(model.empty, true, 'an empty sample reads empty');
            deepEqual(model.targets, [], 'an empty sample places no targets');
            equal(model.primaryNetId, null, 'an empty sample has no primary');
        }
        const model = buildSlingScopeModel(payload([target()]), view());
        equal(model.empty, false, 'a sample with one target is not empty');
    }

    // 12. headingOverride wins over the sample's heading.
    {
        const model = buildSlingScopeModel(payload([target({ relX: 0, relY: 20 })], 90), view({ headingOverride: 0 }));
        closeTo(model.targets[0].y, -100, 1e-9, 'the override heading (0) renders the target forward, not sideways');
        equal(model.heading, 0, 'the model reports the override heading');
        const fromSample = buildSlingScopeModel(payload([target({ relX: 0, relY: 20 })], 90), view());
        closeTo(fromSample.targets[0].x, -100, 1e-9, 'without an override the sample heading (90) renders the target left');
    }
}
