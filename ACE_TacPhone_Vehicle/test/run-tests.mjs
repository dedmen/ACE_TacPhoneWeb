#!/usr/bin/env node
/**
 * Runtime tests for the TacPhone Vehicle app (ACE_TacPhone_Vehicle).
 *
 * Usage (from `websource`, with Arma and the TacPhone web host running):
 *
 *   node ACE_TacPhone_Vehicle/test/run-tests.mjs
 *   node ACE_TacPhone_Vehicle/test/run-tests.mjs --list
 *   node ACE_TacPhone_Vehicle/test/run-tests.mjs --scenario vehicle-anim-stream
 *
 * The scenarios talk to the game over the real WebSocket protocol
 * (the `ACE_TacPhone_Vehicle` app name) and never import app or SQF source.
 *
 * Each seat-dependent scenario first prepares its own scene with the
 * debug-only `Debug.PrepareVehicle` request: the game spawns a test helicopter
 * on a landing strip (resolved from CfgWorlds, not from whatever ground is
 * near the player - a hillside pad destroys it) and seats the player plus an
 * AI copilot in the requested seat. Scenarios skip when that request is
 * unavailable (release build or debug disabled).
 *
 *   - vehicle-on-foot       On foot: GetVehicle reports inVehicle:false; a
 *                           real dismount pushes Vehicle.Changed (on foot).
 *   - vehicle-driver        The boarding pushes Vehicle.Changed (driver) and
 *                           GetVehicle carries capabilities and crew.
 *   - vehicle-nondriver     The boarding pushes Vehicle.Changed (passenger)
 *                           and a Do from the passenger returns "not driver".
 *   - vehicle-engine-toggle A Do Engine/Light flips the field in the next
 *                           Vehicle.Anim (best-effort flipped back).
 *   - vehicle-gear-toggle   On the gear-capable Exile: the anim snapshot
 *                           carries the gear phase and Do Gear round-trips
 *                           it (retract then lower, or the reverse), the
 *                           tile's contract.
 *   - vehicle-anim-stream   Interest.Set starts Vehicle.Anim at ~5 Hz;
 *                           release stops it.
 *   - vehicle-cargo-list    On the cargo-capable Exile: the cargo interest
 *                           pushes the inventory; Debug.AddCargo loads a crate
 *                           and the next Vehicle.Cargo push carries it (id,
 *                           name, size).
 *   - vehicle-airdrop-gate  On the cargo-capable Exile: on the ground a Do
 *                           Airdrop is rejected "not high enough"; after a
 *                           debug teleport pinned by the hover lock it
 *                           starts (ok + inProgress push), a concurrent drop
 *                           is rejected "airdrop in progress", the drop
 *                           confirms "dropped" and leaves the cargo list,
 *                           and a dismount mid-second-drop cancels it
 *                           ("vehicle changed": no dropped push, the item
 *                           stays in the cargo list).
 *   - vehicle-sling-scope   The heli is teleported to 60 m and pinned there
 *                           by the debug hover lock (Debug.HoverLock — no
 *                           engine start, no free fall to race);
 *                           Debug.SlingScene spawns a quad 12 m behind /
 *                           20 m below, the sling interest streams
 *                           Vehicle.Sling at ~5 Hz, and the Hook refuses
 *                           the out-of-reach quad ("no cargo in range");
 *                           a re-spawn 3 m behind / 6 m below (in reach)
 *                           attaches exactly it, then releases it; release
 *                           stops the stream. A final leg proves the scope
 *                           discipline: a crate 63 m 3D away stays beyond
 *                           the 50 m scan cap and a snake (an engine
 *                           "vehicle") never appears.
 *   - vehicle-debug-info    Debug.VehicleInfo returns the config class
 *                           (debug builds only; skips without it).
 *
 * The opt-in Air HUD tier (a human in a helicopter) is a separate runner:
 * `ACE_TacPhone_Vehicle/test/run-interactive-tests.mjs`. The DOM/canvas tier
 * is `ACE_TacPhone_Vehicle/test/run-browser-tests.mjs`.
 */

import { SkipError, skip } from '../../ACE_TacPhone_Main/test/lib/skip.mjs';
import { ensureLocalCertificate } from '../../ACE_TacPhone_Main/test/lib/certificate.mjs';
import { requireDevServer } from '../../ACE_TacPhone_Main/test/lib/dev-server.mjs';
import { assert, equal, isArray, isObject, matchString } from '../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { DEFAULT_URL, WsClient } from '../../ACE_TacPhone_Main/test/lib/ws-client.mjs';
import {
    armScriptErrorGuard,
    evalInGame,
    finishScriptErrorGuard,
    reportScriptErrors,
} from '../../ACE_TacPhone_Main/test/lib/script-error-guard.mjs';
import { armPlayerGuard, finishPlayerGuard } from '../../ACE_TacPhone_Main/test/lib/player-guard.mjs';
import { indent, sleep } from './lib/test-utils.mjs';

const VEHICLE_APP = 'ACE_TacPhone_Vehicle';
const ANIM_INTEREST = 'ACE_TacPhone_Vehicle.anim';
const CARGO_INTEREST = 'ACE_TacPhone_Vehicle.cargo';
const SLING_INTEREST = 'ACE_TacPhone_Vehicle.sling';
/** Size-1 debug crate: the fast 2.5 s drop of the airdrop scenario. */
const CARGO_TEST_CLASS = 'RoadCone_F';
/** Cargo-capable test helicopter. The default Little Bird has cargo
 *  disabled in ACE's config (`ace_cargo_hasCargo = 0`, space 0); the Exile
 *  carries 8 slots (`Heli_Transport_01_base_F`). */
const CARGO_HELI_CLASS = 'B_Heli_Transport_01_F';
/** Gear-capable test helicopter: the Exile has `gearRetracting = 1`, so the
 *  capability table exposes canGear/hasGear and the tile is rendered. The
 *  MH-9 (the default prepare class) has no gear at all. */
const GEAR_HELI_CLASS = 'B_Heli_Transport_01_F';
/** Sling-capable test helicopter: the Exile can sling-load the scene quad
 *  (live-verified), so the in-reach round trip can assert canLoad true. The
 *  default light heli is not guaranteed to sling-load, which would make the
 *  in-reach leg fail for the wrong reason. */
const SLING_HELI_CLASS = 'B_Heli_Transport_01_F';
/** The scene cargo: a quad bike, NOT the standard cargo crate. The crate
 *  (B_Slingload_01_Cargo_F) fails the Exile's canSlingLoad in the test
 *  mission (live-verified), and a light cargo keeps the scenario
 *  independent of the heli's sling capacity. */
const SLING_CARGO_CLASS = 'B_Quadbike_01_F';
/** Scene altitude in metres ATL. The hover lock pins the heli here for the
 *  whole scenario (Debug.HoverLock); the scene offsets need that exact
 *  stability, and no engine start or re-lifts are required. */
const SLING_SCENE_ALT = 60;
/** Out-of-reach scene offset: 12 m 2D (beyond the 5 m hook reach) and
 *  20 m below the heli reference (~13 m of clearance — above the 10 m
 *  height gate too). The ~13 m clearance keeps the quad listed (below the
 *  belly) through the ~2 s stream window. */
const SLING_FAR_OFFSET = [0, -12, -20];
/** In-reach scene offset: 3 m 2D (within the 5 m hook reach) and 6 m below
 *  the heli reference. The gate measures the cargo's TOP against the heli's
 *  BELLY (fnc_scanSlingTargets), and a quad's origin sits at its wheels with
 *  the body ~1.3 m above, so this lands ~4 m of clearance — inside the 10 m
 *  gate with room to spare. The heli hovers while the quad falls away, so the
 *  canLoad window is the fall from ~4 m past the 10 m gate (~1.1 s).
 *  The old -12 put the quad's top exactly ON the 10 m line (12 - 1.3 - 0.7),
 *  so the window was milliseconds: the scope streamed one canLoad true sample
 *  and the Hook, a round trip later, always found "no cargo in range". */
const SLING_NEAR_OFFSET = [0, -3, -6];
/** Scope-discipline probe (leg 3): a static crate beyond the 50 m 3D scan
 *  cap (60 m 2D, 20 m below -> 63 m 3D). The old 100 m scan listed it; the
 *  capped scan must not. */
const SLING_CAP_CRATE_CLASS = 'B_supplyCrate_F';
const SLING_CAP_CRATE_OFFSET = [0, -60, -20];
/** Scope-discipline probe (leg 3): an animal (an engine "vehicle" that must
 *  never be listed) ~15 m 3D behind/below the heli — well inside the cap. */
const SLING_ANIMAL_CLASS = 'Land_Animal_Snake_01_Snake_F';
const SLING_ANIMAL_OFFSET = [8, -8, -10];

/** Sends one GetVehicle for the test client's player. */
async function getVehicle(client) {
    return client.request('GetVehicle', {}, { app: VEHICLE_APP });
}

/** Acquire/release the 5 Hz anim interest through the main app. */
function setAnimInterest(client, active) {
    return client.request('Interest.Set', { interest: ANIM_INTEREST, active }, { app: 'main' });
}

