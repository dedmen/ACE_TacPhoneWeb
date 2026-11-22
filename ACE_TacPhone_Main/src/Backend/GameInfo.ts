// Mission-static game information requested once per phone page load.
//
// Apps read it through window.TacPhone.gameInfo and should use whenReady()
// before relying on the values. The snapshot is cached; it intentionally has
// no change subscription. `refresh()` re-requests it after a failure (for
// example a transport that was not ready yet) or on a reconnect.

import type { GameInfo, GameInfoApi } from '@ace-tacphone/api';
import { networking } from './Networking';
import { withTimeout } from './Internal';

const GAME_INFO_TIMEOUT_MS = 10_000;

/** Delay before the one automatic retry of a failed `GetGameInfo`. */
const GAME_INFO_RETRY_DELAY_MS = 2_000;

const FALLBACK_GAME_INFO: GameInfo = Object.freeze({
    multiplayer: false,
    playerId: '',
    playerUid: '',
    missionName: '',
    terrainName: '',
    gameVersion: '',
    debug: false,
});

/** Identity fields arrive as strings; anything else is dropped, not stringified. */
function identityString(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function parseGameInfo(raw: object): GameInfo {
    const value = raw as Partial<Record<keyof GameInfo, unknown>>;

    return Object.freeze({
        multiplayer: value.multiplayer === true,
        playerId: identityString(value.playerId),
        playerUid: identityString(value.playerUid),
        missionName: identityString(value.missionName),
        terrainName: identityString(value.terrainName),
        gameVersion: identityString(value.gameVersion),
        debug: value.debug === true,
    });
}

class GameInfoStore implements GameInfoApi {
    private info: GameInfo | undefined;
    private loading: Promise<GameInfo> | undefined;

    public get(): GameInfo | undefined {
        return this.info;
    }

    public isDebug(): boolean {
        return this.info?.debug === true;
    }

    public whenReady(): Promise<GameInfo> {
        if (this.info) {
            return Promise.resolve(this.info);
        }

        if (!this.loading) {
            this.loading = this.load();
        }

        return this.loading;
    }

    /**
     * Requests the snapshot again (M-13): a failed first `GetGameInfo` must not
     * stay an empty identity for the rest of the page's life. A load that is
     * already in flight is shared instead of duplicated, and the call never
     * rejects (a failed retry settles on the fallback snapshot).
     */
    public refresh(): Promise<GameInfo> {
        if (this.loading && this.info === undefined) {
            return this.loading;
        }

        this.loading = undefined;
        this.info = undefined;

        return this.whenReady();
    }

    private async load(): Promise<GameInfo> {
        let info: GameInfo;

        try {
            info = await this.request();
        } catch (error) {
            // One automatic retry: the usual cause is a transport that was not
            // ready yet (relay handshake, a slow page start), which clears up.
            console.warn('TacPhone could not load global game info; retrying once.', error);

            try {
                await new Promise(resolve => setTimeout(resolve, GAME_INFO_RETRY_DELAY_MS));
                info = await this.request();
            } catch (retryError) {
                console.warn('TacPhone could not load global game info; assuming singleplayer.', retryError);
                info = FALLBACK_GAME_INFO;
            }
        }

        this.info = info;
        return info;
    }

    private request(): Promise<GameInfo> {
        return withTimeout(
            networking.Request({ a: 'main', c: 'GetGameInfo' }),
            GAME_INFO_TIMEOUT_MS,
            'GetGameInfo',
        ).then(parseGameInfo);
    }
}

export const gameInfo = new GameInfoStore();
export { GameInfoStore };
