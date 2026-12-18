// Portaled overlays: dialog, in-panel sheet and fixed menu.

import React from "react";
import { createPortal } from "react-dom";
import type { JSX } from "react";
import type { DialogProps, MenuProps, SheetProps } from "@ace-tacphone/api";
import { t } from "../../Backend/i18n";
import { ThemeRoot } from "../ThemeRoot";
import { Icon } from "../Icon";
import { cx } from "./common";
import styles from "./ui.module.css";

const FOCUSABLE = [
    "button:not(:disabled)",
    "a[href]",
    "input:not(:disabled)",
    "select:not(:disabled)",
    "textarea:not(:disabled)",
    "[tabindex]:not([tabindex='-1'])",
].join(",");

/**
 * Keeps Tab inside the overlay and closes on Escape.
 *
 * The effect runs once per open: the pre-overlay focus is captured on mount and
 * restored on unmount, and the first control is focused exactly once. `onClose`
 * is read through a ref (callers pass inline arrows) so a parent re-render
 * while the overlay is open cannot re-run the effect, which would restore focus
 * to the element behind the modal and then jump it to the first control.
 */
function useOverlayKeys(
    containerRef: React.RefObject<HTMLElement | null>,
    onClose: () => void,
): void {
    const onCloseRef = React.useRef(onClose);
    onCloseRef.current = onClose;

    React.useEffect(() => {
        const container = containerRef.current;
        if (!container)
            return;

        const previous = document.activeElement as HTMLElement | null;
        const first = container.querySelector<HTMLElement>(FOCUSABLE);
        first?.focus();

        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                event.stopPropagation();
                onCloseRef.current();
                return;
            }

            if (event.key !== "Tab")
                return;

            const items = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)];
            if (items.length === 0)
                return;

            const firstItem = items[0];
            const lastItem = items[items.length - 1];
            if (event.shiftKey && document.activeElement === firstItem) {
                event.preventDefault();
                lastItem.focus();
            } else if (!event.shiftKey && document.activeElement === lastItem) {
                event.preventDefault();
                firstItem.focus();
            }
        };

        document.addEventListener("keydown", onKeyDown, true);
        return () => {
            document.removeEventListener("keydown", onKeyDown, true);
            previous?.focus();
        };
        // `onClose` is read from a ref, and the ref itself never changes, so
        // the effect is bound to the open lifetime only, not to the caller's
        // re-renders.
    }, [containerRef]);
}

/** Modal dialog portaled to the document body. */
export function Dialog({
    title,
    children,
    footer,
    onClose,
    closeLabel,
    wide = false,
    className,
    id,
    ...rest
}: DialogProps): JSX.Element {
    const ref = React.useRef<HTMLDivElement | null>(null);
    useOverlayKeys(ref, onClose);
    const label = closeLabel ?? t("str_disp_close");

    return createPortal(
        <ThemeRoot className={styles.backdrop} data-testid={rest['data-testid']}>
            <div
                id={id}
                ref={ref}
                className={cx(styles.dialog, wide ? styles.dialogWide : undefined, className)}
                role="dialog"
                aria-modal="true"
                aria-label={rest['aria-label'] ?? title}
            >
                <header className={styles.dialogHeader}>
                    <h2 className={styles.dialogTitle}>{title}</h2>
                    <button
                        type="button"
                        className={cx(styles.iconButton, styles.iconButtonSm)}
                        aria-label={label}
                        title={label}
                        onClick={onClose}
                    >
                        <Icon name="close" size={16} />
                    </button>
                </header>
                <div className={styles.dialogBody}>{children}</div>
                {footer ? <footer className={styles.dialogFooter}>{footer}</footer> : null}
            </div>
        </ThemeRoot>,
        document.body,
    );
}

/** In-panel sheet: bottom on compact widths, side sheet when the panel is wide. */
export function Sheet({
    title,
    children,
    footer,
    onClose,
    closeLabel,
    placement = "auto",
    className,
    id,
    ...rest
}: SheetProps): JSX.Element {
    const ref = React.useRef<HTMLDivElement | null>(null);
    useOverlayKeys(ref, onClose);
    const label = closeLabel ?? t("str_disp_close");

    const resolved = placement === "auto"
        ? (typeof window !== "undefined" && window.innerWidth >= 620 ? "side" : "bottom")
        : placement;
    const side = resolved === "side";

    return (
        <div className={cx(styles.sheetBackdrop, side ? styles.sheetBackdropSide : styles.sheetBackdropBottom)}>
            <div
                id={id}
                ref={ref}
                className={cx(styles.sheet, side ? styles.sheetSide : styles.sheetBottom, className)}
                role="dialog"
                aria-modal="true"
                aria-label={rest['aria-label'] ?? title}
                data-testid={rest['data-testid']}
            >
                <header className={styles.dialogHeader}>
                    <h2 className={styles.dialogTitle}>{title}</h2>
                    <button
                        type="button"
                        className={cx(styles.iconButton, styles.iconButtonSm)}
                        aria-label={label}
                        title={label}
                        onClick={onClose}
                    >
                        <Icon name="close" size={16} />
                    </button>
                </header>
                <div className={styles.dialogBody}>{children}</div>
                {footer ? <footer className={styles.dialogFooter}>{footer}</footer> : null}
            </div>
        </div>
    );
}

/** Fixed menu anchored at a viewport position. */
export function Menu({ x, y, items, onSelect, onClose, className, id, ...rest }: MenuProps): JSX.Element {
    const ref = React.useRef<HTMLDivElement | null>(null);

    // `onClose` is read through a ref so a parent re-render cannot re-run the
    // effect and re-focus the first item while the user is navigating.
    const onCloseRef = React.useRef(onClose);
    onCloseRef.current = onClose;

    React.useEffect(() => {
        // The menu closes without a pointer (Escape, a chosen item), so the
        // previously focused element is captured before the first item takes
        // focus and restored on unmount, like useOverlayKeys.
        const previous = document.activeElement as HTMLElement | null;
        const onPointerDown = (event: PointerEvent): void => {
            if (ref.current && !ref.current.contains(event.target as Node))
                onCloseRef.current();
        };
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key === "Escape")
                onCloseRef.current();
        };

        document.addEventListener("pointerdown", onPointerDown, true);
        document.addEventListener("keydown", onKeyDown, true);
        ref.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();

        return () => {
            document.removeEventListener("pointerdown", onPointerDown, true);
            document.removeEventListener("keydown", onKeyDown, true);
            previous?.focus();
        };
    }, []);

    return createPortal(
        <ThemeRoot>
            <div
                id={id}
                ref={ref}
                className={cx(styles.menu, className)}
                style={{ left: x, top: y }}
                role="menu"
                aria-label={rest['aria-label']}
                data-testid={rest['data-testid']}
            >
                {items.map((item) => (
                    <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        className={cx(styles.menuItem, item.danger ? styles.menuItemDanger : undefined)}
                        disabled={item.disabled}
                        onClick={() => onSelect(item.id)}
                    >
                        {item.icon ? <Icon name={item.icon} size={16} /> : null}
                        <span>{item.label}</span>
                    </button>
                ))}
            </div>
        </ThemeRoot>,
        document.body,
    );
}
