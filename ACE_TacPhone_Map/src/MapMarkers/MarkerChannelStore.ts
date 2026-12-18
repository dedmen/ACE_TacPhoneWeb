/**
 * Small external store that mirrors the marker module's channel state for the
 * LayerSwitcher. The marker overlay owns the module and updates this store;
 * LayerSwitcher subscribes and calls setActiveChannel directly.
 *
 * When no marker module is attached the store reports `enabled: false`, so the
 * layer switcher shows no chat-channel or active-channel UI.
 */

import { createExternalStore } from '@ace-tacphone/api';

import type { MarkerModule } from './MarkerModule';

export interface MarkerChannelsSnapshot {
    enabled: boolean;
    multiplayer: boolean;
    activeChannel: number;
    activeChannelLabel: string;
}

const DISABLED_SNAPSHOT: MarkerChannelsSnapshot = {
    enabled: false,
    multiplayer: false,
    activeChannel: 3,
    activeChannelLabel: '',
};

export class MarkerChannelStore {
    private module: MarkerModule | null = null;
    private snapshot: MarkerChannelsSnapshot = DISABLED_SNAPSHOT;
    private readonly store = createExternalStore<MarkerChannelsSnapshot>(() => this.snapshot);

    public getSnapshot = (): MarkerChannelsSnapshot => this.store.getSnapshot();

    public subscribeToSnapshot = (listener: () => void): (() => void) =>
        this.store.subscribeToSnapshot(listener);

    public attach(module: MarkerModule): void {
        // The overlay pairs attach/detach in one effect, so a live module here
        // means a broken pairing: surface it instead of overwriting silently.
        if (this.module !== null) {
            console.warn('MarkerChannelStore.attach called while a module is still attached');
        }

        this.module = module;
        this.update();
    }

    public detach(module: MarkerModule): void {
        if (this.module !== module) {
            return;
        }

        this.module = null;
        this.update();
    }

    public setActiveChannel(channel: number): void {
        this.module?.setActiveChannel(channel);
        this.update();
    }

    public update(): void {
        const module = this.module;
        const next: MarkerChannelsSnapshot = module
            ? {
                enabled: true,
                multiplayer: module.isMultiplayer(),
                activeChannel: module.getActiveChannel(),
                activeChannelLabel: module.getChannelLabel(module.getActiveChannel()),
            }
            : DISABLED_SNAPSHOT;

        if (
            next.enabled === this.snapshot.enabled
            && next.multiplayer === this.snapshot.multiplayer
            && next.activeChannel === this.snapshot.activeChannel
            && next.activeChannelLabel === this.snapshot.activeChannelLabel
        ) {
            return;
        }

        this.snapshot = next;
        this.store.commit(() => this.snapshot);
    }
}
