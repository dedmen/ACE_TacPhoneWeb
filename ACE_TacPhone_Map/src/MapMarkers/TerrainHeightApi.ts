/**
 * Runtime check for a single map position: a pair of finite numbers.
 */
function isPoint(value: unknown): value is [number, number] {
    return (
        Array.isArray(value) &&
        typeof value[0] === 'number' &&
        Number.isFinite(value[0]) &&
        typeof value[1] === 'number' &&
        Number.isFinite(value[1])
    );
}

/**
 * The most positions one `GetTerrainHeight` request may carry. The game answers
 * one number per position, so a bigger batch would be a multi-megabyte reply
 * for no gain; the game side rejects requests above this count.
 *
 * Mirrors `TERRAIN_HEIGHT_MAX_POINTS` in `apps/map/script_component.hpp` —
 * change both when the cap moves.
 *
 * `resolveTerrainHeights` splits into sub-requests of
 * {@link TERRAIN_HEIGHT_REQUEST_CHUNK_SIZE}, so it never reaches the cap on its
 * own.
 */
export const MAX_TERRAIN_HEIGHT_POINTS = 1024;

/** Positions per sub-request when `resolveTerrainHeights` batches many points. */
export const TERRAIN_HEIGHT_REQUEST_CHUNK_SIZE = 256;

/**
 * Fetches the terrain height for every requested map position.
 *
 * The heights are in meters above sea level and come back in the same order as
 * the requested coordinates, which are in the map projection (the same
 * coordinate space the marker layer uses for its features).
 *
 * All positions are sent in a single request, so callers can batch a whole
 * polyline (or any other set of points) instead of asking for one height at a
 * time. The game side is the `getTerrainHeight` handler in
 * `fnc_processBrowserRequest.sqf`; it answers with an array of numbers, one per
 * position.
 *
 * Throws synchronously when the input is empty, above
 * {@link MAX_TERRAIN_HEIGHT_POINTS}, or contains anything that is not a pair of
 * finite numbers, and rejects when the game replies with anything that is not
 * an array of finite numbers of the expected length (an error hashmap from the
 * game included). Errors are not caught or logged here: the caller decides how
 * to handle them.
 */
export function getTerrainHeights(
    positions: ReadonlyArray<readonly [number, number]>,
): Promise<number[]> {
    if (positions.length === 0) {
        throw new Error('At least one position is needed to fetch terrain heights');
    }
    if (positions.length > MAX_TERRAIN_HEIGHT_POINTS) {
        throw new Error(`At most ${MAX_TERRAIN_HEIGHT_POINTS} positions can be requested per terrain height batch`);
    }
    if (!positions.every(isPoint)) {
        throw new Error('Terrain heights need valid positions');
    }

    // Fresh arrays so the caller's input is never mutated or shared.
    const requestPositions: number[][] = [];
    for (const position of positions) {
        requestPositions.push([position[0], position[1]]);
    }

    return window.TacPhone.networking.Request({
        a: 'ACE_TacPhone_Map',
        c: 'GetTerrainHeight',
        positions: requestPositions,
    }).then((result) => {
        const heights = result as unknown;
        // The game answers an error hashmap ({"ok": false, "error": ...})
        // instead of an array when the request is malformed.
        if (!Array.isArray(heights)) {
            throw new Error('Game returned invalid terrain heights: expected an array of numbers');
        }
        if (heights.length !== positions.length) {
            throw new Error('Game returned invalid terrain heights: expected one height per position');
        }
        for (const height of heights) {
            if (typeof height !== 'number' || !Number.isFinite(height)) {
                throw new Error('Game returned invalid terrain heights: expected finite numbers');
            }
        }
        return heights as number[];
    });
}

/**
 * Terrain heights for the current page session, keyed by whole-meter map
 * coordinate. Terrain does not change while the page is open, so a point only
 * has to be requested once, even across drawing previews and marker overlays.
 */
const terrainHeightCache = new Map<string, number>();

/**
 * A long freehand stroke covers many whole-meter points; bound the cache and
 * evict the oldest entries (a Map iterates in insertion order).
 */
const TERRAIN_HEIGHT_CACHE_LIMIT = 4096;

/** Positions another caller's batched request is still resolving. */
const inFlightHeights = new Map<string, Promise<number>>();

function terrainHeightKey(x: number, y: number): string {
    return `${Math.round(x)},${Math.round(y)}`;
}

export function getCachedTerrainHeight(x: number, y: number): number | undefined {
    return terrainHeightCache.get(terrainHeightKey(x, y));
}

