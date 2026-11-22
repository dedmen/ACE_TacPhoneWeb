// Form and control primitives of the host kit.

import React from "react";
import type { JSX } from "react";
import type {
    ButtonProps,
    CheckboxProps,
    FieldProps,
    IconButtonProps,
    NumberInputProps,
    RadioGroupProps,
    SegmentedControlProps,
    SliderProps,
    SwitchProps,
    TextAreaProps,
    TextInputProps,
} from "@ace-tacphone/api";
import { Icon } from "../Icon";
import { cx } from "./common";
import styles from "./ui.module.css";

/** Text button with primary/secondary/ghost/danger variants. */
export function Button({
    variant = "secondary",
    size = "md",
    icon,
    loading = false,
    disabled = false,
    type = "button",
    title,
    onClick,
    children,
    className,
    id,
    ...rest
}: ButtonProps): JSX.Element {
    const variantClass = variant === "primary"
        ? styles.buttonPrimary
        : variant === "ghost"
            ? styles.buttonGhost
            : variant === "danger"
                ? styles.buttonDanger
                : styles.buttonSecondary;

    return (
        <button
            id={id}
            type={type}
            className={cx(
                styles.button,
                variantClass,
                size === "sm" ? styles.buttonSm : size === "lg" ? styles.buttonLg : undefined,
                className,
            )}
            disabled={disabled || loading}
            title={title}
            aria-label={rest['aria-label']}
            data-testid={rest['data-testid']}
            onClick={onClick}
        >
            {loading ? <span className={styles.buttonSpinner} aria-hidden="true" /> : icon ? <Icon name={icon} size={16} className={styles.buttonIcon} /> : null}
            {children}
        </button>
    );
}

/** Square icon-only control; `label` is mandatory for accessibility. */
export function IconButton({
    icon,
    label,
    size = "md",
    variant = "ghost",
    disabled = false,
    title,
    onClick,
    className,
    id,
    ...rest
}: IconButtonProps): JSX.Element {
    return (
        <button
            id={id}
            type="button"
            className={cx(
                styles.iconButton,
                variant === "secondary" ? styles.iconButtonSecondary : variant === "danger" ? styles.iconButtonDanger : undefined,
                size === "sm" ? styles.iconButtonSm : size === "lg" ? styles.iconButtonLg : undefined,
                className,
            )}
            aria-label={label}
            title={title ?? label}
            disabled={disabled}
            data-testid={rest['data-testid']}
            onClick={onClick}
        >
            <Icon name={icon} size={size === "lg" ? 24 : 16} />
        </button>
    );
}

/** Label, hint and error wrapper for any input. */
export function Field({ label, hint, error, htmlFor, children, className, id, ...rest }: FieldProps): JSX.Element {
    return (
        <div id={id} className={cx(styles.field, className)} data-testid={rest['data-testid']} aria-label={rest['aria-label']}>
            {label ? <label className={styles.fieldLabel} htmlFor={htmlFor}>{label}</label> : null}
            {children}
            {error ? <div className={styles.fieldError} role="alert">{error}</div> : hint ? <div className={styles.fieldHint}>{hint}</div> : null}
        </div>
    );
}

/** Recessed single-line field. */
export function TextInput({
    value,
    onChange,
    placeholder,
    disabled = false,
    mono = false,
    invalid = false,
    maxLength,
    type = "text",
    inputMode,
    autoFocus = false,
    name,
    title,
    className,
    id,
    ...rest
}: TextInputProps): JSX.Element {
    return (
        <input
            id={id}
            type={type}
            className={cx(styles.input, mono ? styles.inputMono : undefined, invalid ? styles.inputInvalid : undefined, className)}
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            maxLength={maxLength}
            inputMode={inputMode}
            autoFocus={autoFocus}
            name={name}
            title={title}
            aria-invalid={invalid || undefined}
            aria-label={rest['aria-label']}
            data-testid={rest['data-testid']}
            onChange={(event) => onChange(event.target.value)}
        />
    );
}

/** Recessed multi-line field for composers and descriptions. */
export function TextArea({
    value,
    onChange,
    placeholder,
    disabled = false,
    invalid = false,
    rows = 3,
    maxLength,
    autoFocus = false,
    name,
    title,
    className,
    id,
    ...rest
}: TextAreaProps): JSX.Element {
    return (
        <textarea
            id={id}
            className={cx(styles.textarea, invalid ? styles.inputInvalid : undefined, className)}
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            rows={rows}
            maxLength={maxLength}
            autoFocus={autoFocus}
            name={name}
            title={title}
            aria-invalid={invalid || undefined}
            aria-label={rest['aria-label']}
            data-testid={rest['data-testid']}
            onChange={(event) => onChange(event.target.value)}
        />
    );
}