/** Acquire/release the event-driven cargo interest through the main app. */
function setCargoInterest(client, active) {
    return client.request('Interest.Set', { interest: CARGO_INTEREST, active }, { app: 'main' });
}

/**
 * Force a real cargo-interest activation for this client and return the
 * acquire reply.
 *
 * The Vehicle panel holds the cargo interest by itself (the cargo section is
 * expanded by default, and the driver of a cargo vehicle holds it), and
 * `fnc_interestSet` treats a duplicate set as a no-op that fires *neither*
 * the transition nor the per-client event - so acquiring on top of an
 * existing hold produces no `Vehicle.Cargo` push at all, and the snapshot
 * that did go out was emitted before the scenario could see it. Releasing
 * first makes the next acquire a real activation on either branch (first
 * holder, or a joining client), so the snapshot always has an event to ride.
 */
async function reacquireCargoInterest(client) {
    await setCargoInterest(client, false).catch(() => {});
    return setCargoInterest(client, true);
}

/** Acquire/release the 5 Hz sling interest through the main app. */
function setSlingInterest(client, active) {
    return client.request('Interest.Set', { interest: SLING_INTEREST, active }, { app: 'main' });
}

/**
 * Parks the aircraft on the ground and verifies it landed: the air scenarios
 * end at scene altitude (60 m), and a single best-effort ApplyFlight can fail
 * (request timeout) while the heli is still up - left alone, an engine-off
 * heli is a real fall with the player aboard, and the injuries outlive the
 * player guard. Re-apply the park until GetVehicle reports the aircraft
 * within 2.5 m of the ground, bounded by a deadline.
 */
async function parkOnGround(client, posATL) {
    const started = Date.now();
    for (;;) {
        await client
            .request(
                'Debug.ApplyFlight',
                { pos: [posATL[0], posATL[1], 1], velocity: [0, 0, 0] },
                { app: VEHICLE_APP, timeout: 5000 },
            )
            .catch(() => {});
        const state = await getVehicle(client).catch(() => null);
        if (state && state.inVehicle === false) {
            return; // the airframe is gone (crashed mid-scenario); nothing to park
        }
        const alt = state?.state?.posATL?.[2];
        if (typeof alt === 'number' && alt < 2.5) {
            return;
        }
        if (Date.now() - started > 15000) {
            return; // best effort: the aircraft did not settle; the next scenario re-prepares
        }
        await sleep(250);
    }
}

/**
 * Structural check for a `Vehicle.Cargo` push payload: an items array of
 * {id, name, size} plus finite spaceFree/capacity numbers.
 */
function assertCargoPayload(payload, label) {
    isObject(payload, `${label}: the Vehicle.Cargo push must carry a payload`);
    isArray(payload.items, `${label}: the payload must carry an items array`);
    for (const item of payload.items) {
        isObject(item, `${label}: every cargo item must be an object`);
        assert(
            typeof item.id === 'string' && item.id !== '',
            `${label}: every cargo item must carry a non-empty id`,
        );
        assert(
            typeof item.name === 'string' && item.name !== '',
            `${label}: every cargo item must carry a name`,
        );
        assert(
            typeof item.size === 'number' && Number.isFinite(item.size) && item.size > 0,
            `${label}: every cargo item must carry a positive size`,
        );
        assert(
            typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration >= 0,
            `${label}: every cargo item must carry a paradrop duration`,
        );
    }
    assert(
        typeof payload.spaceFree === 'number' && Number.isFinite(payload.spaceFree) && payload.spaceFree >= 0,
        `${label}: the payload must carry a finite spaceFree`,
    );
    assert(
        typeof payload.capacity === 'number' && Number.isFinite(payload.capacity) && payload.capacity >= 0,
        `${label}: the payload must carry a finite capacity`,
    );
}

/**
 * Structural check for a `Vehicle.Sling` push payload: a finite heading and a
 * targets array of {netId, name, relX, relY, width, length, clearance}.
 */
function assertSlingPayload(payload, label) {
    isObject(payload, `${label}: the Vehicle.Sling push must carry a payload`);
    assert(
        typeof payload.heading === 'number' && Number.isFinite(payload.heading),
        `${label}: the payload must carry a finite heading`,
    );
    isArray(payload.targets, `${label}: the payload must carry a targets array`);
    for (const target of payload.targets) {
        isObject(target, `${label}: every sling target must be an object`);
        assert(
            typeof target.netId === 'string' && target.netId !== '',
            `${label}: every sling target must carry a non-empty netId`,
        );
        assert(
            typeof target.name === 'string' && target.name !== '',
            `${label}: every sling target must carry a name`,
        );
        for (const field of ['relX', 'relY', 'heading', 'clearance']) {
            assert(
                typeof target[field] === 'number' && Number.isFinite(target[field]),
                `${label}: every sling target must carry a finite ${field}`,
            );
        }
        assert(
            typeof target.width === 'number' && Number.isFinite(target.width) && target.width > 0,
            `${label}: every sling target must carry a positive width`,
        );
        assert(
            typeof target.length === 'number' && Number.isFinite(target.length) && target.length > 0,
            `${label}: every sling target must carry a positive length`,
        );
    }
}

/**
 * Spawns the test helicopter and seats the player (plus an AI copilot)
 * through the debug-only request. Returns the prepare reply, or null when the
 * game is not a debug build / debug is disabled, so callers fall back to skip.
 */
async function prepareVehicle(client, seat, vehicleClass) {
    try {
        const reply = await client.request(
            'Debug.PrepareVehicle',
            vehicleClass === undefined ? { seat } : { seat, class: vehicleClass },
            { app: VEHICLE_APP, timeout: 15000 },
        );
        if (reply && reply.ok === true) {
            return reply;
        }
    } catch {
        // No debug prepare available (release build) or the game refused.
    }
    return null;
}

/**
 * Pins (on) or releases (off) the test helicopter in place through the
 * debug-only hover lock: position, zero velocity and level attitude, so the
 * air legs never race the free fall of an engine-off teleport. Returns the
 * reply, or null when the game refuses (release build / not driver for a
 * lock; an unlock never fails).
 */
async function setHoverLock(client, on, extra = {}) {
    try {
        const reply = await client.request(
            'Debug.HoverLock',
            { on, ...extra },
            { app: VEHICLE_APP, timeout: 10000 },
        );
        if (reply && reply.ok === true) {
            return reply;
        }
    } catch {
        // No debug hover lock available or the game refused.
    }
    return null;
}

/**
 * Waits for the Vehicle.Changed push with the given in-vehicle state. This
 * push is the phone UI's source of truth for in-vehicle state, so asserting
 * it tests the UI contract, not just the GetVehicle request/response.
 */
async function expectVehicleChanged(client, inVehicle, isDriver) {
    const push = await client.waitForPush(
        'Vehicle.Changed',
        (payload) =>
            payload && payload.inVehicle === inVehicle && payload.isDriver === isDriver,
        10000,
    );
    isObject(push, 'Vehicle.Changed must carry a payload');
    return push;
}

/**
 * Seats the player back into an existing airframe's driver seat through the
 * debug-only eval bridge and waits for the Vehicle.Changed push that confirms
 * it. The airdrop's cancel leg dismounts mid-flight, and the cargo list is
 * driver-only by design, so its last check (the item survived the cancelled
 * drop) can only be read from a seat. Returns false when the airframe is gone
 * or will not take the player back, so callers can log the check as skipped
 * instead of waiting out a push that has nothing to ride.
 */
async function remountDriver(client, netId) {
    if (typeof netId !== 'string' || netId === '') {
        return false;
    }

    const reply = await evalInGame(
        client,
        `_heli = objectFromNetId "${netId}"; if (!isNull _heli) then { player moveInDriver _heli }; (vehicle player) isEqualTo _heli`,
        5000,
    ).catch(() => null);

    if (reply?.ok !== true || (reply.result !== true && reply.text !== 'true')) {
        return false;
    }

    try {
        await expectVehicleChanged(client, true, true);
        return true;
    } catch {
        return false;
    }
}

const vehicleOnFoot = {
    name: 'vehicle-on-foot',
    kind: 'node',
    description: 'On foot: GetVehicle reports inVehicle:false; a real dismount pushes Vehicle.Changed',
    async run({ client, log }) {
        // If the player was in a vehicle, the prepare's dismount is a real
        // engine event: the on-foot push must reach the client.
        const before = await getVehicle(client);
        isObject(before, 'GetVehicle must return an object');

        const prep = await prepareVehicle(client, 'onfoot');
        if (!prep) {
            skip('Debug.PrepareVehicle is unavailable (release build) or the game refused; cannot prepare the on-foot scene');
        }
        log?.(`Prepared on-foot scene: ${prep.class} parked nearby`);

        if (before.inVehicle === true) {
            await expectVehicleChanged(client, false, false);
            log?.('Vehicle.Changed (on foot) reached the client after the dismount');
        }

        const reply = await getVehicle(client);
        isObject(reply, 'GetVehicle must return an object');

        if (reply.inVehicle === true) {
            skip('the on-foot prepare did not leave the player on foot');
        }

        equal(reply.inVehicle, false, 'on foot GetVehicle.inVehicle must be false');
        equal(reply.isDriver, false, 'on foot GetVehicle.isDriver must be false');
        equal(reply.vehicle, '', 'on foot the vehicle netId must be empty');
        log?.('On foot: the empty-vehicle contract holds');
    },
};

