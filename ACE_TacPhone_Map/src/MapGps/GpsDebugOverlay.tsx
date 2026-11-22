/**
 * Debug-only route-planning overlay UI of the GPS panel.
 *
 * `GpsOverlay` renders this only when the game reports a debug build
 * (`gameInfo.isDebug()`), so in a normal build nothing here is mounted and
 * the dialog code beyond that flag check does not run. It owns the debug
 * dialog (cost/height overlays, slope toggle, overlay alpha, viewport scan
 * and the hover readout), the map listeners behind the hover sampling, and
 * keeps the {@link GpsModule} overlay in sync with the dialog state,
 * re-applying it whenever the module is (re)created. The canvas painters
 * themselves live in `GpsDebugOverlay.ts` and are consumed by the module.
 * The dialog labels are plain English on purpose.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type OlMap from 'ol/Map';

import { DEBUG_OVERLAY_ALPHA, type DebugSample } from './GpsDebugOverlay.ts';
import type { GpsModule } from './GpsModule';
import type { GpsDebugOverlayMode } from './GpsTypes';
import styles from './GpsStyles.module.scss';

export interface GpsDebugOverlayProps {
    map: OlMap;
    module: GpsModule | null;
}

export const GpsDebugOverlay = ({ map, module }: GpsDebugOverlayProps) => {
    const [debugOpen, setDebugOpen] = useState(false);
    const [costOverlay, setCostOverlay] = useState(false);
    const [heightOverlay, setHeightOverlay] = useState(false);
    const [ignoreSlope, setIgnoreSlope] = useState(false);
    const [overlayAlpha, setOverlayAlpha] = useState(DEBUG_OVERLAY_ALPHA);
    const [debugScanning, setDebugScanning] = useState(false);
    const [debugSample, setDebugSample] = useState<DebugSample | null>(null);

    const debugMode = useMemo<GpsDebugOverlayMode>(() => {
        if (costOverlay && heightOverlay) {
            return 'both';
        }
        if (costOverlay) {
            return 'cost';
        }
        return heightOverlay ? 'height' : 'none';
    }, [costOverlay, heightOverlay]);

    const scanDebugViewport = useCallback(() => {
        const mode: GpsDebugOverlayMode = costOverlay || heightOverlay ? debugMode : 'cost';
        if (!costOverlay && !heightOverlay) {
            setCostOverlay(true);
        }
        setDebugScanning(true);
        const scan = module?.scanDebugViewport(mode) ?? Promise.resolve(false);
        void scan.finally(() => {
            setDebugScanning(false);
        });
    }, [module, costOverlay, heightOverlay, debugMode]);

    // Applies the current dialog choice to the module, also right after the
    // module is (re)created (StrictMode remount or a new map).
    useEffect(() => {
        module?.setDebugOverlay(debugMode, !ignoreSlope, overlayAlpha);
    }, [module, debugMode, ignoreSlope, overlayAlpha]);

    // Hover sampling: read the debug grid under the pointer while the dialog
    // is open and an overlay is active.
    useEffect(() => {
        if (!debugOpen || (!costOverlay && !heightOverlay)) {
            return undefined;
        }

        const viewport = map.getViewport();
        const onMove = (event: PointerEvent): void => {
            const coordinate = map.getEventCoordinate(event);
            setDebugSample(module?.getDebugSampleAt([coordinate[0], coordinate[1]]) ?? null);
        };
        const onLeave = (): void => setDebugSample(null);

        viewport.addEventListener('pointermove', onMove);
        viewport.addEventListener('pointerleave', onLeave);
        return () => {
            viewport.removeEventListener('pointermove', onMove);
            viewport.removeEventListener('pointerleave', onLeave);
        };
    }, [map, module, debugOpen, costOverlay, heightOverlay]);

    return (
        <>
            <button
                type="button"
                className={styles.debugLauncher}
                aria-pressed={debugOpen}
                data-testid="gps-debug-toggle"
                onClick={() => setDebugOpen((open) => !open)}
            >
                DBG
            </button>

            {debugOpen && (
                <div className={styles.debugPanel} data-testid="gps-debug-panel">
                    <div className={styles.debugTitle}>Route debug</div>
                    <label className={styles.debugRow}>
                        <input
                            type="checkbox"
                            checked={costOverlay}
                            onChange={(event) => setCostOverlay(event.target.checked)}
                        />
                        Cost overlay
                    </label>
                    <label className={styles.debugRow}>
                        <input
                            type="checkbox"
                            checked={heightOverlay}
                            onChange={(event) => setHeightOverlay(event.target.checked)}
                        />
                        Height overlay
                    </label>
                    <label className={styles.debugRow}>
                        <input
                            type="checkbox"
                            checked={ignoreSlope}
                            onChange={(event) => setIgnoreSlope(event.target.checked)}
                        />
                        Ignore slope influence
                    </label>
                    <label className={styles.debugRow}>
                        <span>Alpha</span>
                        <input
                            type="range"
                            min="5"
                            max="100"
                            step="5"
                            value={Math.round(overlayAlpha * 100)}
                            onChange={(event) => {
                                setOverlayAlpha(Number(event.target.value) / 100);
                            }}
                        />
                        <span>{Math.round(overlayAlpha * 100)}%</span>
                    </label>
                    <button
                        type="button"
                        className={styles.debugAction}
                        data-testid="gps-debug-scan"
                        disabled={debugScanning}
                        onClick={scanDebugViewport}
                    >
                        {debugScanning ? 'Scanning...' : 'Scan current view'}
                    </button>
                    {debugSample && (costOverlay || heightOverlay) && (
                        <div className={styles.debugReadout} data-testid="gps-debug-readout">
                            {heightOverlay && (
                                <div>
                                    Height:{' '}
                                    {debugSample.height === null
                                        ? '--'
                                        : `${debugSample.height.toFixed(1)} m`}
                                </div>
                            )}
                            {costOverlay && (
                                <div>
                                    Cost:{' '}
                                    {debugSample.cost === null
                                        ? '--'
                                        : `${debugSample.cost.toFixed(4)} s/m`}
                                </div>
                            )}
                            <div>Surface: {debugSample.surface ?? '--'}</div>
                            <div>Passable: {debugSample.passable ? 'yes' : 'no'}</div>
                            <div>Slope x{debugSample.slope.toFixed(2)}</div>
                        </div>
                    )}
                </div>
            )}
        </>
    );
};
