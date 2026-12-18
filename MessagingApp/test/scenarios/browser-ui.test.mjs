/**
 * Playwright checks for the Messenger UI.
 *
 * Exercises the real user path: open the host page and Map, open Messenger in
 * the second flexlayout tabset, add fake players, create a room, send a message,
 * share a map marker through the Map context menu, then click the marker card
 * and verify that the Map focuses the marker and shows the temporary highlight.
 *
 * Needs a debug game (fake players and debug commands). Run with:
 *
 *   npm run test:messaging-ui -- --slow
 */

import { assert, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    activatePanelTab,
    openAppThroughChooser,
    requestApp,
} from '../../../ACE_TacPhone_Main/test/lib/host-page.mjs';
import {
    createMarker,
    deleteMarker,
    getMapView,
    openMapPage,
    requestMap,
    waitForMapView,
    waitForMapViewDebugState,
    waitForMarkerGone,
    waitForMarkerInLayer,
} from '../../../ACE_TacPhone_Map/test/lib/map-page.mjs';
import { requireEnglishUi } from '../lib/english-ui.mjs';

export const name = 'messenger-ui';
export const kind = 'browser';
export const description = 'Messenger UI: fake players, rooms, messages, marker sharing and map focus';

const MARKER_FOCUS_SIZE = 800;
const MARKER_HIGHLIGHT_PX = 48;
const FLY_TO_MARGIN_PX = 48;

/**
 * The public rooms area is docked at the bottom of the sidebar. Its target
 * must sit fully inside the visible room list pane. Regression: while the
 * section was part of the scroll flow it sat below the fold on an empty
 * list, which forced a permanent scrollbar.
 */
async function assertDockedInList(page, target) {
    const box = await target.boundingBox();
    const pane = await page.getByTestId('messenger-room-list').boundingBox();

    assert(box && pane, 'The public area and the room list need bounding boxes');

    assert(
        box.y >= pane.y - 2 && box.y + box.height <= pane.y + pane.height + 2,
        `The public area should be inside the visible sidebar: ` +
            `area ${box.y}..${box.y + box.height}, pane ${pane.y}..${pane.y + pane.height}`,
    );
}

function near(actual, expected, tolerance, message) {
    assert(
        Math.abs(actual - expected) <= tolerance,
        `${message}\n  expected: ${expected} ± ${tolerance}\n  actual:   ${actual}`,
    );
}

/**
 * Waits until the marker sits at the expected viewport pixels and the Map can
 * actually hit-test it there — the context menu's own hit test, through the
 * debug hook. The pixel mapping alone is not enough: until the marker's icon
 * has loaded and the layer has drawn it, a right-click at the pixel opens
 * nothing. Replaces a fixed sleep, which could land before the feature is
 * drawn and the right-click would open on an empty map.
 */
async function waitForMarkerHitTestable(page, name, expectedPixels, description, timeout = 15000) {
    const startedAt = Date.now();
    let lastProbe = null;

    while (Date.now() - startedAt < timeout) {
        const probe = await page.evaluate(
            ({ markerName, pixels }) => {
                const hook = window.__TACPHONE_MAP_TEST__;
                return {
                    markerPixels: hook?.getMarkerPixels?.(markerName) ?? null,
                    hits: pixels.map((pixel) => hook?.hitTestMarker?.(markerName, pixel) ?? false),
                };
            },
            { markerName: name, pixels: expectedPixels },
        );
        lastProbe = probe;

        const atExpectedPixels = Array.isArray(probe.markerPixels)
            && expectedPixels.every((expected) => (
                probe.markerPixels.some((pixel) => Math.hypot(pixel[0] - expected[0], pixel[1] - expected[1]) <= 2)
            ));

        if (atExpectedPixels && probe.hits.every(Boolean)) {
            return;
        }

        await page.waitForTimeout(50);
    }

    throw new Error(
        `Timed out after ${timeout} ms waiting for ${description} to be hit-testable; ` +
        `last probe: ${JSON.stringify(lastProbe)}`,
    );
}

