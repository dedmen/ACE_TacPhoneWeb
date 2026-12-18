// Host Options panel.
//
// Apps register their schemas through `window.TacPhone.options`; this panel is
// the only UI that edits them. The left sidebar lists the apps, the right side
// shows one simple row per option plus optional one-click presets.

import React from "react";
import type {
    AppOptionDefinition,
    AppOptionPreset,
    AppOptionsRegistration,
    AppProps,
} from "@ace-tacphone/api";

import { appOptions } from "../Backend/AppOptions";
import { appDirectory } from "../Backend/AppDirectory";
import { t } from "../Backend/i18n";
import { SelectMenu } from "../Components/SelectMenu";
import styles from "./OptionsPanel.module.css";

interface OptionsPanelState {
    registrations: readonly AppOptionsRegistration[];
    /** App whose options are shown; undefined when no app registered any. */
    selectedApp: string | undefined;
}

function firstPanelId(app: string): string | undefined {
    try {
        return window.TacPhone.apps.knownApps.get(app)?.panels[0]?.id;
    } catch {
        return undefined;
    }
}

/** Sidebar title: registration title, then the first panel's default title. */
function appTitle(registration: AppOptionsRegistration): string {
    if (registration.title)
        return registration.title;

    try {
        const panel = window.TacPhone.apps.knownApps.get(registration.app)?.panels[0];
        const title = panel?.GetDefaultTitle?.();
        if (typeof title === "string" && title.length > 0)
            return title;
    } catch (error) {
        console.warn(`TacPhone could not read the title of app "${registration.app}".`, error);
    }

    return registration.app;
}

/** Sidebar icon: registration icon, then the first panel's resolved icon. */
function appIcon(registration: AppOptionsRegistration): string | undefined {
    if (registration.icon)
        return registration.icon;

    const panelId = firstPanelId(registration.app);
    if (!panelId)
        return undefined;

    try {
        return window.TacPhone.apps.getPanelMeta(panelId)?.icon;
    } catch {
        return undefined;
    }
}