const vehicleDriver = {
    name: 'vehicle-driver',
    kind: 'node',
    description: 'As the driver: the boarding pushes Vehicle.Changed and GetVehicle carries capabilities and crew',
    async run({ client, log }) {
        // A push left over by a previous suite run must not satisfy the wait.
        client.clearPushes(['Vehicle.Changed']);

        const prep = await prepareVehicle(client, 'driver');
        if (!prep) {
            skip('the player is not the driver; the driver checks need the driver seat (debug build required to prepare it)');
        }
        log?.(`Prepared driver scene: ${prep.class}, AI copilot ${prep.copilot || 'n/a'}`);

        await expectVehicleChanged(client, true, true);
        log?.('Vehicle.Changed (driver) reached the client after the boarding');

        const reply = await getVehicle(client);
        isObject(reply, 'GetVehicle must return an object');

        equal(reply.inVehicle, true, 'the driver prepare must seat the player');
        equal(reply.isDriver, true, 'the driver prepare must give the player the driver seat');

        const capabilities = reply.capabilities;
        isObject(capabilities, 'in a vehicle the driver GetVehicle must carry capabilities');
        assert(
            typeof capabilities.class === 'string' && capabilities.class !== '',
            'capabilities.class must be a non-empty config class',
        );
        assert(
            Number.isInteger(capabilities.seats) && capabilities.seats >= 1,
            'capabilities.seats must be an integer of at least 1 (the driver seat)',
        );
        isArray(reply.crew, 'in a vehicle the driver GetVehicle must carry a crew array');
        assert(
            reply.crew.some((member) => member && member.isPlayer === true),
            'the crew must include the player',
        );
        log?.(`Driver: ${capabilities.class} (${capabilities.displayName}), crew of ${reply.crew.length}`);
    },
};

const vehicleNondriver = {
    name: 'vehicle-nondriver',
    kind: 'node',
    description: 'A non-driver passenger: the boarding pushes Vehicle.Changed (not driver) and a Do is rejected',
    async run({ client, log }) {
        // A push left over by a previous suite run must not satisfy the wait.
        client.clearPushes(['Vehicle.Changed']);

        const prep = await prepareVehicle(client, 'gunner');
        if (!prep) {
            skip('the player is not a passenger; the non-driver check needs a passenger seat (debug build required to prepare it)');
        }
        log?.(`Prepared copilot scene: ${prep.class}, AI driving`);

        // The prepare first dismounts (on-foot push), then boards the turret;
        // the predicate picks out the in-vehicle, non-driver push.
        await expectVehicleChanged(client, true, false);
        log?.('Vehicle.Changed (non-driver passenger) reached the client after the boarding');

        const reply = await getVehicle(client);
        isObject(reply, 'GetVehicle must return an object');

        equal(reply.inVehicle, true, 'the copilot prepare must seat the player');
        equal(reply.isDriver, false, 'the copilot prepare must not give the player the driver seat');

        const result = await client.request(
            'Do',
            { action: 'Engine', state: true, vehicle: reply.vehicle },
            { app: VEHICLE_APP },
        );
        isObject(result, 'Do must return an object');
        equal(result.ok, false, 'a non-driver Do must be rejected');
        matchString(
            String(result.error ?? ''),
            /not driver/i,
            'the rejection must explain that the player is not the driver',
        );
    },
};

const vehicleEngineToggle = {
    name: 'vehicle-engine-toggle',
    kind: 'node',
    description: 'A Do Engine/Light flips the field in the next Vehicle.Anim',
    async run({ client, log }) {
        const prep = await prepareVehicle(client, 'driver');
        if (!prep) {
            skip('the player is not the driver; the toggle check needs the driver seat (debug build required to prepare it)');
        }

        const reply = await getVehicle(client);
        isObject(reply, 'GetVehicle must return an object');

        equal(reply.inVehicle, true, 'the driver prepare must seat the player');
        equal(reply.isDriver, true, 'the driver prepare must give the player the driver seat');

        // Prefer Engine (the headline check); fall back to Light when the
        // vehicle reports no engineOn field.
        const anim = reply.anim;
        let action = null;
        let current = null;

        if (anim && typeof anim.engineOn === 'boolean') {
            action = 'Engine';
            current = anim.engineOn;
        } else if (anim && typeof anim.lightOn === 'boolean') {
            action = 'Light';
            current = anim.lightOn;
        }

        if (!action) {
            skip('the vehicle reports no toggleable anim field (engineOn/lightOn); the toggle check needs one');
        }

        const field = action === 'Engine' ? 'engineOn' : 'lightOn';

        try {
            const acquired = await setAnimInterest(client, true);
            equal(acquired?.ok, true, `Interest.Set active=true failed: ${JSON.stringify(acquired)}`);

            const target = !current;
            const result = await client.request(
                'Do',
                { action, state: target, vehicle: reply.vehicle },
                { app: VEHICLE_APP },
            );
            equal(result?.ok, true, `Do ${action} ${target} was rejected: ${JSON.stringify(result)}`);

            const push = await client.waitForPush(
                'Vehicle.Anim',
                (payload) => payload?.[field] === target,
                10000,
            );
            log?.(`${action} confirmed at ${target} in the next Vehicle.Anim (${push && Object.keys(push).length} fields)`);
        } finally {
            // Best effort: flip back the way we found it, then release the interest.
            await client
                .request('Do', { action, state: current, vehicle: reply.vehicle }, { app: VEHICLE_APP, timeout: 5000 })
                .catch(() => {});
            await setAnimInterest(client, false).catch(() => {});
        }
    },
};

const vehicleGearToggle = {
    name: 'vehicle-gear-toggle',
    kind: 'node',
    description: 'On the gear-capable Exile: the anim snapshot carries the gear phase and Do Gear round-trips it, the tile contract',
    async run({ client, log }) {
        const prep = await prepareVehicle(client, 'driver', GEAR_HELI_CLASS);
        if (!prep) {
            skip('the player is not the driver; the gear toggle needs the driver seat (debug build required to prepare it)');
        }

        const reply = await getVehicle(client);
        isObject(reply, 'GetVehicle must return an object');

        equal(reply.inVehicle, true, 'the driver prepare must seat the player');
        equal(reply.isDriver, true, 'the driver prepare must give the player the driver seat');

        if (reply.capabilities?.canGear !== true) {
            skip('the test vehicle reports no gear capability; the gear toggle needs canGear');
        }

        // Regression for the engine-provided gear source: the tile gate
        // (canGear) and the telemetry gate (hasGear) must agree, and the anim
        // snapshot must carry the phase. With hasGear false the field was
        // absent, the tile was blind and every press was a blind "retract".
        equal(
            reply.capabilities?.hasGear,
            true,
            'a gear-capable aircraft must report hasGear (the gear source is engine-provided, not in the config)',
        );

        const anim = reply.anim;
        isObject(anim, 'in a vehicle GetVehicle must carry an anim snapshot');
        assert(
            typeof anim.gear === 'number' && Number.isFinite(anim.gear),
            `the anim snapshot must carry the gear phase (got ${JSON.stringify(anim?.gear)})`,
        );

        // The web tile sends !controlStates.Gear with controlStates.Gear =
        // gear >= 0.5: down (0) -> state true (retract), up (1) -> state
        // false (lower). Wait for the settled extreme: the 5 Hz stream must
        // show the phase fully moved, and the SQF busy gate (retract only
        // when fully down, lower only when fully up) must not reject the
        // opposite Do.
        const waitForPhase = (up) =>
            client.waitForPush(
                'Vehicle.Anim',
                (payload) =>
                    typeof payload?.gear === 'number' &&
                    (up ? payload.gear > 0.99 : payload.gear < 0.01),
                15000,
            );

        const startUp = anim.gear >= 0.5;

        try {
            const acquired = await setAnimInterest(client, true);
            equal(acquired?.ok, true, `Interest.Set active=true failed: ${JSON.stringify(acquired)}`);

            // 1. Flip the gear the way the tile would.
            const first = await client.request(
                'Do',
                { action: 'Gear', state: !startUp, vehicle: reply.vehicle },
                { app: VEHICLE_APP },
            );
            equal(
                first?.ok,
                true,
                `Do Gear ${startUp ? 'lower' : 'retract'} was rejected: ${JSON.stringify(first)}`,
            );
            // The queue may hold pre-Do pushes (gear at its start phase); they
            // must not satisfy the wait for the flip.
            client.clearPushes(['Vehicle.Anim']);
            const flipped = await waitForPhase(!startUp);
            log?.(`Gear ${startUp ? 'lowered' : 'retracted'} (phase ${flipped.gear}) in the Vehicle.Anim stream`);

            // 2. Flip back: the second press must not hit the "gear busy"
            //    gate the way the missing-field bug did.
            const second = await client.request(
                'Do',
                { action: 'Gear', state: startUp, vehicle: reply.vehicle },
                { app: VEHICLE_APP },
            );
            equal(
                second?.ok,
                true,
                `Do Gear ${startUp ? 'retract' : 'lower'} was rejected: ${JSON.stringify(second)}`,
            );
            client.clearPushes(['Vehicle.Anim']);
            const restored = await waitForPhase(startUp);
            log?.(`Gear ${startUp ? 'retracted' : 'lowered'} (phase ${restored.gear}); the round trip ends the way it started`);
        } finally {
            await setAnimInterest(client, false).catch(() => {});
        }
    },
};

