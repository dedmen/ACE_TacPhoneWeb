/**
 * Unit tests for the public room list helpers
 * (`MessagingApp/src/state/publicRoomUtils.ts`).
 *
 * Game-free: the module is pure — it parses, sorts and filters the raw JSON
 * the game sends in `PublicRooms.State` pushes — so no window or network
 * stubs are needed.
 *
 * The helpers decide the shape of the public section: entries the game should
 * not have sent are skipped, unknown fields are dropped, unknown presence
 * falls back to `offline`, the list is sorted by activity (newest first,
 * `id` on ties), rooms the local player already has are pruned, and the
 * section search matches room and participant names case-insensitively.
 */

import {
    deepEqual,
    equal,
    ok,
} from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';
import {
    filterPublicRoomSection,
    parsePublicRooms,
    prunePublicRooms,
    publicRoomMatchesSearch,
    sortPublicRooms,
} from '../../src/state/publicRoomUtils.ts';

export const name = 'public-room-utils';
export const description = 'Public room list: parse, sort, prune, section search';

/** A complete entry as the game sends it, plus unknown extras to drop. */
function completeEntry() {
    return {
        id: 'grp:1_1',
        name: 'HQ',
        kind: 'group',
        participants: [
            { uid: 'p1', name: 'Alpha', presence: 'available' },
            { uid: 'p2', name: 'Bravo', presence: 'minimized' },
            { uid: 'p3', name: 'Charlie', presence: 'not-a-presence' },
        ],
        createdAt: 100,
        createdBy: 'p1',
        lastActivity: 200,
        inviteKey: '',
        messages: [{ id: 'm1', content: 'hello' }],
        isPublic: true,
    };
}

/** A minimal parsed room for the sort/prune/search cases. */
function makeRoom(overrides) {
    return {
        id: 'grp:x',
        name: '',
        kind: 'group',
        participants: [],
        createdAt: 0,
        createdBy: '',
        ...overrides,
    };
}

