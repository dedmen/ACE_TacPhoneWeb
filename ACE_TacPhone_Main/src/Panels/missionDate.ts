// The mission's own date for the status strip, as a page-wide snapshot.
//
// Two sources write it, both game-side: `Host.Date` pushes whenever the
// in-game minute changes (see XEH_postInit), and every connection fetches
// the current value once through `main/GetDate` (StatusBar). The whole SQF
// `date` value is kept — [year, month, day, hour, minute] — not just the
// clock part, so other surfaces can use the rest. There is no real-time
// fallback: the phone lives inside the mission, so a date it cannot fix yet
// reads "--:--" instead of the machine's time.

/** SQF `date`: [year, month, day, hour, minute], 24 h clock. */
export type MissionDate = [number, number, number, number, number];

let date: MissionDate | null = null;
const listeners = new Set<() => void>();

export function setMissionDate(next: MissionDate): void {
    // An unchanged date is the common case (a re-fetch after a reconnect);
    // re-rendering for it would be pure churn.
    if (date && date.every((value, index) => value === next[index]))
        return;

    date = next;

    for (const listener of listeners)
        listener();
}

export function getMissionDate(): MissionDate | null {
    return date;
}

export function subscribeMissionDate(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}