const vehicleAnimStream = {
    name: 'vehicle-anim-stream',
    kind: 'node',
    description: 'Interest acquisition streams Vehicle.Anim at ~5 Hz; release stops it',
    async run({ client, log }) {
        const prep = await prepareVehicle(client, 'driver');
        if (!prep) {
            skip('the player is not the driver; the stream check needs the driver seat (debug build required to prepare it)');
        }

        const reply = await getVehicle(client);
        isObject(reply, 'GetVehicle must return an object');

        equal(reply.inVehicle, true, 'the driver prepare must seat the player');
        equal(reply.isDriver, true, 'the driver prepare must give the player the driver seat');

        const WINDOW_MS = 2500;
        const SILENCE_MS = 1200;

        let count = 0;

        try {
            // Acquire inside the try: a reply timeout after the game side
            // already activated the interest must not leak the hold (the
            // finally releases it best-effort).
            const acquired = await setAnimInterest(client, true);
            equal(acquired?.ok, true, `Interest.Set active=true failed: ${JSON.stringify(acquired)}`);

            client.clearPushes(['Vehicle.Anim']);
            const deadline = Date.now() + WINDOW_MS;

            for (;;) {
                const remaining = deadline - Date.now();
                if (remaining <= 0) break;

                try {
                    await client.waitForPush('Vehicle.Anim', undefined, remaining);
                    count += 1;
                } catch {
                    break; // the window elapsed
                }
            }

            assert(
                count >= 3 && count <= 15,
                `Vehicle.Anim streamed ${count} pushes in ${WINDOW_MS} ms (expected ~12 at 5 Hz, bounds 3..15)`,
            );
            log?.(`${count} Vehicle.Anim pushes in ${WINDOW_MS} ms (~${(count / (WINDOW_MS / 1000)).toFixed(1)} Hz)`);
        } finally {
            await setAnimInterest(client, false).catch(() => {});
        }

        // The stream stops when the LAST holder releases. The in-game panel may
        // hold the interest in parallel, so re-read the holders after the
        // release and expect the matching behaviour.
        client.clearPushes(['Vehicle.Anim']);

        const holders = await client
            .request('Debug.GetInterests', {}, { app: 'main' })
            .catch(() => null);
        const stillHeld = Array.isArray(holders?.interests?.[ANIM_INTEREST])
            && holders.interests[ANIM_INTEREST].length > 0;

        if (stillHeld) {
            const still = await client
                .waitForPush('Vehicle.Anim', undefined, 1500)
                .then(() => true)
                .catch(() => false);
            assert(still, 'Vehicle.Anim must keep streaming while another client holds the interest');
            log?.(`Stream continues while ${holders.interests[ANIM_INTEREST].join(', ')} still hold the interest`);
            return;
        }

        // Nobody holds the interest; at most one in-flight push may land.
        let stragglers = 0;
        const silenceDeadline = Date.now() + SILENCE_MS;

        for (;;) {
            const remaining = silenceDeadline - Date.now();
            if (remaining <= 0) break;

            try {
                await client.waitForPush('Vehicle.Anim', undefined, remaining);
                stragglers += 1;
            } catch {
                break; // silence
            }
        }

        assert(
            stragglers <= 1,
            `Vehicle.Anim kept streaming after the interest was released (${stragglers} pushes in ${SILENCE_MS} ms)`,
        );
        log?.(`No Vehicle.Anim (at most ${stragglers} in flight) for ${SILENCE_MS} ms without the interest`);
    },
};

const vehicleCargoList = {
    name: 'vehicle-cargo-list',
    kind: 'node',
    description: 'On the cargo-capable Exile: the cargo interest pushes the inventory; Debug.AddCargo loads a crate and the next Vehicle.Cargo push carries it',
    async run({ client, log }) {
        const prep = await prepareVehicle(client, 'driver', CARGO_HELI_CLASS);
        if (!prep) {
            skip('the player is not the driver; the cargo push needs the driver seat (debug build required to prepare it)');
        }

        const reply = await getVehicle(client);
        isObject(reply, 'GetVehicle must return an object');

        equal(reply.inVehicle, true, 'the driver prepare must seat the player');
        equal(reply.isDriver, true, 'the driver prepare must give the player the driver seat');

        if (reply.capabilities?.hasCargo !== true) {
            skip('the test vehicle reports no cargo inventory; the Vehicle.Cargo push needs hasCargo');
        }

        // The game pushes the current inventory when the interest activates.
        client.clearPushes(['Vehicle.Cargo']);

        let initial;

        try {
            // Acquire inside the try: a reply timeout after the game side
            // already activated the interest must not leak the hold (the
            // finally releases it best-effort).
            const acquired = await reacquireCargoInterest(client);
            equal(acquired?.ok, true, `Interest.Set active=true failed: ${JSON.stringify(acquired)}`);

            initial = await client.waitForPush(
                'Vehicle.Cargo',
                (payload) => payload && Array.isArray(payload.items),
                15000,
            );
            assertCargoPayload(initial, 'the activation snapshot');
            log?.(`Cargo interest activated: ${initial.items.length} item(s), ${initial.spaceFree} free of ${initial.capacity}`);

            const added = await client.request(
                'Debug.AddCargo',
                { class: CARGO_TEST_CLASS },
                { app: VEHICLE_APP, timeout: 10000 },
            );
            if (!added || added.ok !== true) {
                skip(`Debug.AddCargo is unavailable: ${JSON.stringify(added)}`);
            }
            log?.(`Loaded ${added.class} through the cargo addon's own load path`);

            // A concurrent session may load other cargo into the same shared
            // vehicle, so assert on the crate's id, not an exact count.
            const updated = await client.waitForPush(
                'Vehicle.Cargo',
                (payload) => Array.isArray(payload?.items)
                    && payload.items.some((entry) => entry?.id === added.class),
                15000,
            );
            assertCargoPayload(updated, 'the post-load push');

            const addedItem = updated.items.find((entry) => entry.id === added.class);
            log?.(`The cargo push carries the crate: ${addedItem.name} (id ${addedItem.id}, size ${addedItem.size})`);
        } finally {
            await setCargoInterest(client, false).catch(() => {});
        }

        // Event-driven: without a cargo change the push must stay silent. At
        // most one in-flight push may land after the release.
        client.clearPushes(['Vehicle.Cargo']);
        const SILENCE_MS = 1200;
        let stragglers = 0;
        const silenceDeadline = Date.now() + SILENCE_MS;

        for (;;) {
            const remaining = silenceDeadline - Date.now();
            if (remaining <= 0) break;

            try {
                await client.waitForPush('Vehicle.Cargo', undefined, remaining);
                stragglers += 1;
            } catch {
                break; // silence
            }
        }

        assert(
            stragglers <= 1,
            `Vehicle.Cargo kept pushing after the interest was released (${stragglers} pushes in ${SILENCE_MS} ms)`,
        );
        log?.('No further Vehicle.Cargo push without the interest (event-driven)');
    },
};