function formatNumber(value: number): string {
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

/** Registrations sorted by their displayed title, for a deterministic sidebar. */
function sortedRegistrations(): readonly AppOptionsRegistration[] {
    return [...appOptions.list()]
        .sort((left, right) => appTitle(left).localeCompare(appTitle(right)));
}

function AppIcon({ registration }: { registration: AppOptionsRegistration }): React.ReactNode {
    const icon = appIcon(registration);
    if (icon)
        return <img className={styles.AppIcon} src={icon} alt="" />;

    const initial = appTitle(registration).trim().charAt(0).toUpperCase() || "?";

    return <span className={`${styles.AppIcon} ${styles.Monogram}`}>{initial}</span>;
}

interface OptionRowProps {
    app: string;
    definition: AppOptionDefinition;
    value: unknown;
}

/**
 * Free-form number field (an option without bounds). The committed value lives
 * in the options store; the input keeps a local draft so it can be cleared or
 * hold a partial number mid-edit. The draft commits on blur/Enter and snaps
 * back to the committed value when it does not parse.
 */
function NumberField({ app, definition, value }: OptionRowProps): React.ReactNode {
    const { key } = definition;
    const number = typeof value === "number" ? value : Number(value);
    const safeValue = Number.isFinite(number) ? number : definition.default as number;
    const [draft, setDraft] = React.useState<string | null>(null);

    const commit = (): void => {
        if (draft === null)
            return;

        const next = Number(draft);
        if (draft.trim().length > 0 && Number.isFinite(next))
            appOptions.set(app, key, next);
        setDraft(null);
    };

    return (
        <div className={styles.NumberRow}>
            <input
                id={`option-${definition.key}`}
                className={styles.NumberInput}
                type="number"
                min={definition.min}
                max={definition.max}
                step={definition.step}
                value={draft ?? formatNumber(safeValue)}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={commit}
                onKeyDown={(event) => {
                    if (event.key === "Enter")
                        commit();
                }}
            />
            {definition.unit && <span className={styles.NumberValue}>{definition.unit}</span>}
        </div>
    );
}

function OptionControl({ app, definition, value }: OptionRowProps): React.ReactNode {
    const { key, type } = definition;

    if (type === "boolean") {
        return (
            <input
                id={`option-${definition.key}`}
                className={styles.Checkbox}
                type="checkbox"
                checked={value === true}
                onChange={(event) => appOptions.set(app, key, event.target.checked)}
            />
        );
    }

    if (type === "select") {
        const choices = definition.choices ?? [];
        // The listbox works on its own index so any choice value type
        // (string, number, boolean) round-trips unchanged.
        const selected = choices.findIndex(choice => Object.is(choice.value, value));

        return (
            <SelectMenu
                id={`option-${definition.key}`}
                value={selected >= 0 ? selected : undefined}
                options={choices.map((choice, index) => ({ value: index, label: choice.label }))}
                onChange={(next) => {
                    const choice = choices[Number(next)];
                    if (choice)
                        appOptions.set(app, key, choice.value);
                }}
                size="normal"
                searchable={false}
                ariaLabel={definition.label}
                className={styles.SelectControl}
            />
        );
    }

    if (type === "number") {
        const number = typeof value === "number" ? value : Number(value);
        const safeValue = Number.isFinite(number) ? number : definition.default as number;
        const hasBounds = definition.min !== undefined || definition.max !== undefined;

        if (hasBounds) {
            const min = definition.min ?? 0;
            // A min-only option has no upper bound of its own; deriving the
            // slider span from the min keeps values above 100 reachable instead
            // of silently capping them at the old hardcoded max.
            const max = definition.max ?? (min > 0 ? min + 100 : 100);

            return (
                <div className={styles.NumberRow}>
                    <input
                        id={`option-${definition.key}`}
                        className={styles.Range}
                        type="range"
                        min={min}
                        max={max}
                        step={definition.step ?? 1}
                        value={safeValue}
                        onChange={(event) => appOptions.set(app, key, Number(event.target.value))}
                    />
                    <output className={styles.NumberValue}>
                        {formatNumber(safeValue)}{definition.unit ? ` ${definition.unit}` : ""}
                    </output>
                </div>
            );
        }

        return <NumberField app={app} definition={definition} value={value} />;
    }

    return (
        <input
            id={`option-${definition.key}`}
            className={styles.TextInput}
            type="text"
            value={typeof value === "string" ? value : ""}
            onChange={(event) => appOptions.set(app, key, event.target.value)}
        />
    );
}

function OptionRow(props: OptionRowProps): React.ReactNode {
    const { definition } = props;
    const controlId = `option-${definition.key}`;

    // An action has no value: the row is its button, so the label lives on the
    // button and only a description, if any, fills the text column.
    if (definition.type === "action") {
        const onClick = definition.onClick;

        return (
            <div className={styles.OptionRow}>
                <div className={styles.OptionText}>
                    {definition.description && (
                        <div className={styles.OptionDescription}>{definition.description}</div>
                    )}
                </div>
                <div className={styles.OptionControl}>
                    <button
                        id={controlId}
                        type="button"
                        className={styles.ActionButton}
                        onClick={() => onClick?.()}
                    >
                        {definition.label}
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className={styles.OptionRow}>
            <div className={styles.OptionText}>
                <label className={styles.OptionLabel} htmlFor={controlId}>
                    {definition.label}
                </label>
                {definition.description && (
                    <div className={styles.OptionDescription}>{definition.description}</div>
                )}
            </div>
            <div className={styles.OptionControl}>
                <OptionControl {...props} />
            </div>
        </div>
    );
}

export class OptionsPanel extends React.Component<AppProps, OptionsPanelState> {
    state: OptionsPanelState = {
        registrations: sortedRegistrations(),
        selectedApp: sortedRegistrations()[0]?.app,
    };

    private unsubscribeOptions: (() => void) | undefined;
    private unsubscribeApps: (() => void) | undefined;

    private refresh = (): void => {
        const registrations = sortedRegistrations();

        this.setState(previous => {
            const selectedApp = previous.selectedApp && registrations.some(entry => entry.app === previous.selectedApp)
                ? previous.selectedApp
                : registrations[0]?.app;

            return { registrations, selectedApp };
        });
    };

    private selectApp = (app: string): void => {
        this.setState({ selectedApp: app });
    };

    private isPresetActive(preset: AppOptionPreset, values: Readonly<Record<string, unknown>>): boolean {
        return Object.entries(preset.values).every(([key, value]) => values[key] === value);
    }

    componentDidMount(): void {
        this.unsubscribeOptions = appOptions.onDidChange(this.refresh);
        // Icons resolve after the first paint; re-render when the catalog updates.
        this.unsubscribeApps = appDirectory.onDidChange(this.refresh);
        this.refresh();
    }

    componentWillUnmount(): void {
        this.unsubscribeOptions?.();
        this.unsubscribeOptions = undefined;
        this.unsubscribeApps?.();
        this.unsubscribeApps = undefined;
    }

    private renderApp(registration: AppOptionsRegistration): React.ReactNode {
        const values = appOptions.getValues(registration.app);
        const presets = registration.presets ?? [];

        return (
            <>
                <header className={styles.Header}>
                    <h2 className={styles.Title}>{appTitle(registration)}</h2>
                    <button
                        type="button"
                        className={styles.ResetButton}
                        onClick={() => appOptions.reset(registration.app)}
                    >
                        {t('str_a3_rscdisplaycampaignlobby_reset')}
                    </button>
                </header>

                {presets.length > 0 && (
                    <section className={styles.Presets}>
                        <div className={styles.SectionLabel}>{t('str_controls_presets')}</div>
                        <div className={styles.PresetRow}>
                            {presets.map(preset => (
                                <button
                                    key={preset.id}
                                    type="button"
                                    title={preset.description}
                                    className={`${styles.PresetButton} ${this.isPresetActive(preset, values) ? styles.PresetButtonActive : ""}`}
                                    onClick={() => appOptions.apply(registration.app, preset.values)}
                                >
                                    {preset.label}
                                </button>
                            ))}
                        </div>
                    </section>
                )}

                <div className={styles.OptionsList}>
                    {registration.options.map(definition => (
                        <OptionRow
                            // Scoped per app: a draft edit in one app must not
                            // survive a switch to another app with the same key.
                            key={`${registration.app}:${definition.key}`}
                            app={registration.app}
                            definition={definition}
                            value={values[definition.key]}
                        />
                    ))}
                </div>
            </>
        );
    }

    render(): React.ReactNode {
        const { registrations, selectedApp } = this.state;
        const selected = registrations.find(entry => entry.app === selectedApp) ?? registrations[0];

        return (
            <div className={styles.Root}>
                <div className={styles.Panel}>
                    <nav className={styles.Sidebar} aria-label={t('STR_ACE_Tacphone_Options_SidebarLabel')}>
                        <div className={styles.SidebarTitle}>{t('STR_A3_RscDisplayMain_TitleOptions_text')}</div>
                        {registrations.map(registration => {
                            const title = appTitle(registration);

                            return (
                                <button
                                    key={registration.app}
                                    type="button"
                                    title={title}
                                    aria-label={title}
                                    className={`${styles.AppButton} ${registration.app === selected?.app ? styles.AppButtonSelected : ""}`}
                                    onClick={() => this.selectApp(registration.app)}
                                >
                                    <AppIcon registration={registration} />
                                    <span className={styles.AppLabel}>{title}</span>
                                </button>
                            );
                        })}
                        {registrations.length === 0 && (
                            <div className={styles.SidebarEmpty}>{t('STR_ACE_Tacphone_Options_NoOptions')}</div>
                        )}
                    </nav>

                    <section className={styles.Content}>
                        {selected
                            ? this.renderApp(selected)
                            : (
                                <div className={styles.Empty}>
                                    <div className={styles.EmptyTitle}>{t('STR_ACE_Tacphone_Options_EmptyTitle')}</div>
                                    <div className={styles.EmptyHint}>
                                        {t('STR_ACE_Tacphone_Options_EmptyHint')}
                                    </div>
                                </div>
                            )}
                    </section>
                </div>
            </div>
        );
    }
}
