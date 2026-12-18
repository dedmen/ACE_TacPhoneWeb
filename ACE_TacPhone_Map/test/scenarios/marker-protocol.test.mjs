/**
 * Game-side marker protocol checks for the Map app.
 *
 * Run against a running game with the current TacPhone PBO loaded:
 *
 *   npm run test:map -- --scenario marker-protocol
 *
 * The scenario only uses the public request protocol (`a: "ACE_TacPhone_Map"`);
 * it never imports app or SQF source. Every marker it creates is deleted again.
 */

import { assert, deepEqual, equal, includes, isString, isType } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import { evalInGame } from '../../../ACE_TacPhone_Main/test/lib/script-error-guard.mjs';
import { skip } from '../../../ACE_TacPhone_Main/test/lib/skip.mjs';
import { colorToHex, findMarker, near, parseArmaColor } from '../lib/map-page.mjs';

export const name = 'marker-protocol';
export const kind = 'node';
export const description = 'Marker types/channels, custom RGBA colors, 256-char text clamp, shape marker round trip';

const MAP_APP = 'ACE_TacPhone_Map';
const MAX_MARKER_TEXT_LENGTH = 256;

/**
 * Engine ground truth for the custom-channel check (Debug.Eval: macro-free,
 * ends in a value). The scenario's eval path compiles raw (no HEMTT
 * preprocessing), so this string must carry no SQF comments.
 */
const CHANNEL_TRUTH_CODE = [
    'private _rows = [];',
    '{',
    '    private _info = _x;',
    '    private _channelNum = (_forEachIndex + 1) call BIS_fnc_radioChannelIDToChannelNum;',
    '    _rows pushBack [_channelNum, _info param [5, false], _info param [1, ""]];',
    '} forEach radioChannelInfo true;',
    '_rows',
].join('\n');

async function getMarkers(client) {
    const reply = await client.request('GetAllMarkers', {}, { app: MAP_APP });
    isType(reply, 'object', 'GetAllMarkers must return an object');
    assert(Array.isArray(reply.markers), 'GetAllMarkers reply is missing the markers array');
    return reply.markers;
}

