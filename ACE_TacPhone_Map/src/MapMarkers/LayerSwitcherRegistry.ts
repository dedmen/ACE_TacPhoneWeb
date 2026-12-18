/**
 * Generic extension point for the map layer switcher.
 *
 * Map add-ons (markers, later GPS, ...) register a section here. LayerSwitcher
 * renders every registered section and lets each section claim the map layers
 * it owns, so marker channel layers never leak into the generic layer list.
 */

import { createExternalStore } from '@ace-tacphone/api';

import type { ReactNode } from 'react';
import type OlMap from 'ol/Map';
import type BaseLayer from 'ol/layer/Base';

export interface LayerSwitcherLayer {
    id: string;
    title: string;
    visible: boolean;
    layer: BaseLayer;
}

export interface LayerSwitcherSectionProps {
    map: OlMap | null;
    layers: ReadonlyArray<LayerSwitcherLayer>;
    setLayerVisible(layer: LayerSwitcherLayer, visible: boolean): void;
}

export interface LayerSwitcherSection {
    id: string;
    /** Lower values render first. */
    order?: number;
    /** Return true for layers this section renders itself. */
    ownsLayer?(layer: BaseLayer): boolean;
    render(props: LayerSwitcherSectionProps): ReactNode;
}

const EMPTY_SECTIONS: ReadonlyArray<LayerSwitcherSection> = [];

export class LayerSwitcherRegistry {
    private readonly sections = new Map<string, LayerSwitcherSection>();
    private readonly store = createExternalStore<ReadonlyArray<LayerSwitcherSection>>(() => EMPTY_SECTIONS);

    public getSnapshot = (): ReadonlyArray<LayerSwitcherSection> => this.store.getSnapshot();

    public subscribeToSnapshot = (listener: () => void): (() => void) =>
        this.store.subscribeToSnapshot(listener);

    public register(section: LayerSwitcherSection): () => void {
        this.sections.set(section.id, section);
        this.rebuild();

        return () => {
            if (this.sections.get(section.id) !== section) {
                return;
            }

            this.sections.delete(section.id);
            this.rebuild();
        };
    }

    private rebuild(): void {
        this.store.commit(() => [...this.sections.values()]
            .sort((left, right) => (left.order ?? 0) - (right.order ?? 0) || left.id.localeCompare(right.id)));
    }
}
