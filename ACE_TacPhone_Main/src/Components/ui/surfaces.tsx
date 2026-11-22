// Layout, status and readout primitives of the host kit.

import type { JSX } from "react";
import type {
    AppIconProps,
    BadgeProps,
    CardProps,
    EmptyStateProps,
    KeyValueProps,
    ListRowProps,
    NoticeProps,
    PanelHeaderProps,
    PanelProps,
    ProgressBarProps,
    SectionProps,
    SpinnerProps,
    StatusBadgeProps,
    StatusDotProps,
    ToolbarProps,
    UiTone,
} from "@ace-tacphone/api";
import { t } from "../../Backend/i18n";
import { Icon } from "../Icon";
import { cx } from "./common";
import styles from "./ui.module.css";

function toneClass(tone: UiTone | undefined): string | undefined {
    switch (tone) {
        case "accent":
            return styles.badgeAccent;
        case "ok":
            return styles.badgeOk;
        case "warn":
            return styles.badgeWarn;
        case "danger":
            return styles.badgeDanger;
        case "muted":
            return styles.badgeMuted;
        default:
            return undefined;
    }
}

function dotClass(tone: UiTone | undefined): string | undefined {
    switch (tone) {
        case "accent":
            return styles.dotAccent;
        case "ok":
            return styles.dotOk;
        case "warn":
            return styles.dotWarn;
        case "danger":
            return styles.dotDanger;
        default:
            return styles.dotMuted;
    }
}

/** Full-height flex column with the panel background. */
export function Panel({ padded = false, className, children, id, ...rest }: PanelProps): JSX.Element {
    return (
        <div
            id={id}
            className={cx(styles.panel, padded ? styles.panelPadded : undefined, className)}
            data-testid={rest['data-testid']}
            aria-label={rest['aria-label']}
        >
            {children}
        </div>
    );
}

/** Header with optional back control and leading/trailing slots. */
export function PanelHeader({ title, subtitle, leading, trailing, onBack, backLabel, className, id, ...rest }: PanelHeaderProps): JSX.Element {
    return (
        <header id={id} className={cx(styles.panelHeader, className)} data-testid={rest['data-testid']}>
            {onBack ? (
                <button
                    type="button"
                    className={styles.iconButton}
                    aria-label={backLabel ?? t("str_disp_back")}
                    title={backLabel ?? t("str_disp_back")}
                    onClick={onBack}
                >
                    <Icon name="back" size={16} />
                </button>
            ) : null}
            {leading}
            <div className={styles.panelHeaderText}>
                <h2 className={styles.panelTitle}>{title}</h2>
                {subtitle ? <div className={styles.panelSubtitle}>{subtitle}</div> : null}
            </div>
            {trailing ? <div className={styles.panelHeaderTrailing}>{trailing}</div> : null}
        </header>
    );
}

/** Row of controls with an optional sticky top edge. */
export function Toolbar({ sticky = false, className, children, id, ...rest }: ToolbarProps): JSX.Element {
    return (
        <div
            id={id}
            className={cx(styles.toolbar, sticky ? styles.toolbarSticky : undefined, className)}
            data-testid={rest['data-testid']}
            aria-label={rest['aria-label']}
        >
            {children}
        </div>
    );
}

/** `// LABEL` section heading plus content. */
export function Section({ title, actions, className, children, id, ...rest }: SectionProps): JSX.Element {
    return (
        <section id={id} className={cx(styles.section, className)} data-testid={rest['data-testid']} aria-label={rest['aria-label'] ?? title}>
            <div className={styles.sectionHead}>
                <h3 className={styles.sectionTitle}>{title}</h3>
                {actions ? <div className={styles.sectionActions}>{actions}</div> : null}
            </div>
            {children}
        </section>
    );
}

/** Docked 1 px bordered surface. */
export function Card({ selected = false, interactive = false, onClick, className, children, id, ...rest }: CardProps): JSX.Element {
    return (
        <div
            id={id}
            className={cx(styles.card, interactive || onClick ? styles.cardSelectable : undefined, selected ? styles.cardSelected : undefined, className)}
            data-testid={rest['data-testid']}
            aria-label={rest['aria-label']}
            role={onClick ? "button" : undefined}
            tabIndex={onClick ? 0 : undefined}
            onClick={onClick}
            onKeyDown={onClick ? (event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onClick();
                }
            } : undefined}
        >
            {children}
        </div>
    );
}

/** 40 px minimum row with leading, body and trailing slots. */
export function ListRow({ title, meta, leading, trailing, selected = false, disabled = false, onClick, className, id, ...rest }: ListRowProps): JSX.Element {
    return (
        <button
            id={id}
            type="button"
            className={cx(styles.listRow, selected ? styles.listRowSelected : undefined, className)}
            disabled={disabled}
            data-testid={rest['data-testid']}
            aria-label={rest['aria-label']}
            aria-pressed={selected || undefined}
            onClick={onClick}
        >
            {leading}
            <span className={styles.listRowBody}>
                <span className={styles.listRowTitle}>{title}</span>
                {meta ? <span className={styles.listRowMeta}>{meta}</span> : null}
            </span>
            {trailing ? <span className={styles.listRowTrailing}>{trailing}</span> : null}
        </button>
    );
}

