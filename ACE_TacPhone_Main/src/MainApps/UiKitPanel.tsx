import React from "react";
import type { AppProps, IconName, SelectOption, UiTone } from "@ace-tacphone/api";

import { ICON_PATHS } from "../Components/icons";
import styles from "./UiKitPanel.module.css";

// Dev-only living documentation for the published component kit. It renders
// every primitive, state and tone, plus the token swatches. Registered by
// `devApps()` so a release build drops it. Not a user-facing app: the labels
// here are deliberately literal English so they never enter the stringtable.

const ICON_NAMES = Object.keys(ICON_PATHS) as IconName[];
const TONES: readonly UiTone[] = ["neutral", "accent", "ok", "warn", "danger", "muted"];

/** Colour tokens worth showing as swatches. */
const COLOR_TOKENS: readonly string[] = [
    "--tp-black",
    "--tp-bg",
    "--tp-panel",
    "--tp-surface",
    "--tp-raised",
    "--tp-inset",
    "--tp-line",
    "--tp-line-strong",
    "--tp-text",
    "--tp-text-muted",
    "--tp-text-faint",
    "--tp-accent",
    "--tp-accent-strong",
    "--tp-accent-soft",
    "--tp-ok",
    "--tp-warn",
    "--tp-danger",
    "--tp-danger-text",
    "--tp-focus",
    "--tp-icon-plate",
    "--tp-icon-ink",
];

/** Layout/type tokens shown as text, without a swatch. */
const METRIC_TOKENS: readonly string[] = [
    "--tp-font-ui",
    "--tp-font-data",
    "--tp-font-size",
    "--tp-font-size-sm",
    "--tp-font-size-label",
    "--tp-font-size-title",
    "--tp-tracking-label",
    "--tp-space-1",
    "--tp-space-2",
    "--tp-space-3",
    "--tp-space-4",
    "--tp-space-5",
    "--tp-radius-sm",
    "--tp-control",
    "--tp-touch",
    "--tp-duration",
];

const FALLBACK_SELECT: readonly SelectOption[] = [
    { value: "alpha", label: "Alpha" },
    { value: "bravo", label: "Bravo" },
    { value: "charlie", label: "Charlie", disabled: true },
];