const vehicleAirdropGate = {
    name: 'vehicle-airdrop-gate',
    kind: 'node',
    description: 'On the cargo-capable Exile: Do Airdrop is rejected on the ground, starts after a hover-locked debug teleport, blocks a concurrent drop, confirms dropped, and a dismount mid-second-drop cancels it (vehicle changed, no dropped, item kept)',
    async run({ client, log }) {
        const prep = await prepareVehicle(client, 'driver', CARGO_HELI_CLASS);
        if (!prep) {
            skip('the player is not the driver; the airdrop gates need the driver seat (debug build required to prepare it)');
        }

        const reply = await getVehicle(client);
        isObject(reply, 'GetVehicle must return an object');

        equal(reply.inVehicle, true, 'the driver prepare must seat the player');
        equal(reply.isDriver, true, 'the driver prepare must give the player the driver seat');

        if (reply.capabilities?.hasCargo !== true) {
            skip('the test vehicle reports no cargo inventory; airdrop needs hasCargo');
        }

        const posATL = reply.state?.posATL;
        if (!Array.isArray(posATL) || posATL.length < 3 || !posATL.every((n) => Number.isFinite(n))) {
            skip('GetVehicle carries no state.posATL; the scenario cannot teleport the aircraft to a drop altitude');
        }

        client.clearPushes(['Vehicle.Cargo', 'Vehicle.Airdrop']);

        try {
            // Acquire inside the try: a reply timeout after the game side
            // already activated the interest must not leak the hold (the
            // finally releases it best-effort).
            const acquired = await reacquireCargoInterest(client);
            equal(acquired?.ok, true, `Interest.Set active=true failed: ${JSON.stringify(acquired)}`);

            const initial = await client.waitForPush(
                'Vehicle.Cargo',
                (payload) => payload && Array.isArray(payload.items),
                15000,
            );

            const added = await client.request(
                'Debug.AddCargo',
                { class: CARGO_TEST_CLASS },
                { app: VEHICLE_APP, timeout: 10000 },
            );
            if (!added || added.ok !== true) {
                skip(`Debug.AddCargo is unavailable: ${JSON.stringify(added)}`);
            }

            // The airdrop target is our crate by id (a concurrent session
            // may load other cargo into the same shared vehicle).
            const withItem = await client.waitForPush(
                'Vehicle.Cargo',
                (payload) => Array.isArray(payload?.items)
                    && payload.items.some((entry) => entry?.id === added.class),
                15000,
            );
            const item = withItem.items.find((entry) => entry.id === added.class);
            log?.(`Airdrop target: ${item.name} (id ${item.id})`);

            // 1. On the ground the altitude gate must reject. (Worlds whose
            //    spawn ground is already above 25 m ASL cannot verify it; the
            //    drop started by such a reply is used as-is below.)
            const doAirdrop = (cargoId = item.id) => client.request(
                'Do',
                { action: 'Airdrop', state: true, vehicle: reply.vehicle, cargo: cargoId },
                { app: VEHICLE_APP },
            );

            let drop = await doAirdrop();
            isObject(drop, 'Do Airdrop must return an object');

            let startedOnGround = false;
            if (drop.ok === true) {
                startedOnGround = true;
                log?.('The spawn ground is above the 25 m gate; the not high enough rejection is not verified here');
            } else {
                equal(drop.error, 'not high enough', 'on the ground the airdrop must be rejected by the altitude gate');
                log?.('On the ground: Do Airdrop rejected "not high enough"');
            }

            // 2. In the air, level and above the gate, the drop starts. The
            //    debug hover lock pins the aircraft at the teleport altitude
            //    (position, zero velocity, level attitude) for the whole
            //    leg, so the bar's per-frame gate (>= 25 m ASL) cannot fail
            //    on a fall; retry higher when a world with elevated ground
            //    still reads as too low. (There is no speed/reverse gate.)
            if (!startedOnGround) {
                let altitude = 120;

                for (let attempt = 1; attempt <= 3 && drop.ok !== true; attempt += 1) {
                    const flight = await client.request(
                        'Debug.ApplyFlight',
                        { pos: [posATL[0], posATL[1], altitude], velocity: [0, 0, 0] },
                        { app: VEHICLE_APP },
                    );
                    assert(
                        flight?.ok === true && flight.applied.includes('pos'),
                        `Debug.ApplyFlight must move the aircraft (got ${JSON.stringify(flight)})`,
                    );
                    const lock = await setHoverLock(client, true, { posATL: [posATL[0], posATL[1], altitude] });
                    if (!lock) {
                        skip('Debug.HoverLock is unavailable; the air leg cannot hold the drop altitude');
                    }
                    await sleep(400);
                    drop = await doAirdrop();
                    log?.(`Airdrop at ${altitude} m ATL (hover-locked): ${drop.ok ? 'started' : drop.error}`);
                    altitude += 50;
                }
            }

            if (drop.ok !== true) {
                skip(`the drop could not be started in the air: ${JSON.stringify(drop)}`);
            }
            equal(drop.cargo, item.id, 'the Do reply must confirm the dropped item id');
            log?.('Do Airdrop accepted in the air');

            // 3. The inProgress push (not interest-gated) carries the duration.
            const inProgress = await client.waitForPush(
                'Vehicle.Airdrop',
                (payload) => payload?.state === 'inProgress' && payload.item === item.id,
                15000,
            );
            assert(
                typeof inProgress.duration === 'number' && Number.isFinite(inProgress.duration) && inProgress.duration > 0,
                `the inProgress push must carry a positive duration (got ${JSON.stringify(inProgress)})`,
            );
            log?.(`inProgress push received (duration ${inProgress.duration} s)`);

            // 4. The single-drop guard: a concurrent drop is rejected.
            const second = await doAirdrop();
            equal(second?.ok, false, 'a second drop while one is in flight must be rejected');
            equal(second?.error, 'airdrop in progress', 'the guard must cite the in-flight drop');
            log?.('Concurrent drop rejected "airdrop in progress"');

            // 5. The in-game progress bar finishes and confirms the drop.
            await client.waitForPush(
                'Vehicle.Airdrop',
                (payload) => payload?.state === 'dropped' && payload.item === item.id,
                (inProgress.duration + 15) * 1000,
            );
            log?.('dropped push received; the in-game bar finished the drop');

            // 6. The cargo push follows: the item left the inventory (the
            //    wait's id-absence predicate is the assert; a concurrent
            //    session's own cargo may change the list length).
            const after = await client.waitForPush(
                'Vehicle.Cargo',
                (payload) => Array.isArray(payload?.items)
                    && !payload.items.some((entry) => entry?.id === item.id),
                15000,
            );
            assertCargoPayload(after, 'the post-drop push');
            log?.('The cargo push no longer lists the dropped item');

            // 7. The cancel leg: a drop in flight does not survive the
            //    dismount. The GetOutMan handler cancels it ("vehicle
            //    changed"), the in-game bar stops through its own condition
            //    (no second cancel push, no dropped), and the item stays in
            //    the cargo list. First bring the heli down to a modest
            //    altitude: the player falls when they leave the aircraft
            //    mid-drop, and the suite's player guard should not have to
            //    absorb a 120 m fall.
            await setHoverLock(client, false);
            const down = await client.request(
                'Debug.ApplyFlight',
                { pos: [posATL[0], posATL[1], 40], velocity: [0, 0, 0] },
                { app: VEHICLE_APP },
            ).catch(() => null);
            const lock2 = await setHoverLock(client, true, { posATL: [posATL[0], posATL[1], 40] });
            if (down?.ok !== true || !lock2) {
                log?.(`Cancel leg skipped: the aircraft could not be re-positioned (${JSON.stringify(down)}, ${JSON.stringify(lock2)})`);
            } else {
                const added2 = await client.request(
                    'Debug.AddCargo',
                    { class: CARGO_TEST_CLASS },
                    { app: VEHICLE_APP, timeout: 10000 },
                );
                if (!added2 || added2.ok !== true) {
                    log?.(`Cancel leg skipped: Debug.AddCargo refused (${JSON.stringify(added2)})`);
                } else {
                    await client.waitForPush(
                        'Vehicle.Cargo',
                        (payload) => Array.isArray(payload?.items)
                            && payload.items.some((entry) => entry?.id === added2.class),
                        15000,
                    );
                    const drop2 = await doAirdrop(added2.class);
                    if (drop2?.ok !== true) {
                        log?.(`Cancel leg skipped: the second drop did not start (elevated ground?): ${JSON.stringify(drop2)}`);
                    } else {
                        const inProgress2 = await client.waitForPush(
                            'Vehicle.Airdrop',
                            (payload) => payload?.state === 'inProgress' && payload?.item === added2.class,
                            15000,
                        );
                        // Dismount mid-drop through the debug eval bridge:
                        // GetOutMan is the "vehicle changed" cancel path.
                        const evalReply = await evalInGame(client, 'player moveOut (vehicle player); true', 5000);
                        if (evalReply?.ok !== true) {
                            skip(`Debug.Eval dismount is unavailable: ${JSON.stringify(evalReply)}`);
                        }
                        await expectVehicleChanged(client, false, false);
                        const cancelled = await client.waitForPush(
                            'Vehicle.Airdrop',
                            (payload) => payload?.state === 'cancelled' && payload?.item === added2.class,
                            10000,
                        );
                        equal(cancelled.error, 'vehicle changed', 'the dismount must cancel the drop as "vehicle changed"');
                        // The bar stops itself: no "dropped" push may follow,
                        // not even after the drop duration has elapsed. The
                        // watch runs under the re-seat below so the airframe
                        // does not spend the whole window in free fall.
                        // waitForPush matches the queued backlog first, and
                        // both drops in this scenario carry the same item id,
                        // so the first drop's "dropped" has to be cleared or
                        // the watch answers from history instead.
                        client.clearPushes(['Vehicle.Airdrop']);
                        // The bar stops itself: no "dropped" push may follow,
                        // not even after the drop duration has elapsed. The
                        // watch starts before the re-seat below so a stray
                        // push cannot slip in while the airframe is re-pinned.
                        // waitForPush matches the queued backlog first, and
                        // both drops in this scenario carry the same item id,
                        // so the first drop's "dropped" has to be cleared or
                        // the watch answers from history instead.
                        const strayWatch = client.waitForPush(
                            'Vehicle.Airdrop',
                            (payload) => payload?.state === 'dropped' && payload?.item === added2.class,
                            (inProgress2.duration + 5) * 1000,
                        ).catch((error) => (error && error.name === 'WsTimeoutError' ? null : Promise.reject(error)));
                        // The item is still in the cargo list, but the cargo
                        // list is driver-only by design and the dismount left
                        // the player on the ground - an activation while on
                        // foot pushes nothing and the wait can only time out.
                        // Seat the player again, and re-pin the airframe right
                        // away: the hover lock ended with the dismount, so the
                        // heli is falling and a wrecked one refuses the seat.
                        const seated = await remountDriver(client, reply.vehicle);
                        if (seated) {
                            await setHoverLock(client, true, { posATL: [posATL[0], posATL[1], 40] });
                        }
                        const stray = await strayWatch;
                        assert(
                            stray === null,
                            `the cancelled drop must never confirm "dropped" (got ${JSON.stringify(stray)})`,
                        );

                        if (!seated) {
                            log?.('Item-kept check skipped: the airframe would not take the player back after the dismount');
                        } else {
                            // Force the snapshot push by re-acquiring the interest.
                            await setCargoInterest(client, false);
                            await setCargoInterest(client, true);
                            const after2 = await client.waitForPush(
                                'Vehicle.Cargo',
                                (payload) => Array.isArray(payload?.items),
                                15000,
                            );
                            assert(
                                after2.items.some((entry) => entry?.id === added2.class),
                                'the cancelled drop must leave the item in the cargo list',
                            );
                            log?.('Dismount mid-drop: cancelled "vehicle changed", no dropped push, item kept');
                        }
                    }
                }
            }
        } finally {
            // Unlock before parking: a pinned heli ignores the park
            // teleports. (After the cancel leg's dismount the lock already
            // ended itself; the unlock is then a no-op.)
            await setHoverLock(client, false);
            // Park the aircraft on the ground and verify it landed: the next
            // scenario's PrepareVehicle dismounts the player, and a mid-air
            // dismount (or a heli left in free fall) is a real fall with the
            // player aboard that wrecks the rest of the suite.
            await parkOnGround(client, posATL);
            await setCargoInterest(client, false).catch(() => {});
        }
    },
};