/** Square tag; never a pill. */
export function Badge({ tone = "neutral", icon, className, children, id, ...rest }: BadgeProps): JSX.Element {
    return (
        <span
            id={id}
            className={cx(styles.badge, toneClass(tone), className)}
            data-testid={rest['data-testid']}
            aria-label={rest['aria-label']}
        >
            {icon ? <Icon name={icon} size={16} /> : null}
            {children}
        </span>
    );
}

/** LED dot with an optional visible label. */
export function StatusDot({ tone = "neutral", label, live = false, className, id, ...rest }: StatusDotProps): JSX.Element {
    return (
        <span id={id} className={cx(styles.statusDot, className)} data-testid={rest['data-testid']}>
            <span className={cx(styles.dot, dotClass(tone), live ? styles.dotLive : undefined)} aria-hidden="true" />
            {label ? <span>{label}</span> : null}
        </span>
    );
}

/** The one mapping from a state word to a labelled square tag. */
export function StatusBadge({ tone = "neutral", label, dot = true, live = false, className, id, ...rest }: StatusBadgeProps): JSX.Element {
    return (
        <Badge id={id} tone={tone} className={className} data-testid={rest['data-testid']} aria-label={rest['aria-label']}>
            {dot ? <span className={cx(styles.dot, dotClass(tone), live ? styles.dotLive : undefined)} aria-hidden="true" /> : null}
            {label}
        </Badge>
    );
}

/** Inline strip with a semantic tone. */
export function Notice({ tone = "info", icon, onClose, closeLabel, className, children, id, ...rest }: NoticeProps): JSX.Element {
    const noticeTone = tone === "ok"
        ? styles.noticeOk
        : tone === "warn"
            ? styles.noticeWarn
            : tone === "danger"
                ? styles.noticeDanger
                : styles.noticeInfo;
    const defaultIcon = tone === "danger" ? "warning" : tone === "warn" ? "warning" : undefined;
    const shownIcon = icon ?? defaultIcon;

    return (
        <div
            id={id}
            className={cx(styles.notice, noticeTone, className)}
            role={tone === "danger" ? "alert" : "status"}
            data-testid={rest['data-testid']}
        >
            {shownIcon ? (
                <Icon className={styles.noticeIcon} name={shownIcon} size={16} />
            ) : null}
            <div className={styles.noticeBody}>{children}</div>
            {onClose ? (
                <button
                    type="button"
                    className={cx(styles.iconButton, styles.iconButtonSm, styles.noticeClose)}
                    aria-label={closeLabel ?? t("str_disp_close")}
                    title={closeLabel ?? t("str_disp_close")}
                    onClick={onClose}
                >
                    <Icon name="close" size={16} />
                </button>
            ) : null}
        </div>
    );
}

/** Centered stencil empty state with an optional action. */
export function EmptyState({ title, hint, icon = "warning", className, children, id, ...rest }: EmptyStateProps): JSX.Element {
    return (
        <div id={id} className={cx(styles.empty, className)} data-testid={rest['data-testid']}>
            <Icon className={styles.emptyIcon} name={icon} size={24} />
            <div className={styles.emptyTitle}>{title}</div>
            {hint ? <div className={styles.emptyHint}>{hint}</div> : null}
            {children}
        </div>
    );
}

/** Label/value row with an optional mono value. */
export function KeyValue({ label, value, mono = true, className, id, ...rest }: KeyValueProps): JSX.Element {
    return (
        <div id={id} className={cx(styles.kv, className)} data-testid={rest['data-testid']}>
            <span className={styles.kvLabel}>{label}</span>
            <span className={cx(styles.kvValue, mono ? styles.mono : undefined)}>{value}</span>
        </div>
    );
}

/** Flat 4 px progress fill with a tabular percentage. */
export function ProgressBar({ value, max = 100, label, className, id, ...rest }: ProgressBarProps): JSX.Element {
    const safeMax = max > 0 ? max : 100;
    const percent = Math.max(0, Math.min(100, (value / safeMax) * 100));

    return (
        <div id={id} className={cx(styles.progress, className)} data-testid={rest['data-testid']}>
            <div className={styles.progressHead}>
                <span>{label ?? ""}</span>
                <span className={styles.progressValue}>{Math.round(percent)}%</span>
            </div>
            <div className={styles.progressTrack} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={safeMax}>
                <div className={styles.progressFill} style={{ width: `${percent}%` }} />
            </div>
        </div>
    );
}

/** CSS-only loading indicator. */
export function Spinner({ label, className, id, ...rest }: SpinnerProps): JSX.Element {
    return (
        <span id={id} className={cx(styles.spinner, className)} role="status" data-testid={rest['data-testid']}>
            <span className={styles.spinnerRing} aria-hidden="true" />
            {label ? <span>{label}</span> : null}
        </span>
    );
}

/** App identity icon on a sand plate; never recolours the source image. */
export function AppIcon({ src, name, size = 24, className, id, ...rest }: AppIconProps): JSX.Element {
    const monogram = (name ?? "?").trim().slice(0, 1).toUpperCase();

    return (
        <span
            id={id}
            className={cx(styles.appIconPlate, className)}
            style={{ width: size, height: size }}
            data-testid={rest['data-testid']}
            aria-label={rest['aria-label']}
        >
            {src
                ? <img className={styles.appIconImage} src={src} alt="" draggable={false} />
                : <span className={styles.appIconFallback} aria-hidden="true">{monogram}</span>}
        </span>
    );
}

