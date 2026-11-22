// Theme root for portaled app content.
//
// Tokens are inherited from `:root`, but a portal is attached to `body` outside
// the panel that owns it. `ThemeRoot` supplies the `.tp-theme` class and the
// active `data-tp-theme` so font, box-sizing and variant apply there too.

import React from "react";
import type { JSX } from "react";
import type { ThemeRootProps } from "@ace-tacphone/api";
import { theme } from "../Backend/Theme";
import { cx } from "./ui/common";

/** Wraps portaled content in the active (or an explicit) display variant. */
export function ThemeRoot({ variant = "inherit", className, children, id, ...rest }: ThemeRootProps): JSX.Element {
    // The variant can change while a portal is open (a dialog on top of the
    // page), so follow the store instead of snapshotting it at first render.
    const [pageVariant, setPageVariant] = React.useState(() => theme.variant());

    React.useEffect(() => theme.onDidChange(setPageVariant), []);

    const active = variant === "inherit" ? pageVariant : variant;

    return (
        <div
            id={id}
            className={cx("tp-theme", className)}
            data-tp-theme={active}
            data-testid={rest['data-testid']}
            aria-label={rest['aria-label']}
        >
            {children}
        </div>
    );
}