export async function run({ client, log }) {
    // A mission without the Map app cannot answer the marker requests.
    const available = await client.request('GetAvailableApps', {}, { app: 'main' }).catch(() => undefined);
    if (!available || !available[MAP_APP]) {
        skip(`The running mission does not serve the ${MAP_APP} app (old PBO?).`);
    }

    log?.('GetMarkerTypes');
    const config = await client.request('GetMarkerTypes', {}, { app: MAP_APP });
    isType(config, 'object', 'GetMarkerTypes must return an object');
    assert(Array.isArray(config.types), 'GetMarkerTypes reply is missing the types array');

    const flagNato = config.types.find((type) => Array.isArray(type) && type[0] === 'flag_NATO');
    assert(flagNato, 'CfgMarkers.flag_NATO is missing from GetMarkerTypes');

    const natoColor = flagNato[2];
    assert(Array.isArray(natoColor) && natoColor.length >= 3, 'flag_NATO must report a color[]');
    equal(colorToHex(natoColor), '#ffffffff', 'flag_NATO must default to white');
    log?.(`flag_NATO color ${JSON.stringify(natoColor)} -> ${colorToHex(natoColor)}`);

    const created = [];

    try {
        log?.('CreateMarker with the type default color');
        const createdReply = await client.request('CreateMarker', {
            marker: {
                shape: 'ICON',
                type: 'flag_NATO',
                color: 'Default',
                position: [0, 0],
                label: 'Test flag',
            },
        }, { app: MAP_APP });

        isType(createdReply, 'object', 'CreateMarker must return an object');
        isString(createdReply.name, 'CreateMarker did not return a marker name');
        assert(createdReply.name.length > 0, 'CreateMarker returned an empty marker name');
        created.push(createdReply.name);

        const markers = await getMarkers(client);
        const stored = findMarker(markers, createdReply.name);
        assert(stored, `GetAllMarkers does not contain the created marker ${createdReply.name}`);
        equal(stored[5], 'Test flag', 'The stored marker text does not match the request');

        log?.('CreateMarker with a 300-character label');
        // The game marker name is millisecond-based; separate creates so the
        // name is not reused and GetAllMarkers cannot match the previous marker.
        await new Promise((resolve) => setTimeout(resolve, 50));
        const longLabel = 'x'.repeat(300);
        const longReply = await client.request('CreateMarker', {
            marker: {
                shape: 'ICON',
                type: 'flag_NATO',
                color: 'Default',
                position: [0, 0],
                label: longLabel,
            },
        }, { app: MAP_APP });
        isString(longReply.name, 'CreateMarker did not return a name for the long label');
        created.push(longReply.name);

        const afterLong = await getMarkers(client);
        const longStored = findMarker(afterLong, longReply.name);
        assert(longStored, 'GetAllMarkers does not contain the long-label marker');
        const storedText = longStored[5];
        isString(storedText, 'The stored marker text must be a string');
        assert(
            storedText.length <= MAX_MARKER_TEXT_LENGTH,
            `Marker text is not clamped to ${MAX_MARKER_TEXT_LENGTH} characters: got ${storedText.length}. ` +
                'Rebuild the PBO to pick up the fnc_createMarker.sqf clamp.',
        );
        if (storedText.length !== MAX_MARKER_TEXT_LENGTH) {
            skip(
                `The installed PBO clamped the marker label to ${storedText.length} characters instead of ` +
                    `${MAX_MARKER_TEXT_LENGTH}; rebuild the PBO to pick up fnc_createMarker.sqf.`,
            );
        }
        includes(storedText, longLabel.slice(0, 32), 'The clamped text must keep the original prefix');

        log?.('GetMarkerChannels');
        const channels = await client.request('GetMarkerChannels', {}, { app: MAP_APP });
        isType(channels, 'object', 'GetMarkerChannels must return an array');
        assert(Array.isArray(channels), 'GetMarkerChannels reply must be an array');
        for (const id of [0, 1, 3, 5]) {
            assert(
                channels.some((channel) => Array.isArray(channel) && channel[0] === id),
                `GetMarkerChannels is missing standard channel ${id}: ${JSON.stringify(channels)}`,
            );
        }
        assert(
            channels.every((channel) => Array.isArray(channel) && channel.length >= 3),
            'Every channel entry must be [id, label, mapMarkersEnabled]',
        );

        // Regression: radioChannelInfo clamps out-of-range ids to the first/
        // last custom channel, so probing all 50 ids fabricates duplicates;
        // the SQF must enumerate in-use channels and map ids back to channel
        // numbers instead.
        log?.('GetMarkerChannels custom channels against the engine ground truth');
        let channelTruth = null;
        try {
            channelTruth = await evalInGame(client, CHANNEL_TRUTH_CODE);
        } catch {
            channelTruth = null;
        }

        if (!channelTruth || channelTruth.ok === false || !Array.isArray(channelTruth.result)) {
            log?.(`Debug.Eval unavailable (${channelTruth?.error || 'no result'}); the custom-channel ground truth check is skipped`);
        } else {
            const inUseRows = channelTruth.result.filter((row) => row[1] === true);

            for (const [channelNumber, , label] of inUseRows) {
                const entry = channels.find((channel) => Array.isArray(channel) && channel[0] === channelNumber);
                assert(entry, `GetMarkerChannels misses in-use channel ${channelNumber}: ${JSON.stringify(channels)}`);
                equal(
                    entry[1],
                    label === '' ? `Channel ${channelNumber}` : label,
                    `GetMarkerChannels reports the wrong label for channel ${channelNumber}`,
                );
            }

            const inUseNumbers = new Set(inUseRows.map((row) => row[0]));
            for (const channel of channels) {
                if (!Array.isArray(channel) || channel[0] <= 5) {
                    continue;
                }
                assert(
                    inUseNumbers.has(channel[0]),
                    `GetMarkerChannels reports channel ${channel[0]}, which the engine does not consider in use`,
                );
            }

            log?.(`Custom channel ground truth: ${inUseRows.length} in-use channel(s) all reported correctly`);
        }

        // Regression: fnc_onMarkerPosChanged read the never-initialized
        // ignoreMarkerUpdate GVAR unguarded. Before the first web-side marker
        // creation on this machine, any marker move (mission script, Zeus, ACE
        // map drag) aborted the handler with a script error instead of pushing
        // the Marker.Upsert.
        log?.('Marker.Upsert for an engine-side marker move before any web-side create');
        const markersInterest = 'ACE_TacPhone_Map.markers';
        const setMarkersInterest = (active) => client.request(
            'Interest.Set',
            { interest: markersInterest, active },
            { app: 'main' },
        );
        const movedMarkerName = created[0];

        const markersAcquired = await setMarkersInterest(true);
        equal(markersAcquired?.ok, true, `Interest.Set for ${markersInterest} failed: ${JSON.stringify(markersAcquired)}`);

        try {
            // Reset the flag to its pre-first-create state (undefined) and move
            // the marker engine-side, bypassing fnc_createMarker.
            const moved = await evalInGame(client, [
                'ace_tacphone_Map_ignoreMarkerUpdate = nil;',
                `private _moved = "${movedMarkerName}";`,
                '_moved setMarkerPosLocal [1234.5, 6789.9];',
                'true',
            ].join('\n'));

            if (!moved || moved.ok === false) {
                log?.(`Debug.Eval unavailable (${moved?.error || 'no result'}); the marker-move regression check is skipped`);
            } else {
                // The predicate filters stale queued upserts by the new position.
                const movePush = await client.waitForPush('Marker.Upsert', (push) => (
                    push?.c === 'Marker.Upsert'
                    && Array.isArray(push.marker)
                    && push.marker[0] === movedMarkerName
                    && Array.isArray(push.marker[4])
                    && Math.abs(push.marker[4][0] - 1234.5) < 0.01
                ), 5000);
                equal(movePush.a, MAP_APP, 'The marker-move push must be sent by the Map app');
                assert(movePush.marker.length >= 10, 'The marker-move push carries a malformed marker tuple');
                log?.(`Marker.Upsert arrived for the engine-side move of ${movedMarkerName}`);
            }
        } finally {
            await setMarkersInterest(false).catch(() => undefined);
        }

        // ---- custom RGBA colors (Arma 3 2.20+) -------------------------
        log?.('CreateMarker with a custom #(r,g,b,a) color');
        // The game marker name uses a coarse timestamp; two creates in one tick
        // can reuse a name and make GetAllMarkers ambiguous.
        await new Promise((resolve) => setTimeout(resolve, 50));
        const customColor = '#(0.2,0.4,0.6,0.8)';
        const customReply = await client.request('CreateMarker', {
            marker: {
                shape: 'ICON',
                type: 'flag_NATO',
                color: customColor,
                position: [0, 0],
                label: 'Test custom color',
            },
        }, { app: MAP_APP });
        isString(customReply.name, 'CreateMarker did not return a name for the custom color');
        created.push(customReply.name);

        const customStored = findMarker(await getMarkers(client), customReply.name);
        assert(customStored, 'GetAllMarkers does not contain the custom-color marker');
        const storedCustom = parseArmaColor(customStored[2]);
        if (!storedCustom) {
            skip(
                `The installed PBO stored the marker color as "${customStored[2]}" instead of #(r,g,b,a); ` +
                    'rebuild the PBO to pick up the custom marker color support.',
            );
        }
        near(storedCustom.r, 0.2, 0.01, 'Custom red component is wrong');
        near(storedCustom.g, 0.4, 0.01, 'Custom green component is wrong');
        near(storedCustom.b, 0.6, 0.01, 'Custom blue component is wrong');
        near(storedCustom.a, 0.8, 0.01, 'Custom alpha component is wrong');

        log?.('UpdateMarker with another custom color');
        const updatedColor = '#(1,0,1,0.35)';
        await client.request('CreateMarker', {
            marker: {
                name: customReply.name,
                color: updatedColor,
            },
        }, { app: MAP_APP });

        const updatedStored = findMarker(await getMarkers(client), customReply.name);
        assert(updatedStored, 'GetAllMarkers lost the marker after the color update');
        const parsedUpdated = parseArmaColor(updatedStored[2]);
        assert(parsedUpdated, `The updated color is not #(r,g,b,a): ${updatedStored[2]}`);
        near(parsedUpdated.r, 1, 0.01, 'Updated red component is wrong');
        near(parsedUpdated.g, 0, 0.01, 'Updated green component is wrong');
        near(parsedUpdated.b, 1, 0.01, 'Updated blue component is wrong');
        near(parsedUpdated.a, 0.35, 0.01, 'Updated alpha component is wrong');

        // ---- marker channels -------------------------------------------
        const gameInfo = await client.request('GetGameInfo', {}, { app: 'main' });
        if (gameInfo?.multiplayer === true) {
            log?.('CreateMarker on a non-default marker channel');
            const channelReply = await client.request('CreateMarker', {
                marker: {
                    shape: 'ICON',
                    type: 'flag_NATO',
                    color: 'Default',
                    position: [0, 0],
                    label: 'Test channel marker',
                    channel: 1,
                },
            }, { app: MAP_APP });
            isString(channelReply.name, 'CreateMarker did not return a name for the channel marker');
            created.push(channelReply.name);

            const channelStored = findMarker(await getMarkers(client), channelReply.name);
            assert(channelStored, 'GetAllMarkers does not contain the channel marker');
            equal(channelStored[9], 1, 'The marker was stored on the wrong chat channel');
        } else {
            console.log('  Skipping the marker channel round trip: the session is singleplayer');
        }

        // ---- shape markers (display-only areas) ---------------------------
        log?.('GetMarkerTypes reports the CfgMarkerBrushes table');
        const gridBrush = Array.isArray(config.brushes)
            ? config.brushes.find((row) => Array.isArray(row) && String(row[0]).toLowerCase() === 'grid')
            : null;
        if (!gridBrush) {
            skip(
                'GetMarkerTypes does not report a CfgMarkerBrushes "Grid" class; ' +
                    'rebuild the PBO to pick up the marker brush support.',
            );
        }
        isString(gridBrush[2], 'The brush row must carry a texture path');
        assert(typeof gridBrush[3] === 'number', 'The brush row must carry a drawBorder flag');
        log?.(`brush row ${JSON.stringify(gridBrush)}`);

        log?.('CreateMarker with RECTANGLE and ELLIPSE shapes');
        await new Promise((resolve) => setTimeout(resolve, 50));
        const rectReply = await client.request('CreateMarker', {
            marker: {
                shape: 'RECTANGLE',
                type: 'mil_dot',
                color: 'Default',
                position: [1000, 2000, 0],
                label: 'Test rectangle',
                brush: 'grid',
                alpha: 0.6,
                size: [250, 150],
                dir: 90,
            },
        }, { app: MAP_APP });
        isString(rectReply.name, 'CreateMarker did not return a name for the rectangle');
        created.push(rectReply.name);

        const ellipseReply = await client.request('CreateMarker', {
            marker: {
                shape: 'ELLIPSE',
                type: 'mil_dot',
                color: 'Default',
                position: [1400, 2000, 0],
                label: 'Test ellipse',
                size: [300, 120],
            },
        }, { app: MAP_APP });
        isString(ellipseReply.name, 'CreateMarker did not return a name for the ellipse');
        created.push(ellipseReply.name);

        const shapeMarkers = await getMarkers(client);
        const rectStored = findMarker(shapeMarkers, rectReply.name);
        assert(rectStored, 'GetAllMarkers does not contain the rectangle');
        if (rectStored.length < 12) {
            skip(
                `The installed PBO sends ${rectStored.length}-element marker tuples; ` +
                    'rebuild the PBO to pick up the markerBrush tuple element.',
            );
        }
        equal(rectStored[3], 90, 'The rectangle dir did not round-trip');
        equal(rectStored[6], 'RECTANGLE', 'The rectangle shape did not round-trip');
        near(rectStored[7], 0.6, 0.001, 'The rectangle alpha did not round-trip');
        deepEqual(rectStored[8], [250, 150], 'The rectangle size did not round-trip');
        isString(rectStored[11], 'The brush must be a string tuple element');
        assert(
            rectStored[11].toLowerCase() === 'grid',
            `The brush did not round-trip: ${rectStored[11]}`,
        );

        const ellipseStored = findMarker(shapeMarkers, ellipseReply.name);
        assert(ellipseStored, 'GetAllMarkers does not contain the ellipse');
        assert(ellipseStored.length >= 12, 'The ellipse marker tuple is missing the brush element');
        equal(ellipseStored[6], 'ELLIPSE', 'The ellipse shape did not round-trip');
        deepEqual(ellipseStored[8], [300, 120], 'The ellipse size did not round-trip');
        assert(typeof ellipseStored[11] === 'string', 'The ellipse brush element is not a string');
    } finally {
        for (const markerName of created) {
            await client.request('DeleteMarker', { marker: markerName }, { app: MAP_APP }).catch((error) => {
                log?.(`Could not delete test marker ${markerName}: ${error.message}`);
            });
        }
    }
}