export async function run() {
    // 1. A complete entry parses to its PublicRoomInfo shape; unknown extras
    //    (inviteKey, messages, isPublic) are dropped.
    const [parsed] = parsePublicRooms([completeEntry()]);
    deepEqual(parsed, {
        id: 'grp:1_1',
        name: 'HQ',
        kind: 'group',
        participants: [
            { uid: 'p1', name: 'Alpha', presence: 'available' },
            { uid: 'p2', name: 'Bravo', presence: 'minimized' },
            { uid: 'p3', name: 'Charlie', presence: 'offline' },
        ],
        createdAt: 100,
        createdBy: 'p1',
        lastActivity: 200,
    }, 'a complete entry parses to its PublicRoomInfo shape');
    ok(
        !('inviteKey' in parsed) && !('messages' in parsed) && !('isPublic' in parsed),
        'unknown extras must not leak into the parsed room',
    );

    // 2. A bare entry keeps only its id and the safe defaults.
    const [bare] = parsePublicRooms([{ id: 'grp:2_2' }]);
    deepEqual(bare, {
        id: 'grp:2_2',
        name: '',
        kind: 'group',
        participants: [],
        createdAt: 0,
        createdBy: '',
    }, 'a bare entry keeps only its id and safe defaults');
    equal(bare.lastActivity, undefined, 'a missing lastActivity stays absent');

    // 3. Non-scalar or non-finite fields fall back to defaults instead of
    //    corrupting the list.
    const [coerced] = parsePublicRooms([{
        id: 'grp:3_3',
        name: 42,
        participants: 'nope',
        createdAt: Number.NaN,
        createdBy: 7,
        lastActivity: Infinity,
    }]);
    deepEqual(coerced, {
        id: 'grp:3_3',
        name: '',
        kind: 'group',
        participants: [],
        createdAt: 0,
        createdBy: '',
    }, 'non-scalar fields fall back to defaults');
    equal(coerced.lastActivity, undefined, 'a non-finite lastActivity is dropped');

    // 4. Entries the game should not have sent are skipped.
    deepEqual(
        parsePublicRooms([
            'nope',
            null,
            42,
            { name: 'no id' },
            { id: '' },
            { id: 7 },
            completeEntry(),
        ]).map(room => room.id),
        ['grp:1_1'],
        'unusable entries are skipped',
    );

    // 5. Participants without a usable uid are skipped.
    const [mixed] = parsePublicRooms([{
        id: 'grp:4_4',
        participants: [
            { uid: 'ok', name: 'Kept', presence: 'available' },
            { name: 'no uid' },
            { uid: '' },
            { uid: 9 },
            'nope',
            null,
        ],
        createdAt: 1,
        createdBy: 'ok',
    }]);
    deepEqual(
        mixed.participants,
        [{ uid: 'ok', name: 'Kept', presence: 'available' }],
        'participants without a usable uid are skipped',
    );

    // 6. Newest activity first; lastActivity falls back to createdAt; the id
    //    breaks ties; the input array is not mutated.
    const a = makeRoom({ id: 'grp:a', createdAt: 10, lastActivity: 300 });
    const b = makeRoom({ id: 'grp:b', createdAt: 10, lastActivity: 500 });
    const c = makeRoom({ id: 'grp:c', createdAt: 400 });
    const d = makeRoom({ id: 'grp:d', createdAt: 10, lastActivity: 500 });
    const input = [a, c, d, b];
    const sorted = sortPublicRooms(input);
    deepEqual(
        sorted.map(room => room.id),
        ['grp:b', 'grp:d', 'grp:c', 'grp:a'],
        'rooms sort by activity newest first, id breaking ties',
    );
    ok(
        sorted[0] === b && sorted[1] === d && sorted[2] === c && sorted[3] === a,
        'sorting returns the same room objects',
    );
    deepEqual(
        input.map(room => room.id),
        ['grp:a', 'grp:c', 'grp:d', 'grp:b'],
        'sorting must not mutate the input array',
    );

    // 7. The section drops rooms the local player already has.
    deepEqual(
        filterPublicRoomSection([a, b], new Set(['grp:b'])).map(room => room.id),
        ['grp:a'],
        'joined rooms are hidden from the section',
    );

    // 8. The same rule derived from the room summary list.
    deepEqual(
        prunePublicRooms(
            [a, b],
            [{ id: 'grp:b', kind: 'group', name: '', participants: [], createdAt: 0, createdBy: '' }],
        ).map(room => room.id),
        ['grp:a'],
        'summaries prune the matching public rooms',
    );

    // 9. The section search matches names and participant names,
    //    case-insensitively; an empty query matches everything.
    const named = makeRoom({
        id: 'grp:s',
        name: 'Alpha Bravo',
        participants: [{ uid: 'u1', name: 'Echo Charlie', presence: 'offline' }],
        createdAt: 1,
        createdBy: 'u1',
    });
    ok(publicRoomMatchesSearch('', named), 'an empty query matches everything');
    ok(publicRoomMatchesSearch('   ', named), 'a whitespace query matches everything');
    ok(publicRoomMatchesSearch('alpha', named), 'the room name matches case-insensitively');
    ok(publicRoomMatchesSearch('eCHo', named), 'a participant name matches');
    ok(!publicRoomMatchesSearch('delta', named), 'an unrelated query does not match');

    // 10. Degenerate input.
    deepEqual(parsePublicRooms(undefined), [], 'parsing undefined yields nothing');
    deepEqual(parsePublicRooms('nope'), [], 'parsing a string yields nothing');
    deepEqual(sortPublicRooms([]), [], 'sorting nothing yields nothing');
    deepEqual(filterPublicRoomSection([], new Set()), [], 'filtering nothing yields nothing');
    deepEqual(prunePublicRooms([], []), [], 'pruning nothing yields nothing');
}
