// Canvas host for the Air HUD.
//
// - Sizing: a ResizeObserver on the parent tracks the CSS size; the backing
//   store is multiplied by window.devicePixelRatio and the context is scaled
//   with setTransform, so all drawing happens in CSS pixels.
// - Loop: requestAnimationFrame at display refresh. Paused while the document
//   is hidden or the canvas is not visible (offsetParent null / zero width);
//   resumed on visibilitychange, resize, and every re-render (a background
//   flexlayout tab becomes visible without either of the first two events,
//   but a 5 Hz anim push re-renders the panel, which re-asserts the loop).
// - Per frame: derive the playhead, pick the state sample, build the frame,
//   draw it. The options prop is read through a ref so an option change
//   re-draws the next frame without remounting the canvas.
//
// Mission-time source for the playhead: the TacPhone host exposes no mission
// clock, so the playhead is derived from the stream itself: the newest
// sample's `t` advanced by its arrival age, trailed by PLAYBACK_LAG_MS (the
// relay budget the plan budgets for interpolation).

import React from 'react';

import { t } from './i18n';
import { buildHudFrame } from './hudViewModel';
import { drawHudFrame } from './hudRenderer';
import { getHudTheme, scaleForSizeMode } from './hudTheme';
import { PLAYBACK_LAG_MS } from './streamBuffer';
import type { AnimPayload, HudBadges, HudOptions, StatePayload } from './types';
import { vehicleModule } from './VehicleModule';
import { vehicleTestHooks } from './testHook';
import styles from './VehiclePanel.module.scss';

interface HudCanvasProps {
    /** Live HUD options; changes must not remount the canvas. */
    options: HudOptions;
}

/** The newest stored sample, or null when the buffer is empty. */
function newestState(): StatePayload | null {
    // sampleAt clamps the playhead to the newest sample (plus the
    // MAX_PLAYHEAD_AHEAD_MS budget) and returns it unchanged, so +Infinity is
    // a safe "give me the latest" query.
    return vehicleModule.sampleState(Number.POSITIVE_INFINITY);
}

/**
 * Eco-mode source: with no 20 Hz stream the attitude and gauges come from the
 * 5 Hz anim payload, which carries the same visual vectors the state payload
 * does, so both modes run the same attitude maths. (The 5/20 Hz rates mirror
 * the SQF update intervals; the anchor note is in streamBuffer.ts.)
 */
function stateFromAnim(anim: AnimPayload | undefined): StatePayload | null {
    if (!anim) {
        return null;
    }
    const state: StatePayload = {};
    if (anim.vectorDir) {
        state.vectorDir = anim.vectorDir;
    }
    if (anim.vectorUp) {
        state.vectorUp = anim.vectorUp;
    }
    if (anim.velocity) {
        state.velocity = anim.velocity;
    }
    if (typeof anim.rpm === 'number') {
        state.rpm = anim.rpm;
    }
    if (typeof anim.speed === 'number') {
        state.speed = anim.speed;
    }
    if (typeof anim.altBaro === 'number') {
        state.altBaro = anim.altBaro;
    }
    if (typeof anim.altRadar === 'number') {
        state.altRadar = anim.altRadar;
    }
    if (typeof anim.vertSpeed === 'number') {
        state.vertSpeed = anim.vertSpeed;
    }
    if (typeof anim.dir === 'number') {
        state.dir = anim.dir;
    }
    if (anim.velocityMS) {
        state.velocityMS = anim.velocityMS;
    }
    if (typeof anim.onGround === 'boolean') {
        state.onGround = anim.onGround;
    }
    // An empty object is truthy, and `pickState` uses `??`, so returning `{}`
    // would hide a perfectly good `snapshot.state`. Only return the fallback
    // when at least one field was actually copied.
    return Object.keys(state).length > 0 ? state : null;
}

/** The state sample this frame renders from, per the options in effect. */
function pickState(options: HudOptions): StatePayload | null {
    const snapshot = vehicleModule.getSnapshot();

    if (options.updateRate === 'eco') {
        // No 20 Hz stream: run from the 5 Hz anim payload, interpolation off.
        return stateFromAnim(snapshot.anim) ?? snapshot.state ?? null;
    }

    if (options.reducedMotion) {
        // Reduced motion: no interpolation, the newest sample as-is.
        return newestState() ?? snapshot.state ?? null;
    }

    const newest = newestState();
    if (newest !== null && typeof newest.t === 'number') {
        const playhead = newest.t + vehicleModule.stateAgeMs() / 1000 - PLAYBACK_LAG_MS / 1000;
        return vehicleModule.sampleState(playhead) ?? snapshot.state ?? null;
    }
    return snapshot.state ?? null;
}

/**
 * Staleness flags for one frame, shared by the canvas and the panel banner so
 * the two can never disagree. In full mode the flags track the 20 Hz state
 * stream when it has samples; in eco mode (or with an empty state buffer) they
 * track the 5 Hz anim stream the HUD actually renders from.
 */
export function getHudFlags(
    options: HudOptions,
    notifyTick?: number,
): { stale: boolean; noData: boolean } {
    const useState = options.updateRate !== 'eco' && newestState() !== null;
    return {
        stale: useState
            ? vehicleModule.isStateStale(notifyTick)
            : vehicleModule.isStale(notifyTick),
        noData: useState
            ? vehicleModule.isStateNoData(notifyTick)
            : vehicleModule.isNoData(notifyTick),
    };
}