/** Numeric field with a unit suffix and tabular figures. */
export function NumberInput({
    value,
    onChange,
    min,
    max,
    step,
    unit,
    disabled = false,
    invalid = false,
    placeholder,
    name,
    title,
    className,
    id,
    ...rest
}: NumberInputProps): JSX.Element {
    return (
        <div className={cx(styles.numberWrap, className)}>
            <input
                id={id}
                type="number"
                className={cx(styles.input, styles.numberInput, invalid ? styles.inputInvalid : undefined)}
                value={value}
                min={min}
                max={max}
                step={step}
                placeholder={placeholder}
                disabled={disabled}
                name={name}
                title={title}
                aria-invalid={invalid || undefined}
                aria-label={rest['aria-label']}
                data-testid={rest['data-testid']}
                onChange={(event) => {
                    const raw = event.target.value;
                    onChange(raw === "" ? "" : Number(raw));
                }}
            />
            {unit ? <span className={styles.numberUnit}>{unit}</span> : null}
        </div>
    );
}

/** Square checkbox with a visually hidden native input. */
export function Checkbox({ checked, onChange, label, disabled = false, name, className, id, ...rest }: CheckboxProps): JSX.Element {
    const generatedId = React.useId();
    const inputId = id ?? generatedId;

    return (
        <label className={cx(styles.check, className)} htmlFor={inputId} data-testid={rest['data-testid']}>
            <input
                id={inputId}
                className={styles.checkInput}
                type="checkbox"
                checked={checked}
                disabled={disabled}
                name={name}
                aria-label={rest['aria-label']}
                onChange={(event) => onChange(event.target.checked)}
            />
            <span className={styles.checkBox} aria-hidden="true">
                {checked ? <Icon name="check" size={16} /> : null}
            </span>
            {label ? <span className={styles.checkLabel}>{label}</span> : null}
        </label>
    );
}

/** Radio rows (or chips) with native inputs and arrow-key roving. */
export function RadioGroup({
    value,
    onChange,
    options,
    orientation = "vertical",
    disabled = false,
    name,
    className,
    id,
    ...rest
}: RadioGroupProps): JSX.Element {
    const generatedName = React.useId();

    return (
        <div
            id={id}
            className={cx(styles.radioGroup, orientation === "horizontal" ? styles.radioGroupRow : undefined, className)}
            role="radiogroup"
            aria-label={rest['aria-label']}
            data-testid={rest['data-testid']}
        >
            {options.map((option) => (
                <label key={option.value} className={styles.radio}>
                    <input
                        className={styles.radioInput}
                        type="radio"
                        name={name ?? generatedName}
                        value={option.value}
                        checked={value === option.value}
                        disabled={disabled || option.disabled}
                        onChange={() => onChange(option.value)}
                    />
                    <span className={styles.radioDot} aria-hidden="true" />
                    <span>{option.label}</span>
                </label>
            ))}
        </div>
    );
}

/** Two-state field switch (not an iOS pill). */
export function Switch({ checked, onChange, label, disabled = false, className, id, ...rest }: SwitchProps): JSX.Element {
    const generatedId = React.useId();
    const inputId = id ?? generatedId;

    return (
        <label className={cx(styles.switch, className)} htmlFor={inputId} data-testid={rest['data-testid']}>
            <input
                id={inputId}
                className={styles.switchInput}
                type="checkbox"
                checked={checked}
                disabled={disabled}
                aria-label={rest['aria-label']}
                onChange={(event) => onChange(event.target.checked)}
            />
            <span className={styles.switchTrack} aria-hidden="true">
                <span className={styles.switchThumb} />
            </span>
            {label ? <span>{label}</span> : null}
        </label>
    );
}

/** Flat themed range with a tabular numeric value. */
export function Slider({ value, onChange, min = 0, max = 100, step = 1, label, unit, disabled = false, className, id, ...rest }: SliderProps): JSX.Element {
    return (
        <div className={cx(styles.sliderRow, className)} id={id} data-testid={rest['data-testid']}>
            {label ? (
                <div className={styles.sliderHead}>
                    <span>{label}</span>
                    <span className={styles.sliderValue}>{value}{unit ?? ""}</span>
                </div>
            ) : null}
            <input
                className={styles.slider}
                type="range"
                min={min}
                max={max}
                step={step}
                value={value}
                disabled={disabled}
                aria-label={rest['aria-label'] ?? label}
                onChange={(event) => onChange(Number(event.target.value))}
            />
        </div>
    );
}

/** Square mode switch used by filters and role pickers. */
export function SegmentedControl({ value, onChange, options, size = "md", disabled = false, className, id, ...rest }: SegmentedControlProps): JSX.Element {
    return (
        <div
            id={id}
            className={cx(styles.segmented, size === "lg" ? styles.segmentedLg : undefined, className)}
            role="group"
            aria-label={rest['aria-label']}
            data-testid={rest['data-testid']}
        >
            {options.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    className={cx(styles.segment, value === option.value ? styles.segmentActive : undefined)}
                    aria-pressed={value === option.value}
                    disabled={disabled || option.disabled}
                    onClick={() => onChange(option.value)}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}