function tokenValue(name: string): string {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

interface KitState {
    text: string;
    area: string;
    number: number | "";
    checkbox: boolean;
    radio: string;
    toggle: boolean;
    slider: number;
    segment: string;
    select: string | number;
    notice: boolean;
    overlay: "none" | "dialog" | "sheet";
    menu: { x: number; y: number } | null;
}

const INITIAL_STATE: KitState = {
    text: "",
    area: "",
    number: 12,
    checkbox: true,
    radio: "alpha",
    toggle: true,
    slider: 40,
    segment: "auto",
    select: "alpha",
    notice: true,
    overlay: "none",
    menu: null,
};

export function UiKitPanel(_props: AppProps): React.JSX.Element {
    const {
        ThemeRoot,
        Icon,
        AppIcon,
        Button,
        IconButton,
        TextInput,
        TextArea,
        NumberInput,
        Field,
        Checkbox,
        RadioGroup,
        Switch,
        Slider,
        SegmentedControl,
        SelectMenu,
        Panel,
        PanelHeader,
        Toolbar,
        Section,
        Card,
        ListRow,
        Badge,
        StatusDot,
        StatusBadge,
        Notice,
        EmptyState,
        Dialog,
        Sheet,
        Menu,
        ProgressBar,
        Spinner,
        KeyValue,
    } = window.TacPhone.components;

    const [state, setState] = React.useState<KitState>(INITIAL_STATE);
    const patch = (next: Partial<KitState>): void => setState((current) => ({ ...current, ...next }));

    const palette = window.TacPhone.theme.palette();
    const variant = window.TacPhone.theme.variant();

    return (
        <>
            <Panel id="ui-kit-panel" data-testid="ui-kit-panel">
                <PanelHeader
                    title="UI kit (dev)"
                    subtitle={`Variant: ${variant}. Every primitive, state and tone.`}
                    leading={<Icon name="settings" size={20} />}
                    data-testid="ui-kit-panel-header"
                />
                <div className={styles.scroll}>
                    <Section title="Buttons" data-testid="ui-kit-buttons">
                        <div className={styles.row}>
                            <Button variant="primary" icon="check" data-testid="ui-kit-button-primary">
                                Primary
                            </Button>
                            <Button variant="secondary" icon="settings" data-testid="ui-kit-button-secondary">
                                Secondary
                            </Button>
                            <Button variant="ghost" icon="refresh" data-testid="ui-kit-button-ghost">
                                Ghost
                            </Button>
                            <Button variant="danger" icon="warning" data-testid="ui-kit-button-danger">
                                Danger
                            </Button>
                            <Button variant="secondary" loading data-testid="ui-kit-button-loading">
                                Loading
                            </Button>
                            <Button variant="secondary" disabled data-testid="ui-kit-button-disabled">
                                Disabled
                            </Button>
                        </div>
                        <div className={styles.row}>
                            <Button size="sm" variant="primary" data-testid="ui-kit-button-sm">Small</Button>
                            <Button size="md" variant="primary" data-testid="ui-kit-button-md">Medium</Button>
                            <Button size="lg" variant="primary" data-testid="ui-kit-button-lg">Large</Button>
                            <IconButton icon="add" label="Add" variant="secondary" data-testid="ui-kit-icon-button-add" />
                            <IconButton icon="close" label="Close" variant="danger" data-testid="ui-kit-icon-button-close" />
                            <IconButton icon="settings" label="Settings" variant="ghost" data-testid="ui-kit-icon-button-settings" />
                        </div>
                    </Section>

                    <Section title="Form controls" data-testid="ui-kit-form">
                        <div className={styles.grid}>
                            <Field label="Text input" hint="Hint text" data-testid="ui-kit-field">
                                <TextInput
                                    value={state.text}
                                    onChange={(text) => patch({ text })}
                                    placeholder="Type here"
                                    data-testid="ui-kit-text-input"
                                />
                            </Field>
                            <Field label="Mono input" data-testid="ui-kit-field-mono">
                                <TextInput
                                    value={state.text}
                                    onChange={(text) => patch({ text })}
                                    mono
                                    data-testid="ui-kit-text-input-mono"
                                />
                            </Field>
                            <Field label="Invalid input" error="This field is invalid" data-testid="ui-kit-field-invalid">
                                <TextInput
                                    value={state.text}
                                    onChange={(text) => patch({ text })}
                                    invalid
                                    data-testid="ui-kit-text-input-invalid"
                                />
                            </Field>
                            <Field label="Number input" data-testid="ui-kit-field-number">
                                <NumberInput
                                    value={state.number}
                                    onChange={(number) => patch({ number })}
                                    min={0}
                                    max={100}
                                    unit="m"
                                    data-testid="ui-kit-number-input"
                                />
                            </Field>
                            <Field label="Select menu" data-testid="ui-kit-field-select">
                                <SelectMenu
                                    id="ui-kit-select"
                                    value={state.select}
                                    options={FALLBACK_SELECT}
                                    onChange={(select) => patch({ select })}
                                    searchable
                                    testId="ui-kit-select"
                                    ariaLabel="Kit options"
                                />
                            </Field>
                            <Field label="Search input" data-testid="ui-kit-field-search">
                                <TextInput
                                    value={state.text}
                                    onChange={(text) => patch({ text })}
                                    type="search"
                                    placeholder="Search"
                                    data-testid="ui-kit-search-input"
                                />
                            </Field>
                        </div>

                        <div className={styles.grid}>
                            <Field label="Text area" data-testid="ui-kit-field-textarea">
                                <TextArea
                                    value={state.area}
                                    onChange={(area) => patch({ area })}
                                    rows={3}
                                    data-testid="ui-kit-textarea"
                                />
                            </Field>
                            <div className={styles.stack}>
                                <Checkbox
                                    checked={state.checkbox}
                                    onChange={(checkbox) => patch({ checkbox })}
                                    label="Checkbox"
                                    data-testid="ui-kit-checkbox"
                                />
                                <Switch
                                    checked={state.toggle}
                                    onChange={(toggle) => patch({ toggle })}
                                    label="Switch"
                                    data-testid="ui-kit-switch"
                                />
                                <Checkbox
                                    checked={false}
                                    onChange={() => undefined}
                                    label="Disabled"
                                    disabled
                                    data-testid="ui-kit-checkbox-disabled"
                                />
                            </div>
                            <div className={styles.stack}>
                                <RadioGroup
                                    value={state.radio}
                                    onChange={(radio) => patch({ radio })}
                                    options={[
                                        { value: "alpha", label: "Alpha" },
                                        { value: "bravo", label: "Bravo" },
                                        { value: "charlie", label: "Charlie" },
                                    ]}
                                    data-testid="ui-kit-radio-group"
                                />
                                <SegmentedControl
                                    value={state.segment}
                                    onChange={(segment) => patch({ segment })}
                                    options={[
                                        { value: "auto", label: "Auto" },
                                        { value: "manual", label: "Manual" },
                                    ]}
                                    data-testid="ui-kit-segmented"
                                />
                            </div>
                        </div>

                        <Slider
                            value={state.slider}
                            onChange={(slider) => patch({ slider })}
                            min={0}
                            max={100}
                            label="Slider"
                            unit="%"
                            data-testid="ui-kit-slider"
                        />
                    </Section>

                    <Section title="Status" data-testid="ui-kit-status">
                        <div className={styles.row}>
                            {TONES.map((tone) => (
                                <Badge key={tone} tone={tone} data-testid={`ui-kit-badge-${tone}`}>{tone}</Badge>
                            ))}
                            <Badge tone="accent" icon="signal" data-testid="ui-kit-badge-icon">With icon</Badge>
                        </div>
                        <div className={styles.row}>
                            {TONES.map((tone) => (
                                <StatusDot key={tone} tone={tone} label={tone} data-testid={`ui-kit-status-dot-${tone}`} />
                            ))}
                            <StatusDot tone="ok" label="Live" live data-testid="ui-kit-status-dot-live" />
                        </div>
                        <div className={styles.row}>
                            {TONES.map((tone) => (
                                <StatusBadge
                                    key={tone}
                                    tone={tone}
                                    label={tone.toUpperCase()}
                                    dot
                                    data-testid={`ui-kit-status-badge-${tone}`}
                                />
                            ))}
                            <StatusBadge tone="danger" label="TRANSMIT" dot live data-testid="ui-kit-status-badge-live" />
                        </div>
                        {state.notice && (
                            <div className={styles.stack}>
                                <Notice tone="info" onClose={() => patch({ notice: false })} data-testid="ui-kit-notice-info">
                                    Informational notice
                                </Notice>
                                <Notice tone="ok" icon="check" data-testid="ui-kit-notice-ok">Success notice</Notice>
                                <Notice tone="warn" icon="warning" data-testid="ui-kit-notice-warn">Warning notice</Notice>
                                <Notice tone="danger" icon="warning" data-testid="ui-kit-notice-danger">Danger notice</Notice>
                            </div>
                        )}
                    </Section>

                    <Section title="Surfaces" data-testid="ui-kit-surfaces">
                        <Toolbar data-testid="ui-kit-toolbar">
                            <Button size="sm" variant="secondary" icon="refresh">Refresh</Button>
                            <Button size="sm" variant="primary" icon="add">Add</Button>
                        </Toolbar>
                        <div className={styles.grid}>
                            <Card data-testid="ui-kit-card">Default card</Card>
                            <Card selected data-testid="ui-kit-card-selected">Selected card</Card>
                            <Card interactive onClick={() => undefined} data-testid="ui-kit-card-interactive">Interactive card</Card>
                        </div>
                        <div className={styles.stack}>
                            <ListRow
                                title="List row"
                                meta="Meta text"
                                leading={<Icon name="user" size={20} />}
                                trailing={<Badge tone="ok">OK</Badge>}
                                data-testid="ui-kit-list-row"
                            />
                            <ListRow
                                title="Selected row"
                                meta="Meta text"
                                leading={<AppIcon name="M" size={28} data-testid="ui-kit-app-icon" />}
                                selected
                                data-testid="ui-kit-list-row-selected"
                            />
                            <ListRow title="Disabled row" disabled data-testid="ui-kit-list-row-disabled" />
                        </div>
                        <div className={styles.row}>
                            <KeyValue label="Heading" value={"270\u00b0"} mono data-testid="ui-kit-key-value" />
                            <KeyValue label="Altitude" value="1 240 m" mono />
                            <KeyValue label="State" value={<Badge tone="warn">PENDING</Badge>} />
                        </div>
                        <ProgressBar value={state.slider} label="Progress" data-testid="ui-kit-progress" />
                        <div className={styles.row}>
                            <Spinner label="Loading" data-testid="ui-kit-spinner" />
                            <Spinner data-testid="ui-kit-spinner-bare" />
                        </div>
                        <EmptyState
                            title="Empty state"
                            hint="Shown when a list has no rows."
                            icon="clipboard"
                            data-testid="ui-kit-empty-state"
                        />
                    </Section>

                    <Section title="Overlays" data-testid="ui-kit-overlays">
                        <div className={styles.row}>
                            <Button variant="secondary" onClick={() => patch({ overlay: "dialog" })} data-testid="ui-kit-open-dialog">
                                Open dialog
                            </Button>
                            <Button variant="secondary" onClick={() => patch({ overlay: "sheet" })} data-testid="ui-kit-open-sheet">
                                Open sheet
                            </Button>
                            <Button
                                variant="secondary"
                                onClick={() => patch({ menu: { x: 40, y: 40 } })}
                                data-testid="ui-kit-open-menu"
                            >
                                Open menu
                            </Button>
                        </div>
                    </Section>

                    <Section title="Icons" data-testid="ui-kit-icons">
                        <div className={styles.iconGrid}>
                            {ICON_NAMES.map((name) => (
                                <div key={name} className={styles.iconCell} data-testid={`ui-kit-icon-${name}`}>
                                    <Icon name={name} size={24} />
                                    <code>{name}</code>
                                </div>
                            ))}
                        </div>
                    </Section>

                    <Section title="Colour tokens" data-testid="ui-kit-tokens">
                        <div className={styles.swatchGrid}>
                            {COLOR_TOKENS.map((name) => {
                                const tokenTestId = `ui-kit-token-${name.replace(/^--tp-/, "")}`;

                                return (
                                    <div
                                        key={name}
                                        className={styles.swatchCell}
                                        data-testid={tokenTestId}
                                        data-token={name}
                                    >
                                        <span
                                            className={styles.swatch}
                                            style={{ background: `var(${name})` }}
                                            aria-hidden="true"
                                        />
                                        <span className={styles.tokenName}>{name}</span>
                                        <code className={styles.tokenValue}>{tokenValue(name)}</code>
                                    </div>
                                );
                            })}
                        </div>
                        <div className={styles.tokenTable}>
                            {METRIC_TOKENS.map((name) => (
                                <div
                                    key={name}
                                    className={styles.tokenRow}
                                    data-testid={`ui-kit-metric-${name.replace(/^--tp-/, "")}`}
                                    data-token={name}
                                >
                                    <code>{name}</code>
                                    <code>{tokenValue(name)}</code>
                                </div>
                            ))}
                        </div>
                    </Section>

                    <Section title="Theme palette" data-testid="ui-kit-palette">
                        <div className={styles.tokenTable}>
                            {Object.entries(palette).map(([key, value]) => (
                                <div
                                    key={key}
                                    className={styles.tokenRow}
                                    data-testid={`ui-kit-palette-${key}`}
                                    data-palette-key={key}
                                >
                                    <code>{key}</code>
                                    <span className={styles.swatch} style={{ background: value }} aria-hidden="true" />
                                    <code>{value}</code>
                                </div>
                            ))}
                        </div>
                    </Section>
                    <Section title="Theme variants" data-testid="ui-kit-variants">
                        <div className={styles.variantGrid}>
                            {(["field", "night", "day"] as const).map((name) => (
                                <ThemeRoot
                                    key={name}
                                    variant={name}
                                    className={styles.variantPreview}
                                    data-testid={`ui-kit-variant-${name}`}
                                >
                                    <span className={styles.variantName}>{name}</span>
                                    <Badge tone="accent">accent</Badge>
                                    <Badge tone="ok">ok</Badge>
                                    <Badge tone="danger">danger</Badge>
                                </ThemeRoot>
                            ))}
                        </div>
                    </Section>
                </div>
            </Panel>

            {state.overlay === "dialog" && (
                <Dialog
                    title="Dialog"
                    onClose={() => patch({ overlay: "none" })}
                    closeLabel="Close dialog"
                    footer={<Button variant="primary" onClick={() => patch({ overlay: "none" })}>Confirm</Button>}
                    data-testid="ui-kit-dialog"
                >
                    <p className={styles.bodyText}>A portalled, scrollable dialog with a pinned footer.</p>
                    <Notice tone="info">Dialog body content.</Notice>
                </Dialog>
            )}

            {state.overlay === "sheet" && (
                <Sheet
                    title="Sheet"
                    onClose={() => patch({ overlay: "none" })}
                    closeLabel="Close sheet"
                    footer={<Button variant="primary" onClick={() => patch({ overlay: "none" })}>Apply</Button>}
                    data-testid="ui-kit-sheet"
                >
                    <p className={styles.bodyText}>A bottom sheet on narrow panels and a side sheet when there is room.</p>
                </Sheet>
            )}

            {state.menu !== null && (
                <Menu
                    x={state.menu.x}
                    y={state.menu.y}
                    items={[
                        { id: "open", label: "Open", icon: "map" },
                        { id: "rename", label: "Rename", icon: "settings" },
                        { id: "delete", label: "Delete", icon: "remove", danger: true },
                        { id: "disabled", label: "Disabled", disabled: true },
                    ]}
                    onSelect={() => patch({ menu: null })}
                    onClose={() => patch({ menu: null })}
                    data-testid="ui-kit-menu"
                />
            )}
        </>
    );
}