/**
 * Localized badge texts, cached: the stringtable changes on a human
 * timescale, not per frame. The cache is invalidated by the
 * `localization.onDidChange` watch in `HudCanvas` (and once per mount, so a
 * switch while unmounted cannot serve stale strings).
 */
let badgesCache: HudBadges | null = null;

function buildBadges(): HudBadges {
    if (!badgesCache) {
        badgesCache = {
            hover: t('STR_ACE_Tacphone_Vehicle_Hover'),
            ground: t('STR_ACE_Tacphone_Vehicle_Ground'),
            stale: t('STR_ACE_Tacphone_Vehicle_Stale'),
            noData: t('STR_ACE_Tacphone_Vehicle_NoData'),
            rotorDamage: t('STR_ACE_Tacphone_Vehicle_RotorDamage'),
            tailRotorDamage: t('STR_ACE_Tacphone_Vehicle_TailRotorDamage'),
        };
    }
    return badgesCache;
}

export function HudCanvas({ options }: HudCanvasProps): React.JSX.Element {
    const containerRef = React.useRef<HTMLDivElement>(null);
    const canvasRef = React.useRef<HTMLCanvasElement>(null);
    // Latest options for the rAF loop without re-binding the effect.
    const optionsRef = React.useRef(options);
    optionsRef.current = options;
    // Idempotent loop starter, set by the main effect; the re-render effect
    // below uses it to re-assert the loop when the panel becomes visible.
    const startLoopRef = React.useRef<() => void>(() => undefined);

    React.useEffect(() => {
        const container = containerRef.current;
        const canvas = canvasRef.current;
        if (!container || !canvas) {
            return;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            return;
        }

        let cssWidth = 0;
        let cssHeight = 0;
        let raf = 0;

        const resize = (): void => {
            const dpr = window.devicePixelRatio || 1;
            cssWidth = container.clientWidth;
            cssHeight = container.clientHeight;
            canvas.width = Math.max(1, Math.round(cssWidth * dpr));
            canvas.height = Math.max(1, Math.round(cssHeight * dpr));
        };

        const isPaused = (): boolean =>
            document.visibilityState === 'hidden'
            || container.offsetParent === null
            || container.clientWidth === 0;

        const draw = (): void => {
            if (cssWidth === 0 || cssHeight === 0) {
                return;
            }
            const opts = optionsRef.current;
            const dpr = window.devicePixelRatio || 1;
            const { stale, noData } = getHudFlags(opts);
            const snapshot = vehicleModule.getSnapshot();

            const state = pickState(opts);
            const frame = buildHudFrame({
                state,
                anim: snapshot.anim,
                options: opts,
                widthPx: cssWidth,
                heightPx: cssHeight,
                stale,
                noData,
                vs: vehicleModule.vsValue(),
                g: vehicleModule.gValue(),
            });

            // The live UI suite reads these to assert canvas-only values.
            vehicleTestHooks.hud.lastFrame = frame;
            vehicleTestHooks.hud.lastState = state;

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            drawHudFrame(
                ctx,
                cssWidth,
                cssHeight,
                frame,
                getHudTheme(opts.hudTheme),
                {
                    scale: scaleForSizeMode(opts.hudSize),
                    showPitchLadder: opts.showPitchLadder,
                    reducedMotion: opts.reducedMotion,
                    showRawValues: opts.showRawValues,
                    attitudeStyle: opts.attitudeStyle,
                    rollVector: opts.rollVector,
                    skyFade: opts.skyFade,
                },
                buildBadges(),
            );
        };

        const loop = (): void => {
            raf = 0;
            if (!isPaused()) {
                draw();
                raf = requestAnimationFrame(loop);
            }
        };

        const start = (): void => {
            if (raf === 0) {
                raf = requestAnimationFrame(loop);
            }
        };

        const stop = (): void => {
            if (raf !== 0) {
                cancelAnimationFrame(raf);
                raf = 0;
            }
        };

        const observer = new ResizeObserver(() => {
            resize();
            start(); // a visible size again resumes the loop
        });
        observer.observe(container);

        const onVisibilityChange = (): void => {
            start();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);

        resize();
        start();
        startLoopRef.current = start;

        // Badge cache: rebuild on a table change, and once here on mount so
        // a language switch while unmounted does not serve stale strings.
        badgesCache = null;
        const stopBadgesWatch = window.TacPhone.localization.onDidChange(() => {
            badgesCache = null;
        });

        return () => {
            stop();
            observer.disconnect();
            document.removeEventListener('visibilitychange', onVisibilityChange);
            stopBadgesWatch();
            startLoopRef.current = () => undefined;
        };
    }, []);

    // Re-assert the loop after every render: a background tab becoming
    // visible fires neither visibilitychange nor a size change, but the 5 Hz
    // anim pushes keep re-rendering the panel. `start` is idempotent and a
    // paused container reschedules nothing.
    React.useEffect(() => {
        startLoopRef.current();
    });

    return (
        <div className={styles.hudCanvasHost} ref={containerRef}>
            <canvas ref={canvasRef} className={styles.hudCanvas} />
        </div>
    );
}
