// The Vehicle control panel: identity header, capability-gated switch grid,
// instrument rows, damage chips and crew list.
//
// All data comes from the page-wide `vehicleModule` singleton. The panel holds
// the 5 Hz anim interest for as long as it is mounted (reference counted in
// the module, so StrictMode's double mount is harmless) and re-renders from
// the module's coalesced notifications. Control commands are never flipped
// optimistically: a tile stays "pending" until the next 5 Hz sample confirms
// the state.

import React from 'react';
import type { AppProps } from '@ace-tacphone/api';

import { buildPanelModel } from './animModel';
import {
    AIRDROP_ERROR_NOT_CONFIRMED,
    isActive,
    progressPercent,
    remainingMs,
    type AirdropState,
} from './airdropState';
import { t } from './i18n';
import { SlingScope } from './SlingScope';
import { primaryTarget } from './slingModel';
import { VEHICLE_ICONS, type VehicleIconName } from './vehicleIcons';
import {
    VEHICLE_CONTROL_ACTIONS,
    type AnimPayload,
    type CargoItem,
    type VehicleCapabilities,
    type VehicleControlAction,
    type VehicleSnapshot,
} from './types';
import { vehicleModule } from './VehicleModule';
import styles from './VehiclePanel.module.scss';

/** Capability flag required per action; null = always available to the driver. */
const ACTION_CAPABILITY: Record<VehicleControlAction, keyof VehicleCapabilities | null> = {
    Engine: null,
    Gear: 'canGear',
    Light: 'canLight',
    CollisionLight: 'canCollisionLight',
    AutoHover: 'canAutoHover',
    Hook: 'canSlingLoad',
    ActiveSensors: 'canActiveSensors',
    WheelsBrake: 'canWheelsBrake',
};

/** Localized tile label per action. */
const ACTION_LABEL: Record<VehicleControlAction, string> = {
    Engine: 'str_credit_fp2engine',
    Gear: 'STR_ACE_Tacphone_Vehicle_Gear',
    Light: 'STR_ACE_Tacphone_Vehicle_Light',
    CollisionLight: 'STR_ACE_Tacphone_Vehicle_CollisionLight',
    AutoHover: 'STR_A3_AutoHover1',
    Hook: 'STR_ACE_Tacphone_Vehicle_Hook',
    ActiveSensors: 'STR_ACE_Tacphone_Vehicle_ActiveSensors',
    WheelsBrake: 'STR_ACE_Tacphone_Vehicle_WheelsBrake',
};

/** Compact-mode icon per action (the app's own paths in `vehicleIcons.ts`;
    the icon's `title` carries the localized label, so no new strings are
    needed). */
const ACTION_ICON: Record<VehicleControlAction, VehicleIconName> = {
    Engine: 'engine',
    Gear: 'gear',
    Light: 'light',
    CollisionLight: 'beacon',
    AutoHover: 'hover',
    Hook: 'hook',
    ActiveSensors: 'sensor',
    WheelsBrake: 'brake',
};

/** Localized instrument label per anim payload key. */
const INSTRUMENT_LABEL: Record<string, string> = {
    fuel: 'str_disp_arcunit_fuel',
    rpm: 'STR_ACE_Tacphone_Vehicle_Rpm',
    gear: 'STR_ACE_Tacphone_Vehicle_Gear',
    engineTemp: 'STR_ACE_Tacphone_Vehicle_EngineTemp',
    altBaro: 'STR_ACE_Tacphone_Vehicle_AltBaro',
    altRadar: 'STR_ACE_Tacphone_Vehicle_AltRadar',
    vertSpeed: 'STR_ACE_Tacphone_Vehicle_VertSpeed',
    speed: 'str_hc_menu_speed',
};

/**
 * Panel width (px) below which the compact layout takes over: the identity
 * header disappears and the controls collapse to a row of small icon tiles,
 * so the sling scope keeps its space on the small HUD phone frame (the one
 * the host reports as 461x214, which leaves < 480 px of panel width).
 */
const COMPACT_WIDTH = 480;

/** Error toasts disappear on their own; keep it short. */
const ERROR_VISIBLE_MS = 4000;
/** Re-render cadence of the airdrop countdown while a drop is in flight. */
const DROP_TICK_MS = 100;
/** How long a cancelled drop keeps its CANCELLED row before it unlocks. */
const DROP_ROW_RESET_MS = 1400;
/** Localized hint per airdrop readiness reason (from the 5 Hz anim). */
const AIRDROP_REASON_LABEL: Record<'unlevel' | 'low', string> = {
    unlevel: 'STR_ACE_Tacphone_Vehicle_AirdropUnlevel',
    low: 'STR_ACE_Tacphone_Vehicle_AirdropTooLow',
};