export async function run({ pageUrl, options, log }) {
    // openMapPage also gives us a fully drawn Map for the marker share.
    const { browser, page, consoleErrors } = await openMapPage({
        pageUrl,
        headed: options?.headed === true,
        slowMo: options?.slow ?? 0,
        log,
    });
    const created = [];

    try {
        // The scenario drives the UI by its English labels; on a non-English
        // page it skips with a clear message instead of selector timeouts.
        await requireEnglishUi(page);

        // ---- open Messenger in the second tabset ------------------------
        await openAppThroughChooser(page, 'Messaging', {
            tileTitle: 'Messenger',
            tabsetIndex: 1,
        });
        await page.getByRole('button', { name: 'New chat' }).first().waitFor({ state: 'visible', timeout: 15000 });
        log?.('Messenger opened through a second tab and the app chooser');

        // Opening the second app can leave the Map tab in the background of its
        // tabset. Select it again so both panels are mounted and visible.
        assert(
            await activatePanelTab(page, 'ACE_TacPhone_Map'),
            'The Map tab is not available after opening Messenger',
        );
        await page.locator('.ol-viewport').first().waitFor({ state: 'visible', timeout: 10000 });

        // ---- fake players through the debug toolbar ---------------------
        const debugButton = page.getByRole('button', { name: 'Messenger debug tools' });
        if (await debugButton.count() > 0) {
            await debugButton.click();
            await page.getByRole('button', { name: 'Add fake players' }).click();
        } else {
            log?.('Debug toolbar is unavailable; adding fake players through the debug request');
            await requestApp(page, 'Messaging', 'Messaging.Debug.AddFakePlayers', { count: 6 });
        }

        await page.waitForFunction(
            () => (window.__messengerStore?.getSnapshot().players.length ?? 0) > 0,
            null,
            { timeout: 15000 },
        );

        const collapseDebug = page.getByRole('button', { name: 'Collapse debug tools' });
        if (await collapseDebug.count() > 0) {
            await collapseDebug.click();
        }

        // ---- create a room through the UI ------------------------------
        const roomName = `TacPhone UI room ${Date.now()}`;
        await page.getByRole('button', { name: 'New chat' }).first().click();
        const createDialog = page.getByRole('dialog', { name: 'New chat' });
        await createDialog.waitFor({ state: 'visible', timeout: 10000 });
        await page.locator('#messenger-room-name').fill(roomName);

        const playerOption = page.getByRole('option', { name: /^Fake Alpha 1\b/ }).first();
        await playerOption.waitFor({ state: 'visible', timeout: 10000 });
        await playerOption.click();
        await createDialog.getByRole('button', { name: 'Create room' }).click();
        await createDialog.waitFor({ state: 'detached', timeout: 15000 });
        await page.getByText(roomName, { exact: true }).first().waitFor({ state: 'visible', timeout: 15000 });
        log?.(`Created room ${roomName}`);

        // ---- send a message through the composer -----------------------
        const messageText = `TacPhone UI message ${Date.now()}`;
        const composer = page.getByRole('textbox', { name: 'Message' });
        await composer.waitFor({ state: 'visible', timeout: 15000 });
        await composer.fill(messageText);
        await page.getByRole('button', { name: 'Send message' }).click();
        await page.getByText(messageText, { exact: true }).first().waitFor({ state: 'visible', timeout: 15000 });
        log?.('Sent a message through the Messenger composer');

        // ---- create a marker at the current Map center -----------------
        const mapView = await getMapView(page);
        assert(mapView, 'The Map view is not ready for the marker share');
        const markerLabel = `TacPhone shared ${Date.now()}`;
        const markerName = await createMarker(page, {
            shape: 'ICON',
            type: 'flag_NATO',
            color: 'ColorRed',
            position: [mapView.x, mapView.y],
            label: markerLabel,
        });
        created.push(markerName);
        await waitForMarkerInLayer(page, markerName);

        const mapViewport = page.locator('.ol-viewport').first();
        const mapBox = await mapViewport.boundingBox();
        assert(mapBox, 'The Map viewport has no layout box');

        // The marker sits at the view centre; wait until the layer maps it
        // there before hit-testing it.
        await waitForMarkerHitTestable(
            page,
            markerName,
            [[mapBox.width / 2, mapBox.height / 2]],
            'the shared marker at the view centre',
        );

        // The marker is at the view center, so the context menu opens there.
        await page.mouse.click(
            mapBox.x + mapBox.width / 2,
            mapBox.y + mapBox.height / 2,
            { button: 'right' },
        );
        const markerMenu = page.getByRole('menu', { name: 'Marker' });
        await markerMenu.waitFor({ state: 'visible', timeout: 10000 });
        await page.getByRole('menuitem', { name: 'Share to Messenger' }).click();

        // ---- share it into the room ------------------------------------
        const shareDialog = page.getByRole('dialog', { name: 'Share to Messenger' });
        await shareDialog.waitFor({ state: 'visible', timeout: 15000 });
        const roomOption = shareDialog.getByRole('option', { name: new RegExp(roomName) });
        await roomOption.waitFor({ state: 'visible', timeout: 10000 });
        await roomOption.click();
        await shareDialog.getByRole('button', { name: 'Share' }).click();
        await shareDialog.waitFor({ state: 'detached', timeout: 15000 });
        log?.('Shared the marker into the room');

        // ---- move the Map away before clicking the card ----------------
        const away = [mapView.x + 3000, mapView.y + 3000];
        await page.evaluate(({ x, y }) => {
            const api = window.TacPhone.interApp.list('map')[0]?.api;
            api.flyTo({ x, y, resolution: 0.2, animate: false });
        }, { x: away[0], y: away[1] });
        await waitForMapView(
            page,
            (view) => Math.hypot(view.x - away[0], view.y - away[1]) < 100 && view.resolution < 0.5,
            'the Map to move away from the marker',
        );

        // ---- click the marker card in the conversation -----------------
        // Scope to the chat pane: the room row preview also contains the shared
        // marker text and would otherwise be matched first.
        const conversation = page.getByRole('region', { name: 'Conversation' });
        const card = conversation.getByRole('button', { name: new RegExp(markerLabel) }).first();
        await card.waitFor({ state: 'visible', timeout: 15000 });
        await card.click();

        // `policy: 'ask'` can show the host panel chooser even with one Map;
        // otherwise the click focuses the marker directly. Race the two
        // outcomes so a late chooser is still picked instead of being missed
        // by a fixed sleep.
        const chooserHeading = page.getByRole('heading', { name: /Choose a panel for/ });
        const chooserDeadline = Date.now() + 10000;

        while ((await chooserHeading.count()) === 0) {
            const view = await getMapView(page);
            if (view && Math.hypot(view.x - mapView.x, view.y - mapView.y) < 1) {
                break;
            }
            if (Date.now() >= chooserDeadline) {
                break;
            }
            await page.waitForTimeout(50);
        }

        if (await chooserHeading.count() > 0) {
            await page.locator('button[title*="ACE_TacPhone_Map ("]').first().click();
            log?.('Picked the Map panel in the target chooser');
        }

        // ---- verify focus, zoom and the temporary highlight -------------
        const focused = await waitForMapView(
            page,
            (view) => Math.hypot(view.x - mapView.x, view.y - mapView.y) < 1,
            'Messenger card click to focus the marker',
            15000,
        );

        const fitWidth = Math.max(1, mapBox.width - FLY_TO_MARGIN_PX * 2);
        const fitHeight = Math.max(1, mapBox.height - FLY_TO_MARGIN_PX * 2);
        const expectedResolution = Math.max(MARKER_FOCUS_SIZE / fitWidth, MARKER_FOCUS_SIZE / fitHeight);
        near(focused.resolution, expectedResolution, expectedResolution * 0.05, 'Messenger focus used the wrong zoom');

        const highlight = await waitForMapViewDebugState(
            page,
            (state) => state.highlight?.active === true,
            'the Messenger focus highlight',
        );
        equal(highlight.highlight.kind, 'box', 'The Messenger focus highlight should be a box');
        assert(highlight.highlight.bbox, 'The Messenger focus highlight has no bbox');
        const highlightHalf = (MARKER_HIGHLIGHT_PX * focused.resolution) / 2;
        near(highlight.highlight.bbox[0], mapView.x - highlightHalf, 1, 'Messenger highlight minX is wrong');
        near(highlight.highlight.bbox[2], mapView.x + highlightHalf, 1, 'Messenger highlight maxX is wrong');
        log?.(`Messenger focused the marker at ${focused.x.toFixed(0)},${focused.y.toFixed(0)}`);

        await waitForMapViewDebugState(
            page,
            (state) => state.highlight === null,
            'the Messenger highlight to disappear',
            6000,
        );

        // ---- deleted marker: the Map provider owns the fallback ---------
        await deleteMarker(page, markerName);
        await waitForMarkerGone(page, markerName);

        await page.evaluate(({ x, y }) => {
            const api = window.TacPhone.interApp.list('map')[0]?.api;
            api.flyTo({ x, y, resolution: 0.2, animate: false });
        }, { x: away[0], y: away[1] });
        await waitForMapView(
            page,
            (view) => Math.hypot(view.x - away[0], view.y - away[1]) < 100,
            'the Map to move away for the deleted-marker check',
        );

        await card.click();
        await waitForMapView(
            page,
            (view) => Math.hypot(view.x - mapView.x, view.y - mapView.y) < 1,
            'the deleted marker fallback position',
        );
        await page.getByText('Marker no longer exists', { exact: true })
            .first()
            .waitFor({ state: 'visible', timeout: 10000 });
        await waitForMapViewDebugState(
            page,
            (state) => state.highlight?.active === true,
            'the deleted-marker highlight',
        );
        log?.('Deleted marker fallback focused its last known position');

        // ---- polyline marker: share and fit its whole bounding box -----
        const polylineView = await getMapView(page);
        assert(polylineView, 'The Map view is not ready for the polyline share');
        const halfX = polylineView.resolution * 180;
        const halfY = polylineView.resolution * 80;
        const polylinePoints = [
            polylineView.x - halfX, polylineView.y - halfY,
            polylineView.x + halfX, polylineView.y + halfY,
        ];
        const polylineLabel = `TacPhone polyline ${Date.now()}`;
        const polylineReply = await requestMap(page, 'CreateMarker', {
            marker: {
                shape: 'POLYLINE',
                position: [polylinePoints[0], polylinePoints[1]],
                polyline: polylinePoints,
                color: 'ColorBlue',
                label: polylineLabel,
            },
        });
        assert(
            typeof polylineReply?.name === 'string' && polylineReply.name !== '',
            'CreateMarker did not return a name for the polyline',
        );
        const polylineName = polylineReply.name;
        created.push(polylineName);
        await waitForMarkerInLayer(page, polylineName);

        const mapBox2 = await page.locator('.ol-viewport').first().boundingBox();
        assert(mapBox2, 'The Map viewport has no layout box for the polyline share');

        // The line runs through the view centre with its endpoints 180/80
        // pixels off it. Wait until the layer hit-tests the line at the
        // centre (the right-click point) and both endpoints sit at those
        // offsets; the offset check is sign-agnostic, because the projection
        // maps world +Y to the top of the viewport.
        await page.waitForFunction(
            ({ name, cx, cy, dx, dy }) => {
                const hook = window.__TACPHONE_MAP_TEST__;
                if (!hook?.hitTestMarker?.(name, [cx, cy])) {
                    return false;
                }

                const pixels = hook.getMarkerPixels?.(name);
                return Array.isArray(pixels) && pixels.length === 2
                    && pixels.every(([px, py]) => (
                        Math.abs(Math.abs(px - cx) - dx) <= 2
                        && Math.abs(Math.abs(py - cy) - dy) <= 2
                    ));
            },
            { name: polylineName, cx: mapBox2.width / 2, cy: mapBox2.height / 2, dx: 180, dy: 80 },
            { timeout: 15000 },
        ).catch(async (error) => {
            throw new Error('Timed out waiting for the shared polyline at the view centre', { cause: error });
        });
        // The line runs through the view center; right-click it there.
        await page.mouse.click(
            mapBox2.x + mapBox2.width / 2,
            mapBox2.y + mapBox2.height / 2,
            { button: 'right' },
        );
        await page.getByRole('menu', { name: 'Polyline' }).waitFor({ state: 'visible', timeout: 10000 });
        await page.getByRole('menuitem', { name: 'Share to Messenger' }).click();

        const polylineShareDialog = page.getByRole('dialog', { name: 'Share to Messenger' });
        await polylineShareDialog.waitFor({ state: 'visible', timeout: 15000 });
        const polylineRoomOption = polylineShareDialog.getByRole('option', { name: new RegExp(roomName) });
        await polylineRoomOption.waitFor({ state: 'visible', timeout: 10000 });
        await polylineRoomOption.click();
        await polylineShareDialog.getByRole('button', { name: 'Share' }).click();
        await polylineShareDialog.waitFor({ state: 'detached', timeout: 15000 });

        const polylineAway = [polylineView.x + 4000, polylineView.y + 4000];
        await page.evaluate(({ x, y }) => {
            const api = window.TacPhone.interApp.list('map')[0]?.api;
            api.flyTo({ x, y, resolution: 0.2, animate: false });
        }, { x: polylineAway[0], y: polylineAway[1] });
        await waitForMapView(
            page,
            (view) => Math.hypot(view.x - polylineAway[0], view.y - polylineAway[1]) < 100,
            'the Map to move away for the polyline share',
        );

        const polylineCard = conversation.getByRole('button', { name: new RegExp(polylineLabel) }).first();
        await polylineCard.waitFor({ state: 'visible', timeout: 15000 });
        await polylineCard.click();

        const polylineFitWidth = Math.max(1, mapBox2.width - FLY_TO_MARGIN_PX * 2);
        const polylineFitHeight = Math.max(1, mapBox2.height - FLY_TO_MARGIN_PX * 2);
        const expectedPolylineResolution = Math.max(
            (halfX * 2) / polylineFitWidth,
            (halfY * 2) / polylineFitHeight,
        );
        const polylineFocused = await waitForMapView(
            page,
            (view) => Math.hypot(view.x - polylineView.x, view.y - polylineView.y) < 1,
            'the polyline bounding box to center the view',
        );
        near(
            polylineFocused.resolution,
            expectedPolylineResolution,
            expectedPolylineResolution * 0.05,
            'The polyline share used the wrong zoom',
        );
        const polylineHighlight = await waitForMapViewDebugState(
            page,
            (state) => state.highlight?.active === true,
            'the polyline share highlight',
        );
        equal(polylineHighlight.highlight.kind, 'box', 'A polyline highlight should be a box');
        near(polylineHighlight.highlight.bbox[0], polylineView.x - halfX, 1, 'Polyline highlight minX is wrong');
        near(polylineHighlight.highlight.bbox[1], polylineView.y - halfY, 1, 'Polyline highlight minY is wrong');
        near(polylineHighlight.highlight.bbox[2], polylineView.x + halfX, 1, 'Polyline highlight maxX is wrong');
        near(polylineHighlight.highlight.bbox[3], polylineView.y + halfY, 1, 'Polyline highlight maxY is wrong');
        log?.('Shared polyline fitted its bounding box and highlighted it');

        // ---- public rooms: section, join, denial, toggle, create --------
        // The store is the app's debug hook; injecting a push here exercises
        // the same code path as a real game push. The stub join sync (c)+(d)
        // runs mid-scenario: ChatState.Done is authoritative and wipes every
        // room the sync did not carry, so it drops the UI room created above
        // at that point. The scenario never re-asserts on that room; the
        // rooms created in steps (e)-(h) are the ones it checks.
        const injectPush = (payload) => page.evaluate((push) => window.__messengerStore.handleGameMessage(push), payload);
        const selfInfo = await page.evaluate(() => {
            const self = window.__messengerStore?.getSnapshot().self;
            return { uid: self?.uid ?? '', name: self?.name ?? '' };
        });

        // (a) Empty list: the section shows its empty state.
        await injectPush({ c: 'PublicRooms.State', rooms: [], now: Date.now() / 1000 });
        await page.getByText('No public rooms yet', { exact: true }).first()
            .waitFor({ state: 'visible', timeout: 5000 });
        await page.getByText('Ask a room creator to make their room public', { exact: true }).first()
            .waitFor({ state: 'visible', timeout: 5000 });
        await assertDockedInList(
            page,
            page.getByText('Ask a room creator to make their room public', { exact: true }).first(),
        );
        log?.('Public rooms section shows its empty state');

        // (b) Two stub rooms render as rows with counts and Join buttons.
        const publicSection = page.getByRole('region', { name: 'Public rooms' });
        await publicSection.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined);
        await injectPush({
            c: 'PublicRooms.State',
            rooms: [
                {
                    id: 'pub-stub-1',
                    name: 'Stub Ops',
                    kind: 'group',
                    participants: [{ uid: 'fake_1', name: 'Fake Alpha 1', presence: 'available' }],
                    createdAt: Date.now() / 1000 - 600,
                    createdBy: 'fake_1',
                    lastActivity: Date.now() / 1000 - 600,
                },
                {
                    id: 'pub-stub-2',
                    name: 'Stub Intel',
                    kind: 'group',
                    participants: [
                        { uid: 'fake_2', name: 'Fake Bravo 2', presence: 'available' },
                        { uid: 'fake_4', name: 'Fake Delta 4', presence: 'available' },
                    ],
                    createdAt: Date.now() / 1000 - 300,
                    createdBy: 'fake_2',
                    lastActivity: Date.now() / 1000 - 300,
                },
            ],
            now: Date.now() / 1000,
        });
        await publicSection.waitFor({ state: 'visible', timeout: 5000 });
        await publicSection.getByText('Stub Ops', { exact: true }).waitFor({ state: 'visible' });
        await publicSection.getByText('Stub Intel', { exact: true }).waitFor({ state: 'visible' });
        await publicSection.getByText('1 participant', { exact: true }).waitFor({ state: 'visible' });
        await publicSection.getByText('2 participants', { exact: true }).waitFor({ state: 'visible' });
        equal(
            await publicSection.getByRole('button', { name: 'Join' }).count(),
            2,
            'Each public room row should offer a Join button',
        );
        await assertDockedInList(page, publicSection);
        log?.('Public rooms section lists the stub rooms');

        // (c)+(d) A Join tap goes through the store's pending join; the join
        // itself is stubbed in-page so no real JoinRoom reaches the game.
        await page.evaluate(() => {
            const networking = window.TacPhone.networking;
            if (networking.__tacphoneTestRequest) return;

            networking.__tacphoneTestRequest = networking.Request;
            networking.Request = async (payload) => {
                if (
                    payload?.a === 'Messaging'
                    && payload?.c === 'JoinRoom'
                    && typeof payload.roomId === 'string'
                    && payload.roomId.startsWith('pub-stub-')
                ) {
                    return { ok: true, pending: true };
                }

                return networking.__tacphoneTestRequest(payload);
            };
        });

        try {
            // Rows render newest activity first, so the first Join button is
            // Stub Intel (pub-stub-2); the stubbed sync answers for it.
            await publicSection.getByRole('button', { name: 'Join' }).first().click();
            await publicSection.getByRole('button', { name: 'Joining…' })
                .waitFor({ state: 'visible', timeout: 5000 });

            // The join sync (stubbed) opens the room and prunes its row.
            await page.evaluate(({ uid, name }) => {
                const store = window.__messengerStore;
                store.handleGameMessage({
                    c: 'ChatState.Room',
                    room: {
                        id: 'pub-stub-2',
                        kind: 'group',
                        name: 'Stub Intel',
                        participants: [
                            { uid, name, presence: 'available' },
                            { uid: 'fake_2', name: 'Fake Bravo 2', presence: 'available' },
                        ],
                        createdAt: Date.now() / 1000 - 300,
                        createdBy: 'fake_2',
                        isPublic: true,
                    },
                    messages: [],
                    chunk: 0,
                    chunks: 1,
                    now: Date.now() / 1000,
                });
                store.handleGameMessage({ c: 'ChatState.Done', rooms: 1, now: Date.now() / 1000 });
            }, selfInfo);

            await page.waitForFunction(
                () => window.__messengerStore.getSnapshot().activeRoomId === 'pub-stub-2',
                null,
                { timeout: 5000 },
            );
            await page.getByRole('region', { name: 'Conversation' }).waitFor({ state: 'visible', timeout: 5000 });
            equal(
                await publicSection.getByText('Stub Intel', { exact: true }).count(),
                0,
                'A joined public room should be pruned from the section',
            );
            // The chat header shows the Public badge for a joined public room.
            await page.getByRole('region', { name: 'Conversation' })
                .getByText('Public', { exact: true })
                .waitFor({ state: 'visible', timeout: 5000 });
            log?.('Joining a public room opened it, pruned its row, and shows the Public badge');

            // A denied join shows the localized banner and reverts the button.
            // Only the Stub Ops row is left in the section, so its Join button
            // is the only one.
            await publicSection.getByRole('button', { name: 'Join' }).first().click();
            await publicSection.getByRole('button', { name: 'Joining…' })
                .waitFor({ state: 'visible', timeout: 5000 });
            await injectPush({
                c: 'Error',
                request: 'JoinRoom',
                message: 'Joining this room is not allowed',
                now: Date.now() / 1000,
            });
            const deniedAlert = publicSection.getByRole('alert');
            await deniedAlert.waitFor({ state: 'visible', timeout: 5000 });
            await deniedAlert.getByText('You cannot join this room', { exact: true })
                .waitFor({ state: 'visible', timeout: 5000 });
            await publicSection.getByRole('button', { name: 'Join' }).first()
                .waitFor({ state: 'visible', timeout: 5000 });
            log?.('A denied public join shows the banner and reverts the button');

            // A join the game never announces settles after 5 s with its own timeout reason.
            await publicSection.getByRole('button', { name: 'Join' }).first().click();
            await publicSection.getByRole('button', { name: 'Joining…' })
                .waitFor({ state: 'visible', timeout: 5000 });
            await deniedAlert.getByText('The room did not open. Check your connection.', { exact: true })
                .waitFor({ state: 'visible', timeout: 15000 });
            log?.('An unannounced join shows its timeout reason, not the stale denial');
        } finally {
            await page.evaluate(() => {
                const networking = window.TacPhone.networking;
                if (networking.__tacphoneTestRequest) {
                    networking.Request = networking.__tacphoneTestRequest;
                    delete networking.__tacphoneTestRequest;
                }
            }).catch(() => undefined);
        }

        // (e) The creator toggle only exists for the room's creator.
        const upsertRoom = (room) => injectPush({ c: 'Room.Upsert', room, now: Date.now() / 1000 });
        await upsertRoom({
            id: 'pub-tgl-1',
            kind: 'group',
            name: 'Tgl Ops',
            participants: [
                { uid: selfInfo.uid, name: selfInfo.name, presence: 'available' },
                { uid: 'fake_1', name: 'Fake Alpha 1', presence: 'available' },
            ],
            createdAt: Date.now() / 1000,
            createdBy: 'fake_1',
        });
        await page.evaluate(() => window.__messengerStore.setActiveRoom('pub-tgl-1'));
        equal(
            await page.getByRole('button', { name: 'Make room public' }).count(),
            0,
            'A non-creator should not see the public toggle',
        );

        await upsertRoom({
            id: 'pub-tgl-2',
            kind: 'group',
            name: 'Tgl Intel',
            participants: [
                { uid: selfInfo.uid, name: selfInfo.name, presence: 'available' },
                { uid: 'fake_2', name: 'Fake Bravo 2', presence: 'available' },
            ],
            createdAt: Date.now() / 1000,
            createdBy: selfInfo.uid,
        });
        await page.evaluate(() => window.__messengerStore.setActiveRoom('pub-tgl-2'));
        await page.getByRole('button', { name: 'Make room public' })
            .waitFor({ state: 'visible', timeout: 5000 });
        log?.('The public toggle is creator-only');

        // (f) Create dialog: the checkbox is disabled for a direct selection.
        await page.getByRole('button', { name: 'New chat' }).first().click();
        const publicCreateDialog = page.getByRole('dialog', { name: 'New chat' });
        await publicCreateDialog.waitFor({ state: 'visible', timeout: 10000 });
        const publicCheckbox = publicCreateDialog.getByRole('checkbox', { name: 'Public room' });
        await publicCheckbox.waitFor({ state: 'visible', timeout: 5000 });

        // One player and no name is a direct room: the checkbox is disabled.
        await publicCreateDialog.getByRole('option', { name: /^Fake Alpha 1\b/ }).first().click();
        assert(
            await publicCheckbox.isDisabled(),
            'A one-player no-name selection creates a direct room; the checkbox must be disabled',
        );

        // A second participant makes it a group room: the checkbox enables.
        await publicCreateDialog.getByRole('option', { name: /^Fake Bravo 2\b/ }).first().click();
        assert(
            !(await publicCheckbox.isDisabled()),
            'A group selection should enable the public checkbox',
        );

        // (g) Checking it creates a real public room through the game.
        const publicRoomName = `TacPhone UI public ${Date.now()}`;
        await publicCreateDialog.locator('#messenger-room-name').fill(publicRoomName);
        await publicCheckbox.click();
        await publicCreateDialog.getByRole('button', { name: 'Create room' }).click();
        await publicCreateDialog.waitFor({ state: 'detached', timeout: 15000 });
        await page.waitForFunction(
            (name) => window.__messengerStore.getSnapshot().rooms.some(room => room.name === name),
            publicRoomName,
            { timeout: 15000 },
        );
        log?.(`Created the public room ${publicRoomName}`);

        // Leaving it through the real game re-lists it in the public section.
        const publicRoomId = await page.evaluate(
            (name) => window.__messengerStore.getSnapshot().rooms.find(room => room.name === name)?.id,
            publicRoomName,
        );
        await requestApp(page, 'Messaging', 'RemoveParticipants', {
            roomId: publicRoomId,
            playerUids: [selfInfo.uid],
        });
        await page.waitForFunction(
            (id) => !window.__messengerStore.getSnapshot().rooms.some(room => room.id === id),
            publicRoomId,
            { timeout: 15000 },
        );
        await publicSection.waitFor({ state: 'visible', timeout: 15000 });
        await publicSection.getByText(publicRoomName, { exact: true })
            .waitFor({ state: 'visible', timeout: 15000 });
        log?.('The real public room is listed after leaving it');

        // (h) A real Join tap re-joins, opens the room and prunes the row.
        await publicSection.getByRole('button', { name: 'Join' }).first().click();
        await page.waitForFunction(
            (id) => window.__messengerStore.getSnapshot().activeRoomId === id,
            publicRoomId,
            { timeout: 15000 },
        );
        await page.getByRole('region', { name: 'Conversation' }).waitFor({ state: 'visible', timeout: 5000 });
        equal(
            await publicSection.getByText(publicRoomName, { exact: true }).count(),
            0,
            'The re-joined room should be pruned from the public section',
        );
        log?.('The real join re-opened the public room');

        if (consoleErrors.length > 0) {
            throw new Error(`The page raised uncaught errors: ${consoleErrors.join(' | ')}`);
        }
    } finally {
        // Each step is independent: a failing cleanup (e.g. an unresponsive
        // game) must not skip the debug reset or the browser close.
        for (const markerName of created) {
            await deleteMarker(page, markerName).catch(() => undefined);
            await waitForMarkerGone(page, markerName).catch(() => undefined);
        }

        await requestApp(page, 'Messaging', 'Messaging.Debug.Reset').catch(() => undefined);

        await page.close().catch(() => undefined);
        await browser.close().catch(() => undefined);
    }
}
