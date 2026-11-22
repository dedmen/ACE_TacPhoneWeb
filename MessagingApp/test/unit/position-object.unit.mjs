/**
 * Unit tests for the `map.position` chat object and the composer pick flow
 * (`MessagingApp/src/positionObject.ts`).
 *
 * Game-free: `window.TacPhone` is stubbed for the duration of `run()` and
 * restored in `finally`, so importing this module never depends on a browser
 * or on the game.
 *
 * The object carries a position plus a stored preview and deliberately NO
 * `action`: the route action is only granted while a GPS panel is mounted,
 * which is when the Map app registers its renderer with an `activate()`.
 */

import {
    deepEqual,
    equal,
    isString,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    MAP_APP_NAME,
    POSITION_ICON,
    POSITION_OBJECT_KIND,
    POSITION_OBJECT_VERSION,
    buildPositionChatObject,
    formatPosition,
    isMapAppAvailable,
    pickMapPosition,
} from '../../src/positionObject.ts';

export const name = 'position-object';
export const description = 'map.position chat object: builder, formatter, pick flow';

/** Installs a minimal `window.TacPhone` stub; the fake map api is injected. */
function installStub({ mapApi, mapPanelCount = 1 } = {}) {
    const hadWindow = 'window' in globalThis;
    const previousWindow = globalThis.window;

    const calls = { list: [], resolve: [], pick: [] };

    globalThis.window = {
        TacPhone: {
            localization: { t: (key, ...args) => args.length > 0 ? `${key}:${args.join(',')}` : key },
            theme: { palette: () => ({ accent: '#0f6e56' }) },
            apps: { knownApps: new Map([[MAP_APP_NAME, { name: MAP_APP_NAME }]]) },
            interApp: {
                list: (service) => {
                    calls.list.push(service);
                    return service === 'map' ? Array.from({ length: mapPanelCount }, () => ({})) : [];
                },
                resolveAsync: async (target) => {
                    calls.resolve.push(target);
                    return mapApi === undefined ? undefined : { api: mapApi };
                },
            },
        },
    };

    return {
        calls,
        restore: () => {
            if (hadWindow) globalThis.window = previousWindow;
            else delete globalThis.window;
        },
    };
}

/** A fake Map-panel service answering one pick, the way `MapApi` does. */
function fakeMapApi(result, optionsSeen = []) {
    return {
        pickPosition: async (options) => {
            optionsSeen.push(options);
            return result;
        },
    };
}

export async function run() {
    // 1. Contract constants and the card text formatter.
    equal(POSITION_OBJECT_KIND, 'map.position', 'the chat object kind is the documented one');
    equal(POSITION_OBJECT_VERSION, 1, 'the chat object version is the documented one');
    equal(formatPosition([1234.4, 5678.6]), '1234 5679', 'the card text rounds to whole metres');
    // Math.round rounds halves toward +Infinity: -12.5 -> -12.
    equal(formatPosition([-12.5, 0.4]), '-12 0', 'negative and sub-metre coordinates round');
    ok(isString(POSITION_ICON) && POSITION_ICON.startsWith('data:image/svg+xml'), 'the icon is a self-contained data URL');

    // 2. The builder produces the stored shape: data plus preview, no action.
    {
        const stub = installStub();
        try {
            const object = buildPositionChatObject([1234.4, 5678.6]);

            equal(object.kind, 'map.position', 'the object kind');
            equal(object.version, 1, 'the object version');
            deepEqual(object.data, { position: [1234.4, 5678.6] }, 'the payload keeps the exact picked position');
            deepEqual(Object.keys(object).sort(), ['data', 'kind', 'preview', 'version'], 'the object has no action and no extra keys');
            equal(object.preview.title, '1234 5679', 'the preview title is the rounded position');
            equal(object.preview.subtitle, 'STR_ACE_Tacphone_Map_Position_ObjectSubtitle', 'the preview subtitle comes from the stringtable');
            equal(object.preview.icon, POSITION_ICON, 'the preview keeps the crosshair icon');
            equal(object.preview.color, '#0f6e56', 'the preview keeps the sender accent');
        } finally {
            stub.restore();
        }
    }

    // 3. The Map app gate: available only while the Map app is known.
    {
        const stub = installStub();
        try {
            equal(isMapAppAvailable(), true, 'the stub page knows the Map app');
        } finally {
            stub.restore();
        }

        const hadWindow = 'window' in globalThis;
        const previousWindow = globalThis.window;
        globalThis.window = { TacPhone: { apps: { knownApps: new Map() } } };
        try {
            equal(isMapAppAvailable(), false, 'without the Map app the gate is closed');
        } finally {
            if (hadWindow) globalThis.window = previousWindow;
            else delete globalThis.window;
        }
    }

    // 4. The pick flow: a mounted panel is reused, the picked position resolves.
    {
        const seen = [];
        const stub = installStub({ mapApi: fakeMapApi({ kind: 'position', position: [10.2, 20.8] }, seen) });
        try {
            const picked = await pickMapPosition();

            deepEqual(picked, [10.2, 20.8], 'the pick resolves the world position');
            equal(stub.calls.list.length, 1, 'the flow checks for a mounted map panel');
            equal(stub.calls.list[0], 'map', 'it lists the map service');
            deepEqual(stub.calls.resolve, [{ service: 'map' }], 'a mounted panel is routed to without opening a new one');
            deepEqual(seen, [{ allowMarkers: true }], 'markers are allowed so a marker tap resolves its position');
        } finally {
            stub.restore();
        }
    }

    // 5. No panel mounted: a Map panel is opened on demand.
    {
        const stub = installStub({ mapApi: fakeMapApi(null), mapPanelCount: 0 });
        try {
            const picked = await pickMapPosition();

            equal(picked, null, 'a cancelled pick resolves null');
            deepEqual(
                stub.calls.resolve,
                [{ service: 'map', panelId: 'ACE_TacPhone_Map', openIfMissing: true }],
                'without a panel a Map panel is opened for the pick',
            );
        } finally {
            stub.restore();
        }
    }

    // 6. A marker pick resolves the marker position.
    {
        const stub = installStub({
            mapApi: fakeMapApi({ kind: 'marker', marker: 'flag_NATO', name: '_USER_DEFINED', position: [31, 42] }),
        });
        try {
            const picked = await pickMapPosition();
            deepEqual(picked, [31, 42], 'a marker tap stores the marker position');
        } finally {
            stub.restore();
        }
    }

    // 7. The Map app missing the pick API rejects, so the composer can report it.
    {
        const stub = installStub({ mapApi: {} });
        try {
            let rejected = false;

            try {
                await pickMapPosition();
            } catch (error) {
                rejected = true;
                ok(String(error?.message ?? error).includes('pickPosition'), 'the rejection names the missing method');
            }

            ok(rejected, 'a provider without pickPosition rejects');
        } finally {
            stub.restore();
        }
    }

    // 8. The resolution itself failing (no provider ever registers) also rejects.
    {
        const stub = installStub({ mapApi: undefined, mapPanelCount: 0 });
        try {
            let rejected = false;

            try {
                await pickMapPosition();
            } catch (error) {
                rejected = true;
                ok(String(error?.message ?? error).includes('pickPosition'), 'the rejection names the missing method');
            }

            ok(rejected, 'an unresolved map service rejects');
        } finally {
            stub.restore();
        }
    }
}