/** Observes the width of the panel root; flexlayout resizes it freely. */
function useElementWidth(ref: React.RefObject<HTMLDivElement | null>): number {
    const [width, setWidth] = React.useState(0);

    React.useEffect(() => {
        const element = ref.current;
        if (!element) {
            return;
        }

        setWidth(element.clientWidth);
        const observer = new ResizeObserver((entries) => {
            const entry = entries[0];
            if (entry) {
                setWidth(entry.contentRect.width);
            }
        });
        observer.observe(element);

        return () => {
            observer.disconnect();
        };
    }, [ref]);

    return width;
}

export function VehiclePanel(props: AppProps): React.JSX.Element {
    // The module coalesces to one notification per 16 ms; each notification
    // re-renders the panel, which then re-reads the module. Every module read
    // passes the tick: the React Compiler memoizes render expressions on the
    // values it reads, and a tracked argument is what makes the cache
    // re-read the module on each notification (an argument-less call would
    // be cached forever and freeze the panel on its first render).
    const [tick, bump] = React.useReducer((value: number) => value + 1, 0);
    const [error, setError] = React.useState<string | null>(null);
    const [hookEmpty, setHookEmpty] = React.useState(false);
    const [picture, setPicture] = React.useState<string | null>(null);
    // Cargo section: expanded by default; collapsing it releases the
    // event-driven cargo interest (a folded panel costs zero game time).
    const [cargoOpen, setCargoOpen] = React.useState(true);
    // Sling hooking mode: the web-side switch behind the Hook tile. It does
    // NOT send a Do Hook — enabling it just opens the scope (and its 5 Hz
    // interest) so the pilot can find and line up cargo; the attach itself is
    // the in-scope button. It starts on when the shared module already
    // reports carried cargo (a remount mid-attach), and the effect below
    // resets it whenever the sling window closes (dismount, vehicle change).
    const [hookMode, setHookMode] = React.useState<boolean>(() =>
        (vehicleModule.getSnapshot(0).anim?.slingLoaded ?? '').length > 0);
    // Sling scope view radius. Transient React state, not a persisted option:
    // the toggle only scales the view (the scan radius is the game's; see
    // slingModel), and there is no reason to remember it across sessions.
    const [rangeM, setRangeM] = React.useState<20 | 40 | 50>(40);
    // Local clock of the in-flight airdrop: re-renders the countdown and
    // arms the fill bar (0 -> 100 % over the drop duration).
    const [dropTick, setDropTick] = React.useState(0);
    // A cancelled drop keeps its CANCELLED row briefly, then unlocks.
    const [dropRowReset, setDropRowReset] = React.useState(false);
    const errorTimer = React.useRef<number | null>(null);
    const prevAnim = React.useRef<AnimPayload | undefined>(undefined);
    // Compact layout: the observed panel width against COMPACT_WIDTH. The
    // ref attaches to the root div in every render branch (the on-foot empty
    // state included), so the observer is armed from the first mount.
    const rootRef = React.useRef<HTMLDivElement>(null);
    const panelWidth = useElementWidth(rootRef);
    const compact = panelWidth > 0 && panelWidth < COMPACT_WIDTH;

    const snapshot: VehicleSnapshot = vehicleModule.getSnapshot(tick);
    const stale = vehicleModule.isStale(tick);
    const noData = vehicleModule.isNoData(tick);
    // Read before the on-foot early return: the sling interest effect below
    // needs it (a pending Hook keeps the scope window open before the
    // confirming sample arrives).
    const pending = vehicleModule.getPendingControls(tick);
    const hasCargo = snapshot.capabilities?.hasCargo === true;
    const isAir = snapshot.capabilities?.isAir === true;
    // The seat total comes with the game's capabilities map; render it only
    // when it actually arrived as a number (never "n / undefined").
    const seatTotal =
        typeof snapshot.capabilities?.seats === 'number' ? snapshot.capabilities.seats : null;
    const canAirdrop = snapshot.anim?.canAirdrop === true;
    const airdrop: AirdropState | undefined = snapshot.airdrop;
    const droppingActive = airdrop !== undefined && isActive(airdrop);

    // Interests and subscription for the lifetime of the mount. The hold is
    // reference counted in the module; the cleanup balances it, so the
    // StrictMode double mount is harmless. (The module itself is a page-wide
    // singleton shared with the HUD panel, so it is never destroyed here.)
    React.useEffect(() => {
        vehicleModule.init();
        vehicleModule.holdAnim();
        const unsubscribe = vehicleModule.subscribePanel(bump);
        return () => {
            unsubscribe();
            vehicleModule.releaseAnim();
        };
    }, []);

    // Expose the `vehicle` inter-app service for the lifetime of this panel.
    React.useEffect(() => {
        return vehicleModule.registerService(props.panel);
    }, [props.panel]);

    // Vehicle picture: the game path is not a URL the page can load, so it is
    // fetched through the host as a data URL. Failure hides the image.
    const picturePath = snapshot.capabilities?.picture ?? '';
    React.useEffect(() => {
        let cancelled = false;
        setPicture(null);
        if (picturePath === '') {
            return;
        }
        window.TacPhone.networking
            .LoadGameFileTexture(picturePath, 128)
            .then((url) => {
                if (!cancelled) {
                    setPicture(url);
                }
            })
            .catch(() => {
                // No picture: the header falls back to text only.
            });
        return () => {
            cancelled = true;
        };
    }, [picturePath]);

    // A fresh anim sample replaces the transient "no cargo" hook note. The
    // state update is skipped while the note is already cleared, so the 5 Hz
    // samples do not schedule an update every frame; `hookEmpty` must stay in
    // the dependency list or the closure reads a stale value.
    React.useEffect(() => {
        if (snapshot.anim !== prevAnim.current) {
            prevAnim.current = snapshot.anim;
            if (hookEmpty) {
                setHookEmpty(false);
            }
        }
    }, [snapshot.anim, hookEmpty]);

    // Clear a pending error toast on unmount.
    React.useEffect(() => () => {
        if (errorTimer.current !== null) {
            window.clearTimeout(errorTimer.current);
        }
    }, []);

    // Cargo interest for as long as the section is expanded on a cargo
    // vehicle. The game pushes the inventory to the driver only (the cargo
    // list is driver-gated in `fnc_pushCargo`, like the anim payload), so a
    // passenger holding the interest would wait for a push that never comes
    // - the passenger's section stays an empty list. Reference counted in
    // the module; StrictMode-safe.
    const cargoInterestHeld = snapshot.inVehicle && snapshot.isDriver && hasCargo && cargoOpen;
    React.useEffect(() => {
        if (!cargoInterestHeld) {
            return;
        }
        vehicleModule.holdCargo();
        return () => {
            vehicleModule.releaseCargo();
        };
    }, [cargoInterestHeld]);

    // The sling scope's window: the driver of a slingloadable vehicle, for
    // as long as they are in the seat. The scope is NOT shown for the whole
    // window — it is the readout of sling hooking mode, which the user
    // enables via the Hook tile (`hookMode`, web-side state): enabling the
    // mode opens the scope with or without cargo in range, so the pilot can
    // fly towards the cargo and attach it from the in-scope button.
    // `slingLoaded` is read straight from the anim sample — the exact field
    // `buildPanelModel` maps to controlStates.Hook — because the model is
    // only built after the on-foot early return; it drives the section's
    // attach/release button label.
    const hookConfirmed = (snapshot.anim?.slingLoaded ?? '').length > 0;
    const slingWindow = snapshot.inVehicle
        && snapshot.isDriver
        && snapshot.capabilities?.canSlingLoad === true;
    const slingMode = slingWindow && hookMode;

    // The mode must not survive a dismount or a vehicle change (a new seat is
    // a fresh mode). setHookMode(false) while already off is a no-op update.
    React.useEffect(() => {
        if (!slingWindow) {
            setHookMode(false);
        }
    }, [slingWindow]);
    // The 5 Hz sling interest for as long as the mode is on (the section is
    // on screen). Reference counted in the module; StrictMode-safe (the
    // cleanup balances the hold, and a re-evaluated dependency list only
    // re-holds on a real flip).
    React.useEffect(() => {
        if (!slingMode) {
            return;
        }
        vehicleModule.holdSling();
        return () => {
            vehicleModule.releaseSling();
        };
    }, [slingMode]);

    // Local 100 ms clock while a drop is in flight: re-renders the countdown
    // (the size number) and flips the fill bar from its 0 % first frame into
    // the duration-second CSS transition. Restarted per drop identity.
    const dropIdentity = airdrop !== undefined
        ? `${airdrop.item}@${airdrop.startedAtMs}`
        : '';
    React.useEffect(() => {
        setDropTick(0);
        if (!droppingActive) {
            return;
        }
        const timer = window.setInterval(() => {
            setDropTick((value) => value + 1);
        }, DROP_TICK_MS);
        return () => {
            window.clearInterval(timer);
            setDropTick(0);
        };
    }, [dropIdentity, droppingActive]);

    // Terminal drop state: a backup-forced cancel raises its toast, and the
    // CANCELLED row returns to the normal button after a short local delay.
    // ('dropped' rows leave with the next cargo push; no local delay needed.)
    React.useEffect(() => {
        if (airdrop === undefined || airdrop.state === 'inProgress') {
            setDropRowReset(false);
            return;
        }
        if (airdrop.state === 'cancelled' && airdrop.error === AIRDROP_ERROR_NOT_CONFIRMED) {
            showError(t('STR_ACE_Tacphone_Vehicle_DropNotConfirmed'));
        }
        const timer = window.setTimeout(() => {
            setDropRowReset(true);
        }, DROP_ROW_RESET_MS);
        return () => {
            window.clearTimeout(timer);
        };
    }, [airdrop]);

    const showError = (text: string): void => {
        setError(text);
        if (errorTimer.current !== null) {
            window.clearTimeout(errorTimer.current);
        }
        errorTimer.current = window.setTimeout(() => {
            errorTimer.current = null;
            setError(null);
        }, ERROR_VISIBLE_MS);
    };

    if (!snapshot.inVehicle) {
        return (
            <div ref={rootRef} className={styles.panel}>
                <div className={styles.emptyState}>{t('STR_ACE_Tacphone_Vehicle_OnFoot')}</div>
            </div>
        );
    }

    const model = buildPanelModel(snapshot.anim);
    const { Icon } = window.TacPhone.components;

    const onToggle = (action: VehicleControlAction): void => {
        if (!snapshot.isDriver || stale) {
            return;
        }
        const next = !(model.controlStates[action] ?? false);
        void vehicleModule.requestControl(action, next).then((result) => {
            if (result.ok) {
                return;
            }
            if (result.error === 'not driver') {
                showError(t('STR_ACE_Tacphone_Vehicle_NotDriverError'));
                return;
            }
            // Attach requested but nothing was picked up: the reply has no cargo.
            if (action === 'Hook' && next) {
                setHookEmpty(true);
                showError(t('STR_ACE_Tacphone_Vehicle_HookEmpty'));
                return;
            }
            showError(t('STR_ACE_Tacphone_Vehicle_CommandFailed', result.error ?? 'unknown'));
        });
    };

    // The Hook tile is the sling hooking MODE switch, not an attach command:
    // enabling it just opens the scope (slingMode) with or without cargo in
    // range — the pilot flies to the cargo and attaches from the in-scope
    // button. Only a mode-off with carried cargo reaches the game: it
    // releases the attach so the tile-off is the one-way door out.
    const onHookMode = (): void => {
        if (!snapshot.isDriver || stale) {
            return;
        }
        const next = !hookMode;
        setHookMode(next);
        if (!next && hookConfirmed) {
            void vehicleModule.requestControl('Hook', false).then((result) => {
                if (!result.ok) {
                    showError(t('STR_ACE_Tacphone_Vehicle_CommandFailed', result.error ?? 'unknown'));
                }
            });
        }
    };

    // One cargo airdrop request; the game error becomes a localized toast.
    const onAirdrop = (itemId: string): void => {
        if (!snapshot.isDriver || stale) {
            return;
        }
        void vehicleModule.requestAirdrop(itemId).then((result) => {
            if (result.ok) {
                return;
            }
            const error = result.error ?? 'unknown';
            switch (error) {
                case 'airdrop in progress':
                    showError(t('STR_ACE_Tacphone_Vehicle_AirdropInProgress'));
                    return;
                case 'unknown item':
                    showError(t('STR_ACE_Tacphone_Vehicle_AirdropUnknownItem'));
                    return;
                case 'airdrop not supported':
                    showError(t('STR_ACE_Tacphone_Vehicle_AirdropNotSupported'));
                    return;
                case 'unlevel flight':
                    showError(t('STR_ACE_Tacphone_Vehicle_AirdropUnlevel'));
                    return;
                case 'not high enough':
                    showError(t('STR_ACE_Tacphone_Vehicle_AirdropTooLow'));
                    return;
                default:
                    showError(t('STR_ACE_Tacphone_Vehicle_CommandFailed', error));
            }
        });
    };

    // The in-flight drop's countdown reuses the size number (both end in
    // "s"); the tick is a tracked argument so the React Compiler's memo
    // cache re-reads the clock on every bump.
    const dropNowMs = (): number => (void dropTick, Date.now());

    /** One cargo row: name, size (counting down while dropping), Airdrop. */
    const cargoRow = (item: CargoItem): React.JSX.Element => {
        const isDropping = airdrop !== undefined
            && airdrop.state === 'inProgress'
            && airdrop.item === item.id;
        const isFailed = airdrop !== undefined
            && airdrop.state === 'cancelled'
            && airdrop.item === item.id
            && !dropRowReset;
        const stateWord = isDropping
            ? t('STR_ACE_Tacphone_Vehicle_Dropping')
            : isFailed
                ? t('STR_ACE_Tacphone_Vehicle_Cancelled')
                : null;
        // Static: the paradrop delay the game will take (ceil keeps it in step
        // with the countdown, which starts from Math.ceil too). A payload
        // without the field falls back to the slot size.
        const sizeText = isDropping && airdrop !== undefined
            ? `${Math.ceil(remainingMs(airdrop, dropNowMs()) / 1000)}s`
            : item.duration !== undefined
                ? `${Math.ceil(item.duration)}s`
                : `${Math.round(item.size)}s`;
        const showFill = isDropping || isFailed;
        const rowClass = [
            styles.cargoRow,
            isDropping ? styles.cargoRowDropping : '',
            isFailed ? styles.cargoRowFailed : '',
        ].filter(Boolean).join(' ');
        // Fill bar: in flight it animates 0 -> 100 % over the drop duration
        // (the 100 ms tick arms it on its first frame after the drop
        // starts); a terminal row freezes at the percentage its state was
        // applied at (captured in the state by the state machine).
        let fillStyle: React.CSSProperties;
        if (isFailed && airdrop !== undefined) {
            fillStyle = {
                width: `${progressPercent(airdrop, Date.now())}%`,
                transition: 'none',
            };
        } else if (airdrop !== undefined && typeof airdrop.duration === 'number' && airdrop.duration > 0) {
            fillStyle = dropTick === 0
                ? { width: '0%' }
                : { width: '100%', transition: `width ${airdrop.duration}s linear` };
        } else {
            fillStyle = dropTick === 0 ? { width: '0%' } : { width: '100%' };
        }
        return (
            <div key={item.id} className={rowClass}>
                <span className={styles.cargoName}>{item.name}</span>
                <span className={styles.cargoSize}>{sizeText}</span>
                {isAir && stateWord === null && (
                    <button
                        type="button"
                        className={styles.airdropBtn}
                        disabled={!snapshot.isDriver || stale || !canAirdrop || droppingActive}
                        onClick={() => onAirdrop(item.id)}
                    >
                        {t('STR_ACE_Tacphone_Vehicle_Airdrop')}
                    </button>
                )}
                {stateWord !== null && (
                    <span
                        className={isFailed
                            ? `${styles.dropState} ${styles.dropStateFailed}`
                            : styles.dropState}
                    >
                        {stateWord}
                    </span>
                )}
                {showFill && (
                    <span className={styles.dropTrack} aria-hidden="true">
                        <span className={styles.dropFill} style={fillStyle} />
                    </span>
                )}
            </div>
        );
    };

    // The "why disabled" hint line above the list, from the 5 Hz anim's
    // airdrop readiness pair (aircraft with cargo only; ground vehicles show
    // no button and no hint).
    const airdropReason = isAir && !canAirdrop
        ? snapshot.anim?.airdropReason
        : undefined;
    const hintLabel = airdropReason !== undefined
        ? AIRDROP_REASON_LABEL[airdropReason]
        : null;

    const sling = snapshot.anim?.slingLoaded ?? '';
    const hookNote = sling.length > 0
        ? t('STR_ACE_Tacphone_Vehicle_HookAttached', sling)
        : hookEmpty
            ? t('STR_ACE_Tacphone_Vehicle_HookEmpty')
            : null;

    // Sling scope readout: the primary target is the same hook pick the
    // canvas rings (nearest canLoad, non-attached — `primaryTarget` is the
    // shared helper), and the carried cargo wins the right-hand value.
    const slingStale = vehicleModule.isSlingStale(tick);
    const slingTargets = snapshot.sling?.targets ?? [];
    const slingPrimary = primaryTarget(snapshot.sling);
    const slingCarried = slingTargets.find((target) => target.attached === true);
    const slingReadoutName = slingPrimary !== null
        ? slingPrimary.name
        : slingTargets.length === 0
            ? t('STR_ACE_Tacphone_Vehicle_SlingScope_NoCargo')
            : slingTargets[0].name;
    let slingReadoutValue: string;
    if (slingCarried !== undefined) {
        const clearance = typeof slingCarried.clearance === 'number'
            ? slingCarried.clearance.toFixed(1)
            : '--';
        slingReadoutValue = t('STR_ACE_Tacphone_Vehicle_SlingScope_Attached', clearance);
    } else if (slingPrimary !== null) {
        const clearance = typeof slingPrimary.clearance === 'number'
            ? slingPrimary.clearance.toFixed(1)
            : '--';
        slingReadoutValue = t('STR_ACE_Tacphone_Vehicle_SlingScope_Below', clearance);
    } else if (slingTargets.length === 0) {
        slingReadoutValue = '';
    } else {
        slingReadoutValue = t('STR_ACE_Tacphone_Vehicle_SlingScope_Unavailable');
    }

    // Absent capability = tile hidden, not greyed.
    const tiles = VEHICLE_CONTROL_ACTIONS.filter((action) => {
        const capability = ACTION_CAPABILITY[action];
        return capability === null || snapshot.capabilities?.[capability] === true;
    }).map((action) => {
        // The Gear tile lights up while the gear is deployed (phase < 0.5),
        // like the in-game gear button; every other tile lights up in its
        // "on" state. The confirmed state itself stays in the protocol's
        // "up = true" sense (animModel, confirmedState), so flip the display
        // only here - the command below still sends !controlStates. The Hook
        // tile is the web-side mode switch (hookMode), not the game control:
        // it opens the scope, the in-scope button does the attach.
        const active = action === 'Gear'
            ? !(model.controlStates.Gear ?? true)
            : action === 'Hook'
                ? hookMode
                : (model.controlStates[action] ?? false);
        const isPending = pending[action] !== undefined;
        const stateText = isPending
            ? t('STR_ACE_Tacphone_Vehicle_StatePending')
            : active
                ? t('STR_3DEN_Attributes_Radar_RadarOn_text')
                : null;
        const className = [
            styles.switchTile,
            active ? styles.tileActive : '',
            isPending ? styles.tilePending : '',
        ].filter(Boolean).join(' ');
        return (
            <button
                key={action}
                type="button"
                className={className}
                disabled={!snapshot.isDriver || stale || isPending}
                onClick={() => (action === 'Hook' ? onHookMode() : onToggle(action))}
                aria-pressed={active}
            >
                {compact ? (
                    // Icon-only tile: the icon's title carries the label
                    // (tooltip + accessible name); the state word and hook
                    // note have no room, the active state stays on the tile.
                    <Icon path={VEHICLE_ICONS[ACTION_ICON[action]]} title={t(ACTION_LABEL[action])} />
                ) : (
                    <>
                        <span className={styles.switchLabel}>{t(ACTION_LABEL[action])}</span>
                        {stateText !== null && (
                            <span className={styles.tileState}>{stateText}</span>
                        )}
                        {action === 'Hook' && hookNote !== null && (
                            <span className={styles.hookNote}>{hookNote}</span>
                        )}
                    </>
                )}
            </button>
        );
    });

    const hasInstruments = model.instruments.some(
        (instrument) => instrument.visible && instrument.value !== null,
    );

    const instruments = model.instruments.map((instrument) => {
        if (!instrument.visible || instrument.value === null) {
            return null;
        }
        const percent = Math.round(instrument.value * 100);
        let value: string;
        if (instrument.key === 'speed') {
            // Real speed (m/s and km/h): the 20 Hz state stream when the HUD
            // is open, otherwise the 5 Hz anim payload's model-space velocity,
            // which is always live while the panel is mounted. No fallback:
            // the 0..1 `speed` phase is not a calibrated speed.
            const velocity = snapshot.state?.velocityMS ?? snapshot.anim?.velocityMS;
            const speedMs = velocity ? Math.hypot(velocity[0], velocity[1], velocity[2]) : null;
            value = speedMs !== null
                ? `${Math.round(speedMs)} m/s · ${Math.round(speedMs * 3.6)} km/h`
                : '--';
        } else if (instrument.key === 'altBaro' || instrument.key === 'altRadar') {
            // AltBaro/AltRadar animation phases are metres, not 0..1 fractions.
            value = `${Math.round(instrument.value)} m`;
        } else {
            value = `${percent}%`;
        }
        return (
            <div key={instrument.key} className={styles.instrumentRow}>
                <span className={styles.instrumentLabel}>{t(INSTRUMENT_LABEL[instrument.key])}</span>
                {instrument.key === 'fuel' && (
                    <span className={styles.fuelBar} aria-hidden="true">
                        <span className={styles.fuelFill} style={{ width: `${percent}%` }} />
                    </span>
                )}
                <span className={styles.instrumentValue}>{value}</span>
            </div>
        );
    });

    return (
        <div ref={rootRef} className={compact ? `${styles.panel} ${styles.compact}`.trim() : styles.panel}>
            {/* Compact (small HUD phone frame): the identity header takes
                more vertical space than the small frame has; the Open HUD
                button re-appears in the tile row as an icon. */}
            {!compact && (
                <header className={styles.header}>
                    {picture !== null && <img className={styles.picture} src={picture} alt="" />}
                    <div className={styles.idBlock}>
                        <div className={styles.displayName}>{snapshot.capabilities?.displayName ?? ''}</div>
                        <div className={styles.vehicleClass}>{snapshot.capabilities?.class ?? ''}</div>
                    </div>
                    {snapshot.isDriver && (
                        <button
                            type="button"
                            className={styles.openHud}
                            onClick={() => vehicleModule.openHud()}
                        >
                            {t('STR_ACE_Tacphone_Vehicle_OpenHud')}
                        </button>
                    )}
                </header>
            )}

            {snapshot.isDriver ? (
                <>
                    {!compact && (
                        <h3 className={styles.sectionTitle}>{t('str_a3_rscdisplaymain_buttoncontrols')}</h3>
                    )}
                    <div
                        className={compact
                            ? `${styles.switchGrid} ${styles.switchGridCompact}`.trim()
                            : styles.switchGrid}
                    >
                        {compact && (
                            <button
                                type="button"
                                className={styles.switchTile}
                                onClick={() => vehicleModule.openHud()}
                            >
                                <Icon name="gps" title={t('STR_ACE_Tacphone_Vehicle_OpenHud')} />
                            </button>
                        )}
                        {tiles}
                    </div>
                </>
            ) : (
                <div className={styles.notice}>{t('STR_ACE_Tacphone_Vehicle_NotDriver')}</div>
            )}

            {/* Sling scope: shown while the user has sling hooking mode on
                (slingMode: the slingWindow driver seat AND the Hook tile's
                web-side hookMode — enabled with or without cargo in range,
                so the scope is the aiming aid for finding the cargo). The
                canvas draws on its own rAF loop from the latest Vehicle.Sling
                sample; the section holds the 5 Hz sling interest for its
                lifetime. The action button is the attach/release (Do Hook);
                the tile only opens and closes the scope. */}
            {slingMode && (
                <section className={styles.slingScope}>
                    <div className={styles.slingHead}>
                        <h3 className={styles.sectionTitle}>
                            {t('STR_ACE_Tacphone_Vehicle_SlingScope')}
                        </h3>
                        {/* Data tag, not UI copy: the push rate is a fixed
                            protocol fact (like the "Eco (5 Hz)" option label). */}
                        <span className={styles.hzTag}>5 Hz</span>
                        <div className={styles.rangeToggle} role="group">
                            <button
                                type="button"
                                className={rangeM === 20 ? `${styles.rangeBtn} ${styles.rangeBtnOn}`.trim() : styles.rangeBtn}
                                aria-pressed={rangeM === 20}
                                onClick={() => setRangeM(20)}
                            >
                                20 m
                            </button>
                            <button
                                type="button"
                                className={rangeM === 40 ? `${styles.rangeBtn} ${styles.rangeBtnOn}`.trim() : styles.rangeBtn}
                                aria-pressed={rangeM === 40}
                                onClick={() => setRangeM(40)}
                            >
                                40 m
                            </button>
                            <button
                                type="button"
                                className={rangeM === 50 ? `${styles.rangeBtn} ${styles.rangeBtnOn}`.trim() : styles.rangeBtn}
                                aria-pressed={rangeM === 50}
                                onClick={() => setRangeM(50)}
                            >
                                50 m
                            </button>
                        </div>
                    </div>
                    <SlingScope range={rangeM} stale={slingStale} />
                    <div className={slingTargets.length === 0
                        ? `${styles.slingReadout} ${styles.slingReadoutEmpty}`.trim()
                        : styles.slingReadout}
                    >
                        <span className={styles.slingReadoutName}>{slingReadoutName}</span>
                        {slingReadoutValue !== '' && (
                            <span className={styles.slingReadoutValue}>{slingReadoutValue}</span>
                        )}
                    </div>
                    {/* The attach itself (the Hook tile only opens the scope):
                        sends Do Hook on via onToggle('Hook') and flips to
                        Release once the game confirms the attach. Attach is
                        disabled while nothing is pickable (no canLoad target
                        in the sample), so it lights up as the cargo comes
                        into range; a stale race still toasts "No cargo in
                        range" through the usual Hook error path. */}
                    <button
                        type="button"
                        className={styles.slingAction}
                        disabled={!snapshot.isDriver || stale || pending.Hook !== undefined
                            || (!hookConfirmed && slingPrimary === null)}
                        onClick={() => onToggle('Hook')}
                    >
                        {hookConfirmed
                            ? t('STR_ACE_Tacphone_Vehicle_SlingScope_Release')
                            : t('STR_ACE_Tacphone_Vehicle_SlingScope_Attach')}
                    </button>
                </section>
            )}

            {/* Driver-only: the game pushes the inventory to the driver only
                (fnc_pushCargo), so a passenger's section would stay empty. */}
            {snapshot.isDriver && hasCargo && (
                <section
                    className={`${styles.cargoSection} ${cargoOpen ? '' : styles.cargoSectionClosed}`.trim()}
                >
                    <div
                        className={styles.cargoHead}
                        role="button"
                        tabIndex={0}
                        aria-expanded={cargoOpen}
                        onClick={() => setCargoOpen((open) => !open)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                setCargoOpen((open) => !open);
                            }
                        }}
                    >
                        <span className={styles.cargoTitle}>
                            {t('STR_A3_CfgVehicles_ModuleSlingload_F_ModuleDescription_Cargo_0')}
                        </span>
                        {snapshot.cargo && (
                            <span className={styles.cargoSpace}>
                                {t(
                                    'STR_ACE_Tacphone_Vehicle_CargoSpace',
                                    Math.round(snapshot.cargo.spaceFree),
                                    Math.round(snapshot.cargo.capacity - snapshot.cargo.spaceFree),
                                    Math.round(snapshot.cargo.capacity),
                                )}
                            </span>
                        )}
                        <span className={styles.cargoChev} aria-hidden="true" />
                    </div>
                    <div className={styles.cargoBody}>
                        {snapshot.cargo && (
                            <>
                                {hintLabel !== null && (
                                    <div className={styles.cargoHint}>{t(hintLabel)}</div>
                                )}
                                {snapshot.cargo.items.map(cargoRow)}
                            </>
                        )}
                    </div>
                </section>
            )}

            {(model.chips.rotorDamage || model.chips.tailRotorDamage) && (
                <div className={styles.chipRow}>
                    {model.chips.rotorDamage && (
                        <span className={styles.chip}>
                            <Icon name="warning" size={16} />
                            {t('STR_ACE_Tacphone_Vehicle_RotorDamage')}
                        </span>
                    )}
                    {model.chips.tailRotorDamage && (
                        <span className={styles.chip}>
                            <Icon name="warning" size={16} />
                            {t('STR_ACE_Tacphone_Vehicle_TailRotorDamage')}
                        </span>
                    )}
                </div>
            )}

            {hasInstruments && (
                <h3 className={styles.sectionTitle}>{t('STR_ACE_Tacphone_Vehicle_Instruments')}</h3>
            )}
            <div className={styles.instrumentList}>{instruments}</div>

            {snapshot.crew.length > 0 && (
                <section className={styles.crew}>
                    <h3 className={styles.sectionTitle}>
                        {t('str_a3_rscdisplaygarage_tab_crew')}
                        {seatTotal !== null && (
                            <span className={styles.crewCount}>
                                {snapshot.crew.length} / {seatTotal}
                            </span>
                        )}
                    </h3>
                    <ul className={styles.crewList}>
                        {snapshot.crew.map((member, index) => (
                            <li
                                key={`${member.name}-${index}`}
                                className={member.isPlayer ? `${styles.crewRow} ${styles.crewYou}` : styles.crewRow}
                            >
                                <span className={styles.crewName}>{member.name}</span>
                                {member.role.length > 0 && (
                                    <span className={styles.crewRole}>{member.role}</span>
                                )}
                                {member.isPlayer && (
                                    <span className={styles.crewYouLabel}>
                                        {t('str_a3_rscdisplaydynamicgroups_you')}
                                    </span>
                                )}
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            {error !== null && (
                <div className={styles.errorToast} role="alert">{error}</div>
            )}

            {/* Passengers have no stream at all (driver-gated in the game);
                the overlay would imply a broken link instead of the seat. */}
            {snapshot.isDriver && (stale || noData) && (
                <div className={styles.staleOverlay} role="status">
                    <span className={styles.staleText}>{t('STR_ACE_Tacphone_Vehicle_Stale')}</span>
                </div>
            )}
        </div>
    );
}