export function setCachedTerrainHeight(x: number, y: number, height: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(height)) {
        return;
    }

    const key = terrainHeightKey(x, y);
    if (!terrainHeightCache.has(key)) {
        while (terrainHeightCache.size >= TERRAIN_HEIGHT_CACHE_LIMIT) {
            const oldest = terrainHeightCache.keys().next().value;
            if (oldest === undefined) {
                break;
            }
            terrainHeightCache.delete(oldest);
        }
    }
    terrainHeightCache.set(key, height);
}

/**
 * Resolves heights using the shared cache and bounded batched requests for the
 * missing positions. Returns one height per input position (or null when the
 * input is invalid). Rejects only when the batched game requests fail.
 *
 * Duplicate positions are requested once and the heights fan out to every
 * input index; the missing positions are split into sub-requests of at most
 * {@link TERRAIN_HEIGHT_REQUEST_CHUNK_SIZE} points, so a long polyline becomes
 * several small batches instead of one multi-megabyte request.
 *
 * Positions already covered by a concurrent caller's in-flight batch are
 * awaited from that batch instead of being requested a second time.
 */
export async function resolveTerrainHeights(
    positions: ReadonlyArray<readonly [number, number]>,
): Promise<Array<number | null>> {
    const results: Array<number | null> = positions.map(() => null);
    const pendingResults: Array<{ index: number; height: Promise<number> }> = [];
    // Keyed by whole-meter coordinate, so duplicates in one call share one
    // requested height instead of being asked twice.
    const missingByKey = new Map<string, { position: [number, number]; indices: number[] }>();

    for (let index = 0; index < positions.length; index++) {
        const position = positions[index];
        if (!isPoint(position)) {
            continue;
        }

        const cached = getCachedTerrainHeight(position[0], position[1]);
        if (cached !== undefined) {
            results[index] = cached;
            continue;
        }

        const key = terrainHeightKey(position[0], position[1]);
        const inFlight = inFlightHeights.get(key);
        if (inFlight !== undefined) {
            pendingResults.push({ index, height: inFlight });
            continue;
        }

        const missing = missingByKey.get(key);
        if (missing) {
            missing.indices.push(index);
        } else {
            missingByKey.set(key, { position: [position[0], position[1]], indices: [index] });
        }
    }

    if (missingByKey.size === 0) {
        for (const pending of pendingResults) {
            results[pending.index] = await pending.height;
        }
        return results;
    }

    const missingPositions = [...missingByKey.values()].map((entry) => entry.position);
    const chunks: Array<Array<[number, number]>> = [];
    for (let start = 0; start < missingPositions.length; start += TERRAIN_HEIGHT_REQUEST_CHUNK_SIZE) {
        chunks.push(missingPositions.slice(start, start + TERRAIN_HEIGHT_REQUEST_CHUNK_SIZE));
    }

    const keyed = Promise.all(chunks.map((chunk) => getTerrainHeights(chunk))).then((chunkResults) => {
        // One array of heights per chunk; flatten back to the input order.
        const heights: number[] = [];
        for (const chunkHeights of chunkResults) {
            for (const height of chunkHeights) {
                heights.push(height);
            }
        }
        const byKey = new Map<string, number>();
        for (let index = 0; index < heights.length; index += 1) {
            const position = missingPositions[index];
            byKey.set(terrainHeightKey(position[0], position[1]), heights[index]);
        }
        return byKey;
    });

    // Register the per-position promises before the batches settle, so callers
    // arriving while they are in flight latch onto the same requests.
    const batchKeys: string[] = [];
    for (const entry of missingByKey.values()) {
        const key = terrainHeightKey(entry.position[0], entry.position[1]);
        batchKeys.push(key);
        inFlightHeights.set(key, keyed.then((byKey) => {
            const height = byKey.get(key);
            // The key came from this batch, so this is defensive only.
            if (height === undefined) {
                throw new Error('Game returned invalid terrain heights');
            }
            return height;
        }));
    }
    void keyed.catch(() => {
        for (const key of batchKeys) {
            inFlightHeights.delete(key);
        }
    });

    const byKey = await keyed;
    for (const key of batchKeys) {
        inFlightHeights.delete(key);
    }

    for (const entry of missingByKey.values()) {
        const height = byKey.get(terrainHeightKey(entry.position[0], entry.position[1]));
        if (height === undefined) {
            continue;
        }
        for (const index of entry.indices) {
            results[index] = height;
        }
        setCachedTerrainHeight(entry.position[0], entry.position[1], height);
    }

    for (const pending of pendingResults) {
        results[pending.index] = await pending.height;
    }

    return results;
}
