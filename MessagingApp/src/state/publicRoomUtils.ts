/**
 * Pure helpers over the public room list.
 *
 * The game sends the list as raw JSON in `PublicRooms.State` pushes; these
 * helpers parse, sort and filter it so the store and the panel share one set
 * of rules. Everything here is side-effect free and works on immutable
 * snapshots.
 */

import type {
    ChatParticipant,
    ChatPresence,
    ChatRoomSummary,
    PublicRoomInfo,
} from '../api';

/** Presence values the game reports for a participant. */
const KNOWN_PRESENCE: readonly ChatPresence[] = ['available', 'minimized', 'offline'];

/** Type guard for a game-supplied presence value. */
export function isKnownPresence(value: unknown): value is ChatPresence {
    return KNOWN_PRESENCE.includes(value as ChatPresence);
}

/**
 * Validates a game-supplied presence value; anything unknown falls back to
 * `offline`. An unvalidated value would reach the label lookup and throw at
 * render, so every roster/presence input is normalized at the store boundary.
 */
export function normalizePresence(value: unknown): ChatPresence {
    return isKnownPresence(value) ? value : 'offline';
}

/** One public room entry, or undefined when the entry is unusable. */
function parsePublicRoom(raw: unknown): PublicRoomInfo | undefined {
    if (typeof raw !== 'object' || raw === null) return undefined;

    const entry = raw as Record<string, unknown>;
    if (typeof entry.id !== 'string' || entry.id.length === 0) return undefined;

    const participants: ChatParticipant[] = [];
    if (Array.isArray(entry.participants)) {
        for (const candidate of entry.participants) {
            if (typeof candidate !== 'object' || candidate === null) continue;

            const participant = candidate as Record<string, unknown>;
            if (typeof participant.uid !== 'string' || participant.uid.length === 0) continue;

            participants.push({
                uid: participant.uid,
                name: typeof participant.name === 'string' ? participant.name : '',
                presence: normalizePresence(participant.presence),
            });
        }
    }

    const room: PublicRoomInfo = {
        id: entry.id,
        name: typeof entry.name === 'string' ? entry.name : '',
        kind: 'group',
        participants,
        createdAt: typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt)
            ? entry.createdAt
            : 0,
        createdBy: typeof entry.createdBy === 'string' ? entry.createdBy : '',
    };

    // Optional on the type: keep it only when the game sent a usable value,
    // so the consumers can fall back to `createdAt`.
    const lastActivity = entry.lastActivity;
    if (typeof lastActivity === 'number' && Number.isFinite(lastActivity)) {
        room.lastActivity = lastActivity;
    }

    return room;
}

/**
 * Parses a raw `PublicRooms.State` payload, skipping entries the game should
 * not have sent (non-objects, missing id) and dropping unknown fields.
 */
export function parsePublicRooms(raw: unknown): PublicRoomInfo[] {
    if (!Array.isArray(raw)) return [];

    const rooms: PublicRoomInfo[] = [];
    for (const entry of raw) {
        const room = parsePublicRoom(entry);
        if (room) rooms.push(room);
    }

    return rooms;
}

/** Sort key of a public room: last activity, otherwise creation time. */
function publicRoomActivity(room: PublicRoomInfo): number {
    return room.lastActivity ?? room.createdAt;
}

/**
 * Returns a new array sorted by activity, newest first, with `id` breaking
 * ties.
 *
 * The input array is never mutated: store snapshots are immutable, and
 * `useSyncExternalStore` compares references.
 */
export function sortPublicRooms(rooms: readonly PublicRoomInfo[]): PublicRoomInfo[] {
    return [...rooms].sort((left, right) => {
        const delta = publicRoomActivity(right) - publicRoomActivity(left);
        if (delta !== 0) return delta;

        return left.id.localeCompare(right.id);
    });
}

/** Drops the rooms the local player already has, so the section only lists joinable rooms. */
export function filterPublicRoomSection(
    rooms: readonly PublicRoomInfo[],
    joinedRoomIds: ReadonlySet<string>,
): PublicRoomInfo[] {
    return rooms.filter(room => !joinedRoomIds.has(room.id));
}

/**
 * Drops the rooms the local player already has, derived from the room summary
 * list (ids only).
 */
export function prunePublicRooms(
    publicRooms: readonly PublicRoomInfo[],
    roomSummaries: readonly ChatRoomSummary[],
): PublicRoomInfo[] {
    const joinedRoomIds = new Set(roomSummaries.map(room => room.id));
    return publicRooms.filter(room => !joinedRoomIds.has(room.id));
}

/**
 * Case-insensitive substring test over the room name and every participant
 * name; an empty query matches everything.
 */
export function publicRoomMatchesSearch(query: string, room: PublicRoomInfo): boolean {
    const needle = query.trim().toLowerCase();
    if (needle === '') return true;

    return room.name.toLowerCase().includes(needle)
        || room.participants.some(participant => participant.name.toLowerCase().includes(needle));
}
