import { useEffect, useState } from 'react';

/** Reads the local player UID, or `''` before `gameInfo` has loaded it. */
function readLocalPlayerUid(): string {
    try {
        return window.TacPhone.gameInfo.get()?.playerUid ?? '';
    } catch {
        return '';
    }
}

/**
 * The local player UID (`gameInfo.playerUid`), updated when the game info
 * snapshot arrives. This is the id the server stores as `requesterUid` and
 * keys the role map by, so it drives the "Mine" badge, the requester's cancel
 * permission and the own-request toasts; `''` until it is known. Never falls
 * back to `gameInfo.playerId`: the two are different namespaces.
 *
 * A failed `GetGameInfo` (M-13) would leave the page without an identity for
 * its whole life, so a reconnect with an empty UID refreshes the snapshot.
 */
export function useLocalPlayerUid(): string {
    const [playerUid, setPlayerUid] = useState(readLocalPlayerUid);

    useEffect(() => {
        if (playerUid !== '') return;

        let active = true;

        void window.TacPhone.gameInfo.whenReady()
            .then(info => {
                if (active && info.playerUid !== '') setPlayerUid(info.playerUid);
            })
            .catch(error => {
                // M-13: the UID stays '' until a later success; the reconnect
                // effect below retries, so the rejection only needs a log.
                console.warn('Logistics: could not load the game info:', error);
            });

        return () => {
            active = false;
        };
    }, [playerUid]);

    useEffect(() => {
        if (playerUid !== '') return;

        let active = true;
        const unsubscribe = window.TacPhone.networking.OnConnectionChange((connected) => {
            if (!active || !connected) return;
            if (window.TacPhone.gameInfo.get()?.playerUid) return;

            void window.TacPhone.gameInfo.refresh()
                .then(info => {
                    if (active && info.playerUid !== '') setPlayerUid(info.playerUid);
                })
                .catch(error => {
                    // M-13: same as the whenReady rejection above — the next
                    // reconnect retries the refresh.
                    console.warn('Logistics: could not refresh the game info:', error);
                });
        });

        return () => {
            active = false;
            unsubscribe();
        };
    }, [playerUid]);

    return playerUid;
}
