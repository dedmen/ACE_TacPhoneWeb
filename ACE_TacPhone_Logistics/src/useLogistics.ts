// Render-facing read of the page-wide `logisticsModule`.
//
// The panel and the dialog render from this snapshot instead of the module's
// mutable fields: `notify()` replaces the snapshot with a new identity, so
// every module change invalidates the rendered subtree. Reading the fields
// directly during render let the React Compiler memoize the queue view on the
// local values it saw at first render — with an empty queue none of them
// ever changed identity, and the `connected: false` banner of the first
// render stayed frozen after the transport connected (the boot-banner bug).
//
// Event-time logic (effects, handlers, the dialog's keep-open-until-upsert
// subscription) keeps reading the live fields; it must not be routed through
// the snapshot or it would see a value from the previous notify.

import { useSyncExternalStore } from 'react';

import type { LogisticsSnapshot } from './LogisticsModule';
import { logisticsModule } from './LogisticsModule';

export function useLogistics(): LogisticsSnapshot {
    return useSyncExternalStore(
        logisticsModule.subscribeToSnapshot,
        logisticsModule.getSnapshot,
    );
}
