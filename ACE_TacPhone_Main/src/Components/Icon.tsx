// SVG icon primitive. Shared paths come from `icons.ts`; app-specific
// geometry arrives through the `path` prop. Apps receive this component
// through `window.TacPhone.components.Icon`.

import type { JSX } from "react";
import type { IconProps } from "@ace-tacphone/api";
import { ICON_PATHS } from "./icons";
import { cx } from "./ui/common";
import styles from "./ui/ui.module.css";

/** Renders one 24x24 stroke icon at 16, 20 or 24 px. */
export function Icon({ name, path: pathData, size = 16, title, className, id, ...rest }: IconProps): JSX.Element {
    const path = pathData ?? (name ? ICON_PATHS[name] : undefined) ?? ICON_PATHS.warning;

    return (
        <svg
            id={id}
            className={cx(styles.icon, className)}
            viewBox="0 0 24 24"
            width={size}
            height={size}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            role={title ? "img" : undefined}
            aria-label={rest['aria-label'] ?? title}
            aria-hidden={title || rest['aria-label'] ? undefined : true}
            data-testid={rest['data-testid']}
        >
            {title ? <title>{title}</title> : null}
            <path d={path} />
        </svg>
    );
}