const vehicleSlingScope = {
    name: 'vehicle-sling-scope',
    kind: 'node',
    description: 'Debug.ApplyFlight lifts the heli to 60 m and a debug hover lock pins it there (position, zero velocity, level attitude) for the whole scenario; Debug.SlingScene spawns a quad below; the sling interest streams Vehicle.Sling at ~5 Hz; the Hook refuses the out-of-reach quad and attaches the in-reach one; release drops it; a 63 m crate and a snake prove the 50 m 3D scan cap and the animal exclusion',
    async run({ client, log }) {
        const prep = await prepareVehicle(client, 'driver', SLING_HELI_CLASS);
        if (!prep) {
            skip('the player is not the driver; the sling scope needs the driver seat (debug build required to prepare it)');
        }

        const reply = await getVehicle(client);
        isObject(reply, 'GetVehicle must return an object');

        equal(reply.inVehicle, true, 'the driver prepare must seat the player');
        equal(reply.isDriver, true, 'the driver prepare must give the player the driver seat');

        // The scene hangs ~15-20 m below the heli, so it needs altitude: on
        // the ground the cargo would be underground (and a cargo taller than
        // the grounded belly is above it, so the scan skips it entirely).
        const posATL = reply.state?.posATL;
        if (!Array.isArray(posATL) || posATL.length < 3 || !posATL.every((n) => Number.isFinite(n))) {
            skip('GetVehicle carries no state.posATL; the scenario cannot lift the heli to a scene altitude');
        }

        // Teleport the heli to the scene altitude, from rest. The hover lock
        // (taken right below) pins it there for the whole scenario: no free
        // fall to race, no engine start, and the Debug.SlingScene offsets
        // below stay exact - the scenario can never end on a crash.
        const lift = () => client.request(
            'Debug.ApplyFlight',
            { pos: [posATL[0], posATL[1], SLING_SCENE_ALT], velocity: [0, 0, 0] },
            { app: VEHICLE_APP },
        );

        // The debug scene spawns the test cargo at an offset from the heli's
        // position; the lock keeps that position exact, so the offsets stay
        // valid for the whole scenario. Both debug requests are
        // debug-build-only: a refused reply falls back to skip. `keep`
        // appends the probe alongside the current scene cargo (leg 3 needs
        // the crate and the snake to coexist with the stream window).
        const spawnScene = (offset, cls = SLING_CARGO_CLASS, keep = false) => client.request(
            'Debug.SlingScene',
            { class: cls, offset, ...(keep ? { keep: true } : {}) },
            { app: VEHICLE_APP, timeout: 10000 },
        );

        const flight = await lift().catch(() => null);
        if (flight?.ok !== true || !flight.applied?.includes('pos')) {
            skip(`Debug.ApplyFlight is unavailable: ${JSON.stringify(flight)}`);
        }

        const lock = await setHoverLock(client, true, { posATL: [posATL[0], posATL[1], SLING_SCENE_ALT] });
        if (!lock) {
            skip('Debug.HoverLock is unavailable; the sling scope needs a pinned heli (debug build required)');
        }
        log?.(`Hover lock engaged at ${SLING_SCENE_ALT} m ATL`);

        let scene;

        try {
            scene = await spawnScene(SLING_FAR_OFFSET);
        } catch {
            skip('Debug.SlingScene timed out; the mission is not a debug build');
        }

        if (!scene || scene.ok !== true) {
            skip(`Debug.SlingScene is unavailable: ${JSON.stringify(scene)}`);
        }
        assert(
            typeof scene.cargo === 'string' && scene.cargo !== '',
            `Debug.SlingScene must carry the spawned cargo netId (got ${JSON.stringify(scene)})`,
        );
        log?.(`Sling scene ready: quad ${scene.cargo} out of hook reach (12 m 2D)`);

        // A fixed window for the 5 Hz rate count; the pinned heli never
        // runs out of scene altitude, so no fall budget bounds it.
        const WINDOW_MS = 1500;
        const SILENCE_MS = 1200;

        let count = 0;
        let last = null;

        try {
            // Acquire inside the try: a reply timeout after the game side
            // already activated the interest must not leak the hold (the
            // finally releases it best-effort).
            const acquired = await setSlingInterest(client, true);
            equal(acquired?.ok, true, `Interest.Set active=true failed: ${JSON.stringify(acquired)}`);

            client.clearPushes(['Vehicle.Sling']);
            const deadline = Date.now() + WINDOW_MS;

            for (;;) {
                const remaining = deadline - Date.now();
                if (remaining <= 0) break;

                try {
                    const push = await client.waitForPush('Vehicle.Sling', undefined, remaining);
                    count += 1;
                    last = push;
                } catch {
                    break; // the window elapsed
                }
            }

            assert(
                count >= 3 && count <= 10,
                `Vehicle.Sling streamed ${count} pushes in ${WINDOW_MS} ms (expected ~7 at 5 Hz, bounds 3..10)`,
            );
            log?.(`${count} Vehicle.Sling pushes in ${WINDOW_MS} ms (~${(count / (WINDOW_MS / 1000)).toFixed(1)} Hz)`);

            assertSlingPayload(last, 'the streamed payload');

            const entry = last.targets.find((target) => target.netId === scene.cargo);
            assert(
                entry !== undefined,
                `the payload must list the scene quad ${scene.cargo} (saw ${last.targets.map((target) => target.netId).join(', ') || 'no targets'})`,
            );
            assert(
                entry.clearance > 0,
                `the scene quad ${scene.cargo} must carry a positive clearance (got ${entry.clearance})`,
            );
            log?.(
                `Quad ${entry.netId}: ${entry.relX.toFixed(1)}/${entry.relY.toFixed(1)} m from the hook, ` +
                `${entry.clearance.toFixed(1)} m clearance`,
            );

            // Out of hook reach: the 12 m 2D distance alone is beyond the
            // 5 m reach (the ~13 m clearance is above the 10 m height gate
            // too); the scan must not mark the quad hookable, and the Hook
            // must refuse it.
            assert(
                entry.canLoad === false,
                `the out-of-reach quad must report canLoad false (12 m 2D / ~13 m clearance; got ${JSON.stringify(entry)})`,
            );
            const refused = await client.request(
                'Do',
                { action: 'Hook', state: true, vehicle: reply.vehicle },
                { app: VEHICLE_APP, timeout: 5000 },
            );
            equal(
                refused?.ok,
                false,
                `Do Hook must refuse the out-of-reach quad: ${JSON.stringify(refused)}`,
            );
            equal(
                refused?.error,
                'no cargo in range',
                `the refusal must say no cargo in range (got ${JSON.stringify(refused)})`,
            );
            log?.('Hook refused the out-of-reach quad (canLoad false, no cargo in range)');

            // 2. In reach: re-spawn the same quad 3 m behind / 6 m below —
            //    within the 5 m 2D reach and the 10 m height gate (~4 m of
            //    clearance). The locked heli holds its exact position, but the
            //    quad is spawned in mid-air and falls away, so the canLoad
            //    window is the ~1.1 s fall from that clearance past the 10 m
            //    gate, and the attach has to be issued inside it.
            let near = null;
            let nearPush = null;
            let attach = null;

            // The window is ~1 s and the Hook is a round trip through the hub,
            // so a loaded machine can still miss it even when the two start
            // together. Retry the spawn+Hook pair instead of failing on one
            // lost race; every attempt re-spawns, so each gets a fresh window.
            for (let attempt = 1; attempt <= 3 && attach?.ok !== true; attempt += 1) {
                near = await spawnScene(SLING_NEAR_OFFSET);
                assert(
                    near?.ok === true && typeof near.cargo === 'string' && near.cargo !== '',
                    `the in-reach Debug.SlingScene failed (attempt ${attempt}): ${JSON.stringify(near)}`,
                );

                client.clearPushes(['Vehicle.Sling']);
                // Start the scope watch and the Hook together: awaiting a
                // hookable sample first would spend the window on the wait.
                // The stream runs at 5 Hz, so a canLoad true sample still
                // arrives inside it and cross-checks the pick.
                const scopeWatch = client.waitForPush(
                    'Vehicle.Sling',
                    (payload) => Array.isArray(payload?.targets)
                        && payload.targets.some((target) => target.netId === near.cargo && target.canLoad === true),
                    5000,
                ).catch(() => null);

                attach = await client.request(
                    'Do',
                    { action: 'Hook', state: true, vehicle: reply.vehicle },
                    { app: VEHICLE_APP, timeout: 5000 },
                );
                nearPush = await scopeWatch;

                if (attach?.ok !== true) {
                    log?.(`Hook missed the ~1 s window on attempt ${attempt} (${attach?.error}); re-spawning`);
                }
            }

            assert(
                nearPush !== null,
                'the scope must stream a canLoad true sample for the in-reach quad inside its ~1 s hookable window',
            );
            const nearEntry = nearPush.targets.find((target) => target.netId === near.cargo);
            assert(
                nearEntry.clearance > 0 && nearEntry.clearance <= 10,
                `the in-reach quad must carry a clearance within the hook reach (got ${nearEntry.clearance})`,
            );
            assert(
                nearEntry.canLoad === true,
                `the in-reach quad must report canLoad true (clearance ${nearEntry.clearance} m, 3 m 2D); got ${JSON.stringify(nearEntry)}`,
            );
            log?.(`In-reach quad ${near.cargo}: ${nearEntry.clearance.toFixed(1)} m clearance, canLoad true`);

            equal(
                attach?.ok,
                true,
                `Do Hook must attach the in-reach quad inside its ~1 s window: ${JSON.stringify(attach)}`,
            );
            equal(
                attach?.cargo,
                near.cargo,
                `Do Hook must pick the in-reach quad (got ${JSON.stringify(attach)})`,
            );

            client.clearPushes(['Vehicle.Sling']);
            const attachedPush = await client.waitForPush(
                'Vehicle.Sling',
                (payload) => payload?.targets?.find((target) => target.netId === near.cargo)?.attached === true,
                10000,
            );
            const attachedEntry = attachedPush.targets.find((target) => target.netId === near.cargo);
            log?.(`Hook attached ${near.cargo} (clearance ${attachedEntry.clearance.toFixed(1)} m)`);

            const release = await client.request(
                'Do',
                { action: 'Hook', state: false, vehicle: reply.vehicle },
                { app: VEHICLE_APP, timeout: 5000 },
            );
            equal(
                release?.ok,
                true,
                `Do Hook must release the cargo: ${JSON.stringify(release)}`,
            );

            client.clearPushes(['Vehicle.Sling']);
            await client.waitForPush(
                'Vehicle.Sling',
                (payload) => {
                    const target = payload?.targets?.find((t) => t.netId === near.cargo);
                    return target !== undefined && target.attached !== true;
                },
                10000,
            );
            log?.(`Hook released ${near.cargo}`);

            // 3. Scope discipline: the scan is capped at 50 m 3D (the scope
            //    is an aiming aid, not a wide-area radar) and animals never
            //    appear. Spawn a crate 63 m 3D away and a snake ~15 m below
            //    (the lock keeps the offsets exact); the stream must run but
            //    list neither.
            const capCrate = await spawnScene(SLING_CAP_CRATE_OFFSET, SLING_CAP_CRATE_CLASS);
            assert(
                capCrate?.ok === true && typeof capCrate.cargo === 'string' && capCrate.cargo !== '',
                `the beyond-range crate spawn failed: ${JSON.stringify(capCrate)}`,
            );
            const capSnake = await spawnScene(SLING_ANIMAL_OFFSET, SLING_ANIMAL_CLASS, true);
            const snakeSpawned = capSnake?.ok === true
                && typeof capSnake.cargo === 'string'
                && capSnake.cargo !== '';
            if (!snakeSpawned) {
                log?.(`Snake probe unavailable in the mission (skipping the animal assert): ${JSON.stringify(capSnake)}`);
            }

            client.clearPushes(['Vehicle.Sling']);
            const capPushes = [];
            const capDeadline = Date.now() + WINDOW_MS;
            for (;;) {
                const remaining = capDeadline - Date.now();
                if (remaining <= 0) break;
                try {
                    capPushes.push(await client.waitForPush('Vehicle.Sling', undefined, remaining));
                } catch {
                    break; // the window elapsed
                }
            }
            assert(
                capPushes.length >= 3,
                `Vehicle.Sling streamed ${capPushes.length} pushes in the cap window (need >= 3 to trust the absences)`,
            );
            assertSlingPayload(capPushes[capPushes.length - 1], 'the cap-leg payload');
            for (const push of capPushes) {
                assert(
                    !push.targets.some((target) => target.netId === capCrate.cargo),
                    `the crate 63 m 3D away must stay beyond the 50 m scan cap (it was listed)`,
                );
                if (snakeSpawned) {
                    assert(
                        !push.targets.some((target) => target.netId === capSnake.cargo),
                        `the snake must never appear in the scope (animal exclusion)`,
                    );
                }
            }
            log?.(`Cap leg: ${capPushes.length} pushes, nothing beyond 50 m 3D${snakeSpawned ? ', no animal' : ''}`);
        } finally {
            // Unlock before parking: a pinned heli ignores the park
            // teleports and would hold its scene altitude in the air.
            await setHoverLock(client, false);
            // Park the aircraft on the ground and verify it landed: the next
            // scenario's PrepareVehicle dismounts the player, and a mid-air
            // dismount (or a heli left in free fall at 60 m) is a real fall
            // with the player aboard that wrecks the rest of the suite.
            await parkOnGround(client, posATL);
            // Delete all scene cargo (the scene quads and the leg-3 probes):
            // objects left around the pad would pollute later scenarios.
            await client.request(
                'Debug.SlingScene',
                { clear: true },
                { app: VEHICLE_APP, timeout: 5000 },
            ).catch(() => {});
            await setSlingInterest(client, false).catch(() => {});
        }

        // The stream stops when the LAST holder releases. The in-game panel may
        // hold the interest in parallel, so re-read the holders after the
        // release and expect the matching behaviour.
        client.clearPushes(['Vehicle.Sling']);

        const holders = await client
            .request('Debug.GetInterests', {}, { app: 'main' })
            .catch(() => null);
        const stillHeld = Array.isArray(holders?.interests?.[SLING_INTEREST])
            && holders.interests[SLING_INTEREST].length > 0;

        if (stillHeld) {
            const still = await client
                .waitForPush('Vehicle.Sling', undefined, 1500)
                .then(() => true)
                .catch(() => false);
            assert(still, 'Vehicle.Sling must keep streaming while another client holds the interest');
            log?.(`Stream continues while ${holders.interests[SLING_INTEREST].join(', ')} still hold the interest`);
            return;
        }

        // Nobody holds the interest; at most one in-flight push may land.
        let stragglers = 0;
        const silenceDeadline = Date.now() + SILENCE_MS;

        for (;;) {
            const remaining = silenceDeadline - Date.now();
            if (remaining <= 0) break;

            try {
                await client.waitForPush('Vehicle.Sling', undefined, remaining);
                stragglers += 1;
            } catch {
                break; // silence
            }
        }

        assert(
            stragglers <= 1,
            `Vehicle.Sling kept streaming after the interest was released (${stragglers} pushes in ${SILENCE_MS} ms)`,
        );
        log?.(`No Vehicle.Sling (at most ${stragglers} in flight) for ${SILENCE_MS} ms without the interest`);
    },
};

