/**
 * Unit tests for the pure request-model helpers
 * (`ACE_TacPhone_Logistics/src/requestModel.ts`).
 *
 * Game-free: the module is pure — it sorts, filters, validates, excerpts and
 * converts UTC epoch-seconds strings to viewer-local times — so no window,
 * network or timer stubs are needed. It is written against the fixed shared
 * contract (`requestModel` signatures plus the plan §4.2 payload and §9 keys).
 *
 * Time assertions are timezone-safe: they never hardcode wall-clock text, they
 * compute the expected fragments from the same `Date`/`Intl` APIs in the
 * local runtime and assert invariants (two-digit hour, local month/day/year,
 * local short time).
 */

import { deepEqual, equal, ok, matchString } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    STATE_LABEL_KEYS,
    excerpt,
    filterRequests,
    formatDateTime,
    formatTimeOfDay,
    isOpenRequest,
    isOwnRequest,
    locationLabel,
    sortNewestFirst,
    validateCreateRequest,
} from '../../src/requestModel.ts';

export const name = 'request-model';
export const description = 'Queue sort/filter, open states, excerpt, validation, local time formatting';

/** A complete `LogisticsRequestInfo` (plan §4.2) for the helper cases. */
function makeRequest(overrides = {}) {
    return {
        id: 'L-1',
        description: 'Sandwiches and water',
        location: { kind: 'marker', marker: 'h_q', position: [120.5, -34.25] },
        requesterUid: 'uid-1',
        requesterName: 'Alpha 1-1',
        created: '1762404000',
        state: 'queued',
        history: [{ state: 'queued', byUid: 'uid-1', byName: 'Alpha 1-1', at: '1762404000' }],
        roomId: '',
        ...overrides,
    };
}

/** The viewer-local `Date` of a UTC epoch-seconds string. */
function localDate(utcEpochSeconds) {
    return new Date(Number(utcEpochSeconds) * 1000);
}