const vehicleDebugInfo = {
    name: 'vehicle-debug-info',
    kind: 'node',
    description: 'Debug.VehicleInfo returns the config class (debug builds only)',
    async run({ client, log }) {
        const prep = await prepareVehicle(client, 'driver');
        if (!prep) {
            skip('Debug.PrepareVehicle is unavailable (release build) or the game refused; cannot prepare the driver scene');
        }

        const reply = await getVehicle(client);
        isObject(reply, 'GetVehicle must return an object');

        if (reply.inVehicle !== true) {
            skip('the driver prepare did not seat the player');
        }

        let info;

        try {
            info = await client.request('Debug.VehicleInfo', {}, { app: VEHICLE_APP, timeout: 5000 });
        } catch {
            skip('Debug.VehicleInfo timed out; the mission is not a debug build');
        }

        if (!info || typeof info !== 'object') {
            skip('Debug.VehicleInfo returned no object (non-debug build?)');
        }
        if (typeof info.error === 'string' && /debug/i.test(info.error)) {
            skip(`Debug.VehicleInfo is not available: ${info.error}`);
        }

        equal(info.ok, true, `Debug.VehicleInfo failed: ${JSON.stringify(info)}`);
        equal(info.inVehicle, true, 'Debug.VehicleInfo.inVehicle must agree with GetVehicle');
        assert(
            typeof info.class === 'string' && info.class !== '',
            'Debug.VehicleInfo.class must be a non-empty config class',
        );

        const capabilities = reply.capabilities;

        if (capabilities && typeof capabilities.class === 'string') {
            equal(info.class, capabilities.class, 'Debug.VehicleInfo.class must match GetVehicle capabilities.class');
        }

        log?.(`Debug: ${info.class} (driver ${info.isDriver === true})`);
    },
};

const ALL_SCENARIOS = [
    vehicleOnFoot,
    vehicleDriver,
    vehicleNondriver,
    vehicleEngineToggle,
    vehicleGearToggle,
    vehicleAnimStream,
    vehicleCargoList,
    vehicleAirdropGate,
    vehicleSlingScope,
    vehicleDebugInfo,
];

function printHelp() {
    console.log(`TacPhone Vehicle runtime tests

Usage:
  node ACE_TacPhone_Vehicle/test/run-tests.mjs [options]

Options:
  --url <url>          Game WebSocket URL (default ${DEFAULT_URL})
  --timeout <ms>       Per request/reply timeout (default 8000)
  --scenario <name>    Run one or more scenarios (repeat or comma-separate)
  --list               List scenario names and exit
  --verbose            Log requests, replies and scenario progress
  --help               Show this help

Prerequisites:
  - Arma 3 is running a mission with the current TacPhone PBO loaded.
  - The TacPhone web host is listening on port 8001.
  - The Node client exports and trusts the local HTTPS certificate automatically
    and prints its PEM path. Set NODE_EXTRA_CA_CERTS only for manual Node runs;
    never disable certificate verification.
  - The seat-dependent scenarios prepare their own scene with the debug-only
    Debug.PrepareVehicle (spawns a test helicopter near the player and seats
    the player plus an AI copilot) and skip when it is unavailable (release
    build or debug disabled).
  - vehicle-debug-info needs a game built with __A3_DEBUG__; it skips cleanly
    without it.
  - The DOM/canvas tier is run-browser-tests.mjs; the opt-in Air HUD tier is
    run-interactive-tests.mjs.`);
}

function parseArgs(argv) {
    const options = {
        url: DEFAULT_URL,
        timeout: 8000,
        scenarios: [],
        list: false,
        verbose: false,
        help: false,
    };

    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];

        const nextValue = () => {
            index += 1;
            if (index >= argv.length) {
                throw new Error(`Missing value after ${argument}`);
            }
            return argv[index];
        };

        if (argument === '--help' || argument === '-h') {
            options.help = true;
        } else if (argument === '--list') {
            options.list = true;
        } else if (argument === '--verbose') {
            options.verbose = true;
        } else if (argument === '--url') {
            options.url = nextValue();
        } else if (argument.startsWith('--url=')) {
            options.url = argument.slice('--url='.length);
        } else if (argument === '--timeout') {
            options.timeout = Number(nextValue());
        } else if (argument.startsWith('--timeout=')) {
            options.timeout = Number(argument.slice('--timeout='.length));
        } else if (argument === '--scenario' || argument === '--only') {
            options.scenarios.push(...nextValue().split(',').map((value) => value.trim()));
        } else if (argument.startsWith('--scenario=')) {
            options.scenarios.push(
                ...argument.slice('--scenario='.length).split(',').map((value) => value.trim()),
            );
        } else {
            throw new Error(`Unknown argument: ${argument}`);
        }
    }

    if (!Number.isFinite(options.timeout) || options.timeout <= 0) {
        throw new Error('--timeout must be a positive number of milliseconds');
    }

    return options;
}

function selectScenarios(requested) {
    if (requested.length === 0) {
        return ALL_SCENARIOS;
    }

    const selected = [];

    for (const requestedName of requested) {
        const match = ALL_SCENARIOS.find(
            (scenario) =>
                scenario.name === requestedName ||
                `${scenario.name}.test.mjs` === requestedName ||
                scenario.name.replaceAll('-', '') === requestedName.replaceAll('-', ''),
        );

        if (!match) {
            throw new Error(
                `Unknown scenario "${requestedName}". Available: ` +
                    ALL_SCENARIOS.map((scenario) => scenario.name).join(', '),
            );
        }

        if (!selected.includes(match)) {
            selected.push(match);
        }
    }

    return selected;
}

function printConnectionHelp(url, error) {
    console.error(`\nCould not connect to ${url}:`);
    console.error(indent(error?.message || String(error)));
    console.error(`
Prerequisites:
  - Arma 3 is running a mission with the current TacPhone PBO loaded.
  - The TacPhone web host is listening on port 8001.
  - The runner exports and trusts the local HTTPS certificate automatically; the
    PEM path is printed at startup (use it for NODE_EXTRA_CA_CERTS on manual runs).`);
}

async function main() {
    let options;

    try {
        options = parseArgs(process.argv.slice(2));
    } catch (error) {
        console.error(error.message);
        printHelp();
        process.exitCode = 2;
        return;
    }

    if (options.help) {
        printHelp();
        return;
    }

    if (options.list) {
        for (const scenario of ALL_SCENARIOS) {
            console.log(`${scenario.name.padEnd(22)} ${scenario.kind.padEnd(8)} ${scenario.description || ''}`);
        }
        return;
    }

    let scenarios;

    try {
        scenarios = selectScenarios(options.scenarios);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 2;
        return;
    }

    console.log(`TacPhone Vehicle runtime tests (Node ${process.version})`);
    console.log(`Game: ${options.url}`);

    const log = options.verbose ? (message) => console.log(`  . ${message}`) : undefined;

    let client;
    let connected = false;
    let scriptErrorGuard;
    let playerGuard;

    try {
        client = new WsClient(options.url, {
            // Vehicle requests use the app name; `main` is only used for probes
            // and interest management.
            app: VEHICLE_APP,
            name: 'vehicle-tests',
            connectTimeout: options.timeout,
            requestTimeout: options.timeout,
            pushTimeout: options.timeout,
            debug: options.verbose,
        });

        await client.open();
        connected = true;

        const info = await client.request('GetGameInfo', {}, { app: 'main', timeout: options.timeout });
        console.log(
            `Game: ${info?.terrainName ?? '?'} / ${info?.missionName ?? '?'} ` +
                `(version ${info?.gameVersion ?? '?'}, debug ${info?.debug === true})`,
        );

        scriptErrorGuard = await armScriptErrorGuard(client, { timeout: options.timeout });
        if (!scriptErrorGuard.armed) {
            console.log(`Script error guard: not armed (${scriptErrorGuard.reason})`);
        }

        playerGuard = await armPlayerGuard(client, { timeout: options.timeout });
        if (!playerGuard.armed) {
            console.log(`Player guard: not armed (${playerGuard.reason})`);
        }

        const results = [];

        for (const scenario of scenarios) {
            const startedAt = Date.now();

            try {
                await scenario.run({
                    client,
                    url: options.url,
                    options,
                    log,
                });
                results.push({ name: scenario.name, status: 'pass' });
                console.log(`PASS ${scenario.name} (${Date.now() - startedAt} ms)`);
            } catch (error) {
                if (error instanceof SkipError) {
                    results.push({ name: scenario.name, status: 'skip', error });
                    console.log(`SKIP ${scenario.name}: ${error.message}`);
                } else {
                    results.push({ name: scenario.name, status: 'fail', error });
                    console.log(`FAIL ${scenario.name} (${Date.now() - startedAt} ms)`);
                    console.error(indent(error?.stack || String(error)));
                }
            }
        }

        const passed = results.filter((result) => result.status === 'pass').length;
        const failed = results.filter((result) => result.status === 'fail').length;
        const skipped = results.filter((result) => result.status === 'skip').length;

        console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped, ${results.length} total`);
        process.exitCode = failed > 0 ? 1 : 0;
    } catch (error) {
        if (!connected && error instanceof SkipError) {
            console.log(`SKIP ${error.message}`);
            process.exitCode = 0;
        } else if (!connected) {
            printConnectionHelp(options.url, error);
            process.exitCode = 1;
        } else {
            console.error('\nSuite setup failed:');
            console.error(indent(error?.stack || String(error)));
            process.exitCode = 1;
        }
    } finally {
        const guardResult = await finishScriptErrorGuard(scriptErrorGuard, { timeout: 5000 });
        await finishPlayerGuard(playerGuard, { timeout: 5000 });
        await client?.close().catch(() => {});

        if (guardResult?.errors?.length) {
            reportScriptErrors(guardResult.errors);
            process.exitCode = 1;
        }
    }
}

await requireDevServer();
await ensureLocalCertificate();
await main();