/** Expected viewer-local 24-hour `HH:MM`, from the local runtime's Date. */
function expectedTimeOfDay(utcEpochSeconds) {
    const date = localDate(utcEpochSeconds);

    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** True when the haystack carries the number as its own (padded or not) token. */
function hasNumberToken(haystack, number) {
    const forms = [String(number), String(number).padStart(2, '0')];

    return forms.some(token => new RegExp(`(^|[^0-9])${token}([^0-9]|$)`).test(haystack));
}

export async function run() {
    // 1. sortNewestFirst: the numeric L-<n> id is the primary order (L-3),
    //    with the created epoch as tie-break for malformed ids (M-1),
    //    stable ties, same objects, no input mutation, empty input.
    {
        // Equal created values: the larger id comes first (L-10 over L-2),
        // so the id — not the created string — decides the queue order.
        const tieTen = makeRequest({ id: 'L-10', created: '1762404000' });
        const tieTwo = makeRequest({ id: 'L-2', created: '1762404000' });
        const tied = sortNewestFirst([tieTwo, tieTen]);

        deepEqual(
            tied.map(request => request.id),
            ['L-10', 'L-2'],
            'equal created values sort by the numeric id descending (L-10 before L-2)',
        );
        ok(tied[0] === tieTen && tied[1] === tieTwo, 'sorting returns the same request objects');

        // A bogus created (stored as "") must not reorder the queue: the
        // middle id stays in the middle despite the unparseable timestamp.
        const first = makeRequest({ id: 'L-1', created: '1000000000' });
        const bogus = makeRequest({ id: 'L-2', created: '' });
        const last = makeRequest({ id: 'L-3', created: '4000000000' });

        deepEqual(
            sortNewestFirst([first, bogus, last]).map(request => request.id),
            ['L-3', 'L-2', 'L-1'],
            'a bogus created does not reorder the queue (ids decide the order)',
        );

        // Malformed ids (no L-<n> number) fall back to the created epoch.
        // Nine digits sort lexicographically after ten-digit epochs but are
        // numerically older — the fallback must be numeric, not lexicographic.
        const malformedNewest = makeRequest({ id: 'x-2', created: '1762500000' });
        const malformedOld = makeRequest({ id: 'x-1', created: '1762400000' });
        const malformedOldest = makeRequest({ id: 'x-3', created: '999999999' });
        const mixedInput = [malformedOld, malformedOldest, tieTwo, malformedNewest];
        const mixed = sortNewestFirst(mixedInput);

        deepEqual(
            mixed.map(request => request.id),
            ['x-2', 'L-2', 'x-1', 'x-3'],
            'malformed ids fall back to the created epoch (numeric, not lexicographic)',
        );
        deepEqual(
            mixedInput.map(request => request.id),
            ['x-1', 'x-3', 'L-2', 'x-2'],
            'sorting must not mutate the input array',
        );

        const t1 = makeRequest({ id: 'L-t1', created: '1762404000' });
        const t2 = makeRequest({ id: 'L-t2', created: '1762404000' });
        const t3 = makeRequest({ id: 'L-t3', created: '1762404000' });
        const stable = sortNewestFirst([t1, t2, t3]);

        deepEqual(
            stable.map(request => request.id),
            ['L-t1', 'L-t2', 'L-t3'],
            'malformed ids with equal created keep their input order (stable)',
        );
        ok(stable[0] === t1 && stable[1] === t2 && stable[2] === t3, 'stable ties return the same objects');

        deepEqual(sortNewestFirst([]), [], 'sorting nothing yields nothing');
    }

    // 2. filterRequests: all keeps order, open keeps every non-terminal state,
    //    done is exactly done + cancelled.
    {
        const queued = makeRequest({ id: 'L-q', state: 'queued' });
        const packing = makeRequest({ id: 'L-p', state: 'packing' });
        const waiting = makeRequest({ id: 'L-w', state: 'waiting_delivery' });
        const delivering = makeRequest({ id: 'L-d', state: 'delivering' });
        const done = makeRequest({ id: 'L-done', state: 'done' });
        const cancelled = makeRequest({ id: 'L-x', state: 'cancelled' });
        const all = [queued, done, packing, cancelled, waiting, delivering];

        deepEqual(
            filterRequests(all, 'all').map(request => request.id),
            all.map(request => request.id),
            'the all filter keeps every request in order',
        );
        deepEqual(
            filterRequests(all, 'open').map(request => request.id),
            ['L-q', 'L-p', 'L-w', 'L-d'],
            'the open filter excludes done and cancelled only',
        );
        deepEqual(
            filterRequests(all, 'done').map(request => request.id),
            ['L-done', 'L-x'],
            'the done filter is exactly done + cancelled',
        );
        deepEqual(filterRequests([], 'open'), [], 'filtering nothing yields nothing');
    }

    // 3. isOpenRequest: the four progress states are open, the two terminal
    //    states are not.
    for (const state of ['queued', 'packing', 'waiting_delivery', 'delivering']) {
        ok(isOpenRequest(makeRequest({ state })), `${state} is open`);
    }
    for (const state of ['done', 'cancelled']) {
        ok(!isOpenRequest(makeRequest({ state })), `${state} is terminal`);
    }

    // 4. isOwnRequest: exact, case-sensitive requester-uid comparison.
    {
        const request = makeRequest({ requesterUid: 'uid-1' });

        ok(isOwnRequest(request, 'uid-1'), 'the matching requester uid is own');
        ok(!isOwnRequest(request, 'uid-2'), 'another uid is not own');
        ok(!isOwnRequest(request, 'UID-1'), 'the uid comparison is case-sensitive');
        ok(!isOwnRequest(request, ''), 'an empty player id matches nothing');
    }

    // 5. excerpt: unchanged under maxLength, unchanged and ellipsis-free at
    //    exactly maxLength, cut to maxLength with an ellipsis over it.
    {
        const sentence = 'Sandwiches, water and a first aid kit for the north watchtower';

        equal(excerpt(sentence, 100), sentence, 'a description under maxLength stays unchanged');
        equal(excerpt(sentence, sentence.length), sentence, 'a description at maxLength stays unchanged');

        const atLength = sentence.slice(0, 30);
        equal(excerpt(atLength, 30), atLength, 'no ellipsis is added at exactly maxLength');
        equal(excerpt(atLength, 30).includes('…'), false, 'the at-length excerpt carries no ellipsis');

        equal(
            excerpt(sentence, 30),
            `${sentence.slice(0, 30)}…`,
            'a longer description is cut to maxLength and gets an ellipsis',
        );
    }

    // 6. formatTimeOfDay / formatDateTime: UTC epoch-seconds strings rendered
    //    in the viewer-local time, asserted timezone-safely against the same
    //    runtime's Date/Intl results (no hardcoded wall-clock text).
    {
        const epochs = ['1762404000', '1700000000'];

        for (const epoch of epochs) {
            const time = formatTimeOfDay(epoch);

            matchString(time, /^\d{2}:\d{2}$/, `the time of day of ${epoch} is two-digit hour and minute`);
            equal(
                time,
                expectedTimeOfDay(epoch),
                `the time of day of ${epoch} is the viewer-local hour and minute`,
            );

            const date = localDate(epoch);
            const full = formatDateTime(epoch);
            const month = new Intl.DateTimeFormat(undefined, { month: 'short' }).format(date);
            // Same options as `formatDateTime` (24-hour, two-digit).
            const shortTime = new Intl.DateTimeFormat(undefined, {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
            }).format(date);

            ok(full.length > 0, `the full date of ${epoch} is not empty`);
            ok(full.includes(month), `the full date of ${epoch} carries the local month "${month}"`);
            ok(hasNumberToken(full, date.getDate()), `the full date of ${epoch} carries the local day`);
            ok(hasNumberToken(full, date.getFullYear()), `the full date of ${epoch} carries the local year`);
            ok(
                full.includes(shortTime),
                `the full date of ${epoch} carries the viewer-local short time "${shortTime}"`,
            );
        }
    }

    // 7. locationLabel: the marker name for marker locations, otherwise the
    //    "x y" rendering of the position.
    {
        equal(
            locationLabel({ kind: 'marker', marker: 'h_q', position: [120.5, -34.25] }),
            'h_q',
            'a marker location renders the marker name',
        );
        equal(
            locationLabel({ kind: 'position', marker: '', position: [120.5, -34.25] }),
            '120.5 -34.25',
            'a position location renders the grid position "x y"',
        );
        equal(
            locationLabel({ kind: 'position', marker: '', position: [100, 200] }),
            '100 200',
            'whole-number positions render without decimals',
        );
    }

    // 8. STATE_LABEL_KEYS: exactly the six states, each mapped to its §9 key.
    {
        deepEqual(
            Object.keys(STATE_LABEL_KEYS).sort(),
            ['cancelled', 'delivering', 'done', 'packing', 'queued', 'waiting_delivery'],
            'the label table covers exactly the six states',
        );
        deepEqual(
            STATE_LABEL_KEYS,
            {
                queued: 'STR_ACE_Tacphone_Logistics_State_Queued',
                packing: 'STR_ACE_Tacphone_Logistics_State_Packing',
                waiting_delivery: 'STR_ACE_Tacphone_Logistics_State_WaitingDelivery',
                delivering: 'STR_ACE_Tacphone_Logistics_State_Delivering',
                done: 'STR_ACE_Tacphone_Logistics_State_Done',
                cancelled: 'STR_ACE_Tacphone_Logistics_State_Cancelled',
            },
            'each state maps to its §9 STR_ACE_Tacphone_Logistics_State_* key',
        );
    }

    // 9. validateCreateRequest: null for a sendable pair, otherwise the
    //    field-level message key (L-15, never translated text) of the first
    //    problem: the dialog renders t(key) under the invalid field.
    {
        const markerLocation = { kind: 'marker', marker: 'h_q', position: [100, 100] };
        const positionLocation = { kind: 'position', marker: '', position: [100, 100] };
        const descriptionKey = 'STR_ACE_Tacphone_Logistics_DescriptionRequired';
        const locationKey = 'STR_ACE_Tacphone_Logistics_LocationRequired';

        equal(validateCreateRequest('Sandwiches', markerLocation), null, 'a valid marker request is sendable');
        equal(validateCreateRequest('Sandwiches', positionLocation), null, 'a valid position request is sendable');
        equal(validateCreateRequest('', markerLocation), descriptionKey, 'an empty description is rejected');
        equal(validateCreateRequest('   ', markerLocation), descriptionKey, 'a whitespace description is rejected');
        equal(
            validateCreateRequest('x'.repeat(501), markerLocation),
            descriptionKey,
            'a description over 500 chars is rejected',
        );
        equal(
            validateCreateRequest('x'.repeat(500), markerLocation),
            null,
            'a description of exactly 500 chars is allowed',
        );
        equal(validateCreateRequest('Sandwiches', null), locationKey, 'a missing location is rejected');
        equal(
            validateCreateRequest('Sandwiches', { kind: 'marker', marker: '', position: [0, 0] }),
            locationKey,
            'a marker location without a marker name is rejected',
        );
        equal(
            validateCreateRequest('Sandwiches', { kind: 'marker', marker: '   ', position: [0, 0] }),
            locationKey,
            'a marker location with a whitespace marker name is rejected',
        );
    }
}